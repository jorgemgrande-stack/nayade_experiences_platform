/**
 * Elephant Studio · revisión gráfica y responsive automática (editor y render público) a 390, 768, 1366, 1440 y 1920 px.
 * Empresa de LABORATORIO con administrador efímero. Crea una página «qa-e2e-resp-…» con bloques variados (texto con tabla,
 * imagen, carrusel, tarjetas, comparador, columnas, formulario, precios, vídeo, pestañas, acordeón) y la borra al final.
 *
 * Por cada ancho y estado detecta, con medidas del navegador (no a ojo): desborde horizontal, controles fuera de pantalla o
 * tapados, solapes de botones/campos, objetivos táctiles < 24 px, texto operativo < 12 px, controles sin nombre accesible,
 * contraste de texto (4,5:1 / 3:1 en texto grande) y diferencias de texto entre editor, vista previa y web pública.
 * Móvil = EMULACIÓN (Chromium con viewport y táctil); no sustituye a un dispositivo físico. Capturas y JSON solo como
 * artefactos del flujo (outputPath), nunca en git. El tráfico a otros orígenes se aborta (sin dependencias externas).
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-revision-responsive.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Browser, type BrowserContext, type Frame, type Page } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined });

/** Carpeta de artefactos: la que sube el flujo (OUT_DIR/e2e-specs) o, sin ella, la de la prueba. Nunca va a git. */
function outPath(name: string): string {
  const base = process.env.OUT_DIR ? join(process.env.OUT_DIR, "e2e-specs") : test.info().outputPath(".");
  mkdirSync(base, { recursive: true });
  return join(base, name);
}

const WIDTHS = [390, 768, 1366, 1440, 1920] as const;
const KNOWN_404 = /\/_corp\/context|\/api\/ghl\/inbox\/stream/;
const INSPECTOR = "aside[aria-label='Inspector']";

/** Auditoría dentro del navegador (sin dependencias externas: se serializa tal cual). */
function auditInPage(opts: { maxList: number }) {
  const MAX = opts.maxList;
  const vw = window.innerWidth, vh = window.innerHeight;
  const sel = (el: any): string => {
    const parts: string[] = [];
    let e = el;
    for (let i = 0; e && e.nodeType === 1 && i < 4; i++) {
      let s = e.tagName.toLowerCase();
      if (e.id) s += "#" + e.id;
      else {
        const c = (typeof e.className === "string" ? e.className : "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
        if (c) s += "." + c.replace(/[^\w.-]/g, "_");
      }
      const al = e.getAttribute && e.getAttribute("aria-label");
      if (al) s += '[aria-label="' + al.slice(0, 30) + '"]';
      parts.unshift(s);
      if (e.id || e.tagName === "ASIDE" || e.tagName === "MAIN") break;
      e = e.parentElement;
    }
    return parts.join(" > ");
  };
  const cs = (el: any) => getComputedStyle(el);
  const effOpacity = (el: any) => { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(cs(e).opacity || "1"); return o; };
  const hiddenByAria = (el: any) => !!el.closest("[aria-hidden='true'],[inert]");
  const vis = (el: any) => {
    const s = cs(el);
    if (s.display === "none" || s.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 && r.height <= 2) return false; // sr-only y similares
    if (effOpacity(el) < 0.05) return false;
    return r.width > 0 && r.height > 0;
  };
  const clippedByAncestor = (el: any) => {
    for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      const o = cs(a).overflowX;
      if (o !== "visible") return true;
    }
    return false;
  };
  /** Dentro de un contenedor plegado (altura o anchura 0 con recorte): no se ve, pero puede seguir en el orden de tabulación. */
  const collapsed = (el: any) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const st = cs(a);
      if (st.overflowX !== "visible" || st.overflowY !== "visible") { const r = a.getBoundingClientRect(); if (r.height < 2 || r.width < 2) return true; }
    }
    return false;
  };
  const owner = (el: any) => {
    const b = el.closest("[data-studio-block]");
    if (b) return "bloque:" + b.getAttribute("data-studio-block");
    const o = el.closest("aside,header,footer,nav,[role=dialog],[role=menu],[role=listbox],main");
    return o ? o.tagName.toLowerCase() + (o.getAttribute("aria-label") ? '[' + o.getAttribute("aria-label").slice(0, 24) + ']' : "") : "body";
  };
  const text = (el: any) => (el.textContent || "").replace(/\s+/g, " ").trim();
  const INTERACTIVE = "a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=switch],[role=combobox],summary";

  const out: any = {
    vw, vh, docScrollW: document.documentElement.scrollWidth, bodyScrollW: document.body ? document.body.scrollWidth : 0,
    hOverflowPage: document.documentElement.scrollWidth > vw + 1,
    offscreen: [], hiddenFocusable: [], containerOverflow: [], covered: [], tiny: [], overlaps: [], fontSmall: [], noName: [], noLabel: [], contrast: [],
    counts: { interactive: 0, textEls: 0, contrastChecked: 0, contrastSkippedImage: 0, tiny44: 0 },
  };

  // 1. Desborde horizontal (geométrico) y de contenedores
  const all = Array.from(document.body ? document.body.querySelectorAll("*") : []) as any[];
  const seen = new Set<string>();
  for (const el of all) {
    if (["SCRIPT", "STYLE", "NOSCRIPT", "HEAD", "META", "LINK", "PATH", "SVG", "USE", "DEFS", "CIRCLE", "RECT", "LINE", "G"].includes(el.tagName.toUpperCase())) continue;
    if (!vis(el) || hiddenByAria(el)) continue;
    const r = el.getBoundingClientRect();
    const isFixed = cs(el).position === "fixed";
    if ((r.right > vw + 1 || r.left < -1) && !clippedByAncestor(el)) {
      const k = sel(el);
      if (!seen.has(k) && out.offscreen.length < MAX * 2) {
        seen.add(k);
        out.offscreen.push({ sel: k, left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), fixed: isFixed, owner: owner(el), interactive: el.matches(INTERACTIVE) });
      }
    }
    const s = cs(el);
    if (s.display !== "inline" && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && (s.overflowX === "visible") && !el.matches(INTERACTIVE)) {
      const k = sel(el);
      if (!seen.has("c" + k) && out.containerOverflow.length < MAX) { seen.add("c" + k); out.containerOverflow.push({ sel: k, clientW: el.clientWidth, scrollW: el.scrollWidth, owner: owner(el) }); }
    }
  }

  // 2. Controles: nombre accesible, tapados, objetivos táctiles
  const nameOf = (el: any): string => {
    const al = el.getAttribute("aria-label");
    if (al && al.trim()) return al.trim();
    const lb = el.getAttribute("aria-labelledby");
    if (lb) { const t = lb.split(/\s+/).map((id: string) => (document.getElementById(id) || { textContent: "" }).textContent).join(" ").trim(); if (t) return t; }
    if (el.tagName === "INPUT") {
      const t = (el.getAttribute("type") || "").toLowerCase();
      if (["button", "submit", "reset"].includes(t) && el.value) return el.value;
      if (t === "image" && el.alt) return el.alt;
    }
    if (el.labels && el.labels.length) { const lt = Array.from(el.labels).map((l: any) => text(l)).join(" ").trim(); if (lt) return lt; }
    const tx = text(el);
    if (tx) return tx;
    const img = el.querySelector("img[alt]");
    if (img && (img.getAttribute("alt") || "").trim()) return img.getAttribute("alt").trim();
    const st = el.querySelector("svg title");
    if (st && (st.textContent || "").trim()) return st.textContent.trim();
    const ti = el.getAttribute("title");
    if (ti && ti.trim()) return ti.trim();
    return "";
  };
  const controls = (Array.from(document.querySelectorAll(INTERACTIVE)) as any[]).filter((el) => vis(el) && !hiddenByAria(el)).slice(0, 700);
  out.counts.interactive = controls.length;
  const rects = controls.map((el) => el.getBoundingClientRect());
  const live = new Set<number>();
  controls.forEach((el, i) => {
    const r = rects[i];
    if (collapsed(el)) { if (out.hiddenFocusable.length < MAX * 2) out.hiddenFocusable.push({ sel: sel(el), name: nameOf(el).slice(0, 30), tabindex: el.getAttribute("tabindex"), owner: owner(el) }); return; }
    live.add(i);
    const tag = el.tagName.toLowerCase();
    const isField = ["input", "select", "textarea"].includes(tag) && !["button", "submit", "reset", "image"].includes((el.getAttribute("type") || "").toLowerCase());
    if (isField) {
      const hasLabel = (el.labels && el.labels.length > 0) || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title");
      if (!hasLabel && out.noLabel.length < MAX) out.noLabel.push({ sel: sel(el), placeholder: el.getAttribute("placeholder") || "", owner: owner(el) });
    } else if (!nameOf(el) && out.noName.length < MAX) {
      out.noName.push({ sel: sel(el), w: Math.round(r.width), h: Math.round(r.height), owner: owner(el) });
    }
    // objetivo táctil (los enlaces en línea dentro de un párrafo quedan exentos)
    const inline = tag === "a" && cs(el).display === "inline";
    if (!inline && Math.min(r.width, r.height) < 24 && out.tiny.length < MAX * 2) out.tiny.push({ sel: sel(el), w: Math.round(r.width), h: Math.round(r.height), name: nameOf(el).slice(0, 30), owner: owner(el) });
    if (!inline && Math.min(r.width, r.height) < 44) out.counts.tiny44++;
    // tapado por otro elemento (en el centro, si está dentro de la pantalla)
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx > 0 && cx < vw && cy > 0 && cy < vh && out.covered.length < MAX) {
      const top = document.elementFromPoint(cx, cy) as any;
      if (top && !el.contains(top) && !top.contains(el) && !(el.labels && Array.from(el.labels).some((l: any) => l.contains(top)))) out.covered.push({ sel: sel(el), by: sel(top), name: nameOf(el).slice(0, 30), owner: owner(el) });
    }
  });
  // solapes entre controles visibles (ninguno contiene al otro; en la zona común manda uno de los dos)
  for (let i = 0; i < controls.length && out.overlaps.length < MAX; i++) {
    if (!live.has(i)) continue;
    for (let j = i + 1; j < controls.length; j++) {
      if (!live.has(j)) continue;
      const a = rects[i], b = rects[j];
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w < 4 || h < 4) continue;
      if (controls[i].contains(controls[j]) || controls[j].contains(controls[i])) continue;
      const cx = Math.max(a.left, b.left) + w / 2, cy = Math.max(a.top, b.top) + h / 2;
      if (cx < 0 || cy < 0 || cx > vw || cy > vh) continue;
      const top = document.elementFromPoint(cx, cy) as any;
      if (top && (controls[i].contains(top) || controls[j].contains(top))) {
        out.overlaps.push({ a: sel(controls[i]), b: sel(controls[j]), w: Math.round(w), h: Math.round(h), owner: owner(controls[i]) });
        if (out.overlaps.length >= MAX) break;
      }
    }
  }

  // 3. Texto: tamaño y contraste
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1;
  const g = cv.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  const cache = new Map<string, number[]>();
  const rgba = (c: string): number[] => {
    const hit = cache.get(c);
    if (hit) return hit;
    g.clearRect(0, 0, 1, 1);
    g.fillStyle = "#000";
    g.fillStyle = c;
    g.fillRect(0, 0, 1, 1);
    const d = g.getImageData(0, 0, 1, 1).data;
    const v = [d[0], d[1], d[2], d[3] / 255];
    cache.set(c, v);
    return v;
  };
  const lum = (c: number[]) => { const f = (x: number) => { const s = x / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const over = (top: number[], bottom: number[]) => { const a = top[3]; return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1]; };
  const backdrop = (el: any): number[] | null => {
    const layers: number[][] = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = cs(e);
      if (s.backgroundImage && s.backgroundImage !== "none") return null; // degradado o imagen: no calculable
      const c = rgba(s.backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 0.99) break;
    }
    let base = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  };
  const LEGAL = /©|copyright|aviso legal|política|privacidad|cookies|términos|condiciones|impressum|datenschutz/i;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const done = new Set<any>();
  let n: any;
  while ((n = walker.nextNode())) {
    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || done.has(el)) continue;
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TITLE", "OPTION"].includes(el.tagName)) continue;
    if (!vis(el) || hiddenByAria(el)) continue;
    done.add(el);
    const isCollapsed = collapsed(el);
    if (isCollapsed) continue;
    out.counts.textEls++;
    const s = cs(el);
    const size = parseFloat(s.fontSize);
    const weight = parseInt(s.fontWeight, 10) || 400;
    if (size < 12 && out.fontSmall.length < MAX * 3) {
      const interactive = !!el.closest("a,button,label,input,select,[role=button],[role=tab],[role=menuitem],[role=option]");
      const legal = LEGAL.test(t) || !!el.closest("footer");
      const kind = interactive ? "operativo (control)" : legal ? "legal/pie" : t.length >= 25 ? "operativo (texto)" : "etiqueta/decorativo (probable)";
      out.fontSmall.push({ sel: sel(el), size, text: t.slice(0, 50), kind, owner: owner(el), ancestor: el.parentElement ? sel(el.parentElement) : "" });
    }
    // contraste
    if (el.closest(":disabled,[aria-disabled='true'],[disabled]")) continue;
    const bg = backdrop(el);
    if (!bg) { out.counts.contrastSkippedImage++; continue; }
    const fgRaw = rgba(s.color);
    const op = effOpacity(el);
    const fg = over([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * op], bg);
    const l1 = lum(fg), l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    out.counts.contrastChecked++;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    if (ratio < need && out.contrast.length < MAX * 3) {
      out.contrast.push({ sel: sel(el), ratio: Math.round(ratio * 100) / 100, need, size, weight, fg: s.color, bg: "rgb(" + bg.slice(0, 3).map(Math.round).join(",") + ")", text: t.slice(0, 40), owner: owner(el) });
    }
  }
  return out;
}

/** Líneas de texto visibles del contenido principal (main), normalizadas, para comparar vistas. */
function visibleLines() {
  const m = document.querySelector("main");
  const raw = (m ? (m as HTMLElement).innerText : document.body.innerText) || "";
  return raw.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
}

const blocks = (tag: string) => [
  { ...createBlock("heading"), id: "h1", data: { ...createBlock("heading").data, title: `${tag} titular`, subtitle: "Subtítulo de laboratorio" } },
  { ...createBlock("text"), id: "t1", data: { title: "", align: "left", html: `<p>${tag} texto con <a href="/contacto">un enlace</a> y <strong>negrita</strong>.</p><table><thead><tr><th>Concepto</th><th>Importe</th></tr></thead><tbody><tr><td>Uno</td><td>10 €</td></tr><tr><td>Dos</td><td>20 €</td></tr></tbody></table>` } },
  { ...createBlock("image"), id: "i1", data: { ...createBlock("image").data, url: "/brand/dominio-banner.webp", alt: "Banner de laboratorio", caption: "Pie de foto de laboratorio" } },
  { ...createBlock("carousel"), id: "c1", data: { title: "Galería", images: [1, 2, 3, 4].map((i) => ({ url: "/brand/elephant-mark.png", alt: `Foto ${i}` })), perView: "3", autoplay: "off", lightbox: "off" } },
  createBlock("cards"),
  createBlock("comparison"),
  { ...createBlock("columns"), id: "k1", data: { ...createBlock("columns").data, imageUrl: "/brand/elephant-mark.png", imageAlt: "Marca", buttonLabel: "Más información", buttonUrl: "/contacto" } },
  { ...createBlock("button"), id: "b1" },
  { ...createBlock("form"), id: "f1" },
  createBlock("pricing"),
  { ...createBlock("video"), id: "v1", data: { title: "Vídeo", url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", caption: "Pie del vídeo" } },
  createBlock("tabs"),
  createBlock("accordion"),
  createBlock("faq"),
  createBlock("features"),
  { ...createBlock("text"), id: "t9", data: { title: "", align: "left", html: `<p>${tag} cierre</p>` } },
];

interface Setup { slug: string; tag: string; storageState: Awaited<ReturnType<BrowserContext["storageState"]>> }
let setup: Setup | null = null;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  await login(page);
  const tag = "QA resp " + Math.random().toString(36).slice(2, 6);
  const c = await createPage(page, `${tag} pagina`, blocks(tag), "qa-e2e-resp-");
  expect(c.save.status, c.save.error ?? "guardar la página de laboratorio").toBe(200);
  const p = await trpc(page, "cms.publishPage", { slug: c.slug });
  expect(p.status, p.error ?? p.raw).toBe(200);
  setup = { slug: c.slug, tag, storageState: await ctx.storageState() };
  await ctx.close();
});

test.afterAll(async ({ browser }) => {
  if (!setup) return;
  const ctx = await browser.newContext({ baseURL: BASE, storageState: setup.storageState });
  const page = await ctx.newPage();
  await page.goto("/admin", { waitUntil: "domcontentloaded" }).catch(() => undefined);
  await dispose(page, setup.slug);
  await ctx.close();
});

async function newCtx(browser: Browser, w: number) {
  const h = w === 390 ? 844 : w === 768 ? 1024 : 900;
  const ctx = await browser.newContext({ baseURL: BASE, storageState: setup!.storageState, viewport: { width: w, height: h }, isMobile: w === 390, hasTouch: w <= 768, deviceScaleFactor: w === 390 ? 2 : 1 });
  const origin = new URL(BASE).origin;
  await ctx.route((u) => u.origin !== origin, (r) => r.abort());
  return ctx;
}

const shortAudit = (a: any) => ({
  hOverflowPage: a.hOverflowPage, docScrollW: a.docScrollW, vw: a.vw,
  fueraDePantalla: a.offscreen.length, plegadosEnfocables: a.hiddenFocusable.length, contenedoresDesbordados: a.containerOverflow.length, tapados: a.covered.length, solapes: a.overlaps.length,
  objetivos24: a.tiny.length, objetivos44: a.counts.tiny44, textoMenor12: a.fontSmall.length, sinNombre: a.noName.length, camposSinEtiqueta: a.noLabel.length,
  contrasteInsuficiente: a.contrast.length, contrasteComprobados: a.counts.contrastChecked, contrasteSinCalcular: a.counts.contrastSkippedImage, controles: a.counts.interactive,
});

async function runWidth(browser: Browser, w: number) {
  const info = test.info();
  const probe = { consola: [] as string[], pagina: [] as string[], red: [] as string[] };
  const ctx = await newCtx(browser, w);
  const results: Record<string, any> = {};
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error" && !KNOWN_404.test(m.location().url)) probe.consola.push(`${m.text().slice(0, 140)} @ ${m.location().url.replace(/\?.*/, "").slice(0, 80)}`); });
  page.on("pageerror", (e) => probe.pagina.push(String(e.message).slice(0, 160)));
  page.on("response", (r) => { if (r.status() >= 400 && !KNOWN_404.test(r.url())) probe.red.push(`${r.status()} ${r.url().replace(/\?.*/, "").slice(0, 120)}`); });

  const tStart = performance.now();
  const detail = (name: string, where: string, a: any) => {
    const pick = (k: string, n: number) => (a[k] as any[]).slice(0, n);
    const d = { fuera: pick("offscreen", 6), plegados: pick("hiddenFocusable", 6), contenedores: pick("containerOverflow", 4), tapados: pick("covered", 5), solapes: pick("overlaps", 5), sinNombre: pick("noName", 6), sinEtiqueta: pick("noLabel", 4), objetivos24: pick("tiny", 5), fuente12: pick("fontSmall", 8), contraste: pick("contrast", 8) };
    console.log(`[responsive-det] ${w} ${name} ${where} ` + JSON.stringify(d));
  };
  const shot = async (name: string, full = false) => { await page.screenshot({ path: outPath(`${w}-${name}.jpg`), type: "jpeg", quality: 50, fullPage: full }).catch(() => undefined); };
  const audit = async (name: string, canvas?: Frame) => {
    await page.waitForTimeout(450); // fin de las animaciones de entrada (menús, hojas laterales) antes de medir
    const main = await page.evaluate(auditInPage, { maxList: 12 });
    const entry: any = { main, resumen: shortAudit(main) };
    if (canvas) { entry.canvas = await canvas.evaluate(auditInPage, { maxList: 12 }).catch(() => null); if (entry.canvas) entry.resumenLienzo = shortAudit(entry.canvas); }
    results[name] = entry;
    console.log(`[responsive] ${w} ${name} ${((performance.now() - tStart) / 1000).toFixed(0)}s ` + JSON.stringify(entry.resumen) + (entry.resumenLienzo ? " LIENZO " + JSON.stringify(entry.resumenLienzo) : ""));
    detail(name, "main", main);
    if (entry.canvas) detail(name, "lienzo", entry.canvas);
  };
  const state = async (name: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e: any) { results[name] = { noAlcanzado: String(e?.message ?? e).split("\n")[0].slice(0, 200) }; console.log(`[responsive] ${w} ${name} NO ALCANZADO: ${results[name].noAlcanzado}`); }
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(400);
  };
  const ensureLeft = async (open: boolean) => {
    const hide = page.getByRole("button", { name: "Ocultar panel izquierdo" });
    const show = page.getByRole("button", { name: "Mostrar panel izquierdo" });
    if (open && (await show.isVisible().catch(() => false))) await show.click();
    if (!open && (await hide.isVisible().catch(() => false))) await hide.click();
  };
  const ensureInspector = async () => {
    if (await page.locator(INSPECTOR).isVisible().catch(() => false)) return;
    await page.getByRole("button", { name: "Mostrar inspector" }).click();
    await expect(page.locator(INSPECTOR)).toBeVisible({ timeout: 15_000 });
  };
  const selectBlock = async (fr: Frame, id: string) => {
    await ensureLeft(false);
    await fr.locator(`[data-studio-block="${id}"]`).first().evaluate((e) => (e as HTMLElement).scrollIntoView({ block: "center" })).catch(() => undefined);
    await page.waitForTimeout(250);
    await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 14, y: 10 }, timeout: 20_000 });
    await ensureInspector();
  };

  const canvasFrameOf = () => page.frames().find((f) => f !== page.mainFrame());

  // ── EDITOR ──
  await page.goto("/admin/studio/" + setup!.slug, { waitUntil: "domcontentloaded" });
  await dismissGuide(page);
  await expect(page.getByRole("button", { name: /Ocultar panel izquierdo|Mostrar panel izquierdo/ })).toBeVisible({ timeout: 60_000 });
  const fr = await canvasReady(page, 10, 90_000);
  await dismissGuide(page);
  await page.waitForTimeout(1500);

  await state("editor/base", async () => { await audit("editor/base", fr); await shot("editor-base"); });
  // ── Texto: editor, vista previa y web pública (a 1440 y a 390) ──
  if (w === 1440 || w === 390) {
    await state("texto/comparacion", async () => {
      const edLines: string[] = await fr.evaluate(visibleLines);
      const pv = await ctx.newPage();
      await pv.goto(`/admin/cms/paginas/vista-previa/${setup!.slug}`, { waitUntil: "domcontentloaded" });
      await expect(pv.locator("body")).toContainText(`${setup!.tag} cierre`, { timeout: 60_000 });
      await pv.waitForTimeout(800);
      const pvLines: string[] = await pv.evaluate(visibleLines);
      await pv.close();
      const pb = await ctx.newPage();
      await pb.goto("/" + setup!.slug, { waitUntil: "domcontentloaded" });
      await expect(pb.locator("body")).toContainText(`${setup!.tag} cierre`, { timeout: 60_000 });
      await pb.waitForTimeout(800);
      const pbLines: string[] = await pb.evaluate(visibleLines);
      await pb.close();
      const diff = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
      results["texto/comparacion"] = {
        lineas: { editor: edLines.length, vistaPrevia: pvLines.length, publica: pbLines.length },
        soloEditor_vs_publica: diff(edLines, pbLines).slice(0, 20), soloPublica_vs_editor: diff(pbLines, edLines).slice(0, 20),
        soloVistaPrevia_vs_publica: diff(pvLines, pbLines).slice(0, 20), soloPublica_vs_vistaPrevia: diff(pbLines, pvLines).slice(0, 20),
      };
      console.log(`[responsive] ${w} texto/comparacion ` + JSON.stringify(results["texto/comparacion"]));
    });
  }

  await state("editor/panel-izquierdo-anadir", async () => {
    await ensureLeft(true);
    await page.getByRole("tab", { name: "Añadir" }).click({ timeout: 15_000 });
    await page.waitForTimeout(400);
    await audit("editor/panel-izquierdo-anadir"); await shot("editor-anadir");
  });
  await state("editor/panel-izquierdo-estructura", async () => {
    await ensureLeft(true);
    await page.getByRole("tab", { name: "Estructura" }).click({ timeout: 15_000 });
    await expect(page.locator("ol[aria-label='Bloques de la página'] > li").first()).toBeVisible({ timeout: 15_000 });
    await audit("editor/panel-izquierdo-estructura"); await shot("editor-estructura");
  });
  await state("editor/inspector-texto", async () => { await selectBlock(fr, "t1"); await page.waitForTimeout(400); await audit("editor/inspector-texto", fr); await shot("editor-inspector-texto"); });
  await state("editor/inspector-formulario", async () => { await selectBlock(fr, "f1"); await page.waitForTimeout(400); await audit("editor/inspector-formulario"); await shot("editor-inspector-formulario"); });
  await state("editor/selector-abierto", async () => {
    await selectBlock(fr, "b1");
    await page.locator(INSPECTOR).getByRole("combobox", { name: "A dónde lleva" }).click({ timeout: 15_000 });
    await expect(page.getByRole("listbox")).toBeVisible({ timeout: 10_000 });
    await audit("editor/selector-abierto"); await shot("editor-selector");
  });
  await state("editor/menu-mas-opciones", async () => {
    await page.getByRole("button", { name: "Más opciones" }).click({ timeout: 15_000 });
    await expect(page.getByRole("menu")).toBeVisible({ timeout: 10_000 });
    await audit("editor/menu-mas-opciones"); await shot("editor-menu");
  });
  await state("editor/historial", async () => {
    const direct = page.getByRole("button", { name: "Historial de versiones" });
    if (await direct.isVisible().catch(() => false)) await direct.click();
    else { await page.getByRole("button", { name: "Más opciones" }).click(); await page.getByRole("menuitem", { name: /Historial/ }).click(); }
    await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: 10_000 });
    await audit("editor/historial"); await shot("editor-historial");
  });
  await state("editor/dispositivo-y-zoom", async () => {
    const tablet = page.getByRole("radio", { name: /Tableta|Tablet/ });
    if (await tablet.isVisible().catch(() => false)) { await tablet.click(); await page.waitForTimeout(700); }
    await audit("editor/dispositivo-tableta", canvasFrameOf()); await shot("editor-tableta");
  });
  await state("editor/dispositivo-movil", async () => {
    const mob = page.getByRole("radio", { name: /Móvil/ });
    if (await mob.isVisible().catch(() => false)) { await mob.click(); await page.waitForTimeout(900); }
    await audit("editor/dispositivo-movil", canvasFrameOf()); await shot("editor-movil");
  });

  // ── RENDER PÚBLICO y VISTA PREVIA (auditoría) ──
  for (const [name, path] of [["publica", "/" + setup!.slug], ["vista-previa", `/admin/cms/paginas/vista-previa/${setup!.slug}`]] as const) {
    await state(name, async () => {
      const p = await ctx.newPage();
      await p.goto(path, { waitUntil: "domcontentloaded" });
      await expect(p.locator("body")).toContainText(`${setup!.tag} cierre`, { timeout: 60_000 });
      await p.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); });
      await p.waitForTimeout(800);
      const a = await p.evaluate(auditInPage, { maxList: 12 });
      results[name] = { main: a, resumen: shortAudit(a) };
      console.log(`[responsive] ${w} ${name} ` + JSON.stringify(results[name].resumen));
      await p.screenshot({ path: outPath(`${w}-${name}.jpg`), type: "jpeg", quality: 45, fullPage: true }).catch(() => undefined);
      if (name === "publica" && w < 1024) {
        // Menú móvil abierto: es el estado en que se ven (y se miden) sus enlaces
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.getByRole("button", { name: "Abrir el menú" }).click({ timeout: 10_000 });
        await p.waitForTimeout(700);
        const a2 = await p.evaluate(auditInPage, { maxList: 12 });
        results["publica/menu-movil-abierto"] = { main: a2, resumen: shortAudit(a2) };
        console.log(`[responsive] ${w} publica/menu-movil-abierto ` + JSON.stringify(results["publica/menu-movil-abierto"].resumen));
        detail("publica/menu-movil-abierto", "main", a2);
        await p.screenshot({ path: outPath(`${w}-publica-menu-abierto.jpg`), type: "jpeg", quality: 50 }).catch(() => undefined);
      }
      await p.close();
    });
  }

  results["errores"] = { consola: [...new Set(probe.consola)].slice(0, 20), pagina: [...new Set(probe.pagina)].slice(0, 20), red: [...new Set(probe.red)].slice(0, 20) };
  console.log(`[responsive] ${w} ERRORES ` + JSON.stringify(results["errores"]));
  const file = outPath(`responsive-${w}.json`);
  writeFileSync(file, JSON.stringify({ ancho: w, emulacionMovil: w === 390, resultados: results }, null, 1));
  await info.attach(`responsive-${w}.json`, { path: file, contentType: "application/json" });
  await ctx.close();
  expect(probe.pagina, "excepciones no capturadas").toEqual([]);
}

for (const w of WIDTHS) {
  test(`RESPONSIVE ${w}px: editor y render público`, async ({ browser }) => {
    test.setTimeout(420_000);
    await runWidth(browser, w);
  });
}
