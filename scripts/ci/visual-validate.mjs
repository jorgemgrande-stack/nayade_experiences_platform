#!/usr/bin/env node
/**
 * Validación visual y funcional con Playwright (solo CI / laboratorio, datos sintéticos, solo localhost).
 * Motor común de Core y CRM; cada repositorio aporta su PLAN (--plan <fichero>), que exporta por defecto
 *   async ({ stack, env }) => ({ targets: [...], journeys: [...] })
 *
 * target:  { name, origin, themeKey?, themeDark?, themeLight?, login(browser) -> storageState|undefined,
 *            routes: [{ path, group, expect?: RegExp }], widths? }
 * journey: { name, group, run(h) }   (lanza una excepción si falla; h.ctx(...) crea contextos con vídeo solo ante error)
 *
 * Mide, por ruta, ancho y tema (claro/oscuro), con los mismos criterios que Admin 2.0 (SKICENTER): desborde horizontal de
 * página, texto < 12 px, contenido recortado, errores de consola/página, 4xx/5xx de la API, página en blanco, formulario de
 * login, redirección a otra pantalla y pantalla sin contenido real. Todo tráfico que no sea del propio servidor se aborta.
 *
 * Entorno: STACK_INFO_FILE, OUT_DIR (ci-out), WIDTHS (390,768,1366,1440,1920), GROUPS (filtra por grupo, coma),
 *          STRICT=true (sale con error si hay regresiones), BASELINE_FILE (defectos heredados),
 *          WRITE_BASELINE=<fichero> (escribe la línea base de la ejecución).
 * Veredicto: con línea base, falla por REGRESIONES (más defectos de un tipo que la base), por validaciones no válidas
 * (login, redirección, vacío, blanco) y por cualquier recorrido funcional que falle. Sin línea base, cualquier defecto cuenta.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const planPath = argv[argv.indexOf("--plan") + 1];
if (!planPath || argv.indexOf("--plan") < 0) { console.error("Uso: visual-validate.mjs --plan <fichero>"); process.exit(2); }

const OUT = path.resolve(process.env.OUT_DIR ?? "ci-out");
const WIDTHS = (process.env.WIDTHS ?? "390,768,1366,1440,1920").split(/[\s,]+/).filter(Boolean).map(Number);
const GROUPS = (process.env.GROUPS ?? "").split(/[\s,]+/).filter(Boolean);
const STRICT = process.env.STRICT === "true";
/** Táctil y contraste son informativos salvo que se pida bloquear (contra una línea base regenerada). */
const BLOCK_A11Y = process.env.BLOCK_A11Y === "true";
/** EXIGIR_DATOS=true: una pantalla «sin datos suficientes» (estado vacío no declarado) cuenta como validación no válida. Por defecto solo se informa. */
const REQUIRE_DATA = process.env.EXIGIR_DATOS === "true";
const MAX_SHOTS = 30;
const ALL_SHOTS = process.env.CAPTURAS === "true";
let allShots = 0;
fs.mkdirSync(path.join(OUT, "screens"), { recursive: true });

let BASELINE = null;
if (process.env.BASELINE_FILE && fs.existsSync(process.env.BASELINE_FILE)) {
  const b = JSON.parse(fs.readFileSync(process.env.BASELINE_FILE, "utf8"));
  BASELINE = b.counts ?? {};
}

const stack = process.env.STACK_INFO_FILE && fs.existsSync(process.env.STACK_INFO_FILE) ? JSON.parse(fs.readFileSync(process.env.STACK_INFO_FILE, "utf8")) : null;
const planMod = await import(pathToFileURL(path.resolve(planPath)).href);
const plan = await planMod.default({ stack, env: process.env });
// Las rutas pedidas con `rutas`/`rutas_fichero` (grupo «rutas») se miden SIEMPRE; con grupos=rutas, solo ellas
const inGroup = (g) => g === "rutas" || !GROUPS.length || GROUPS.includes(g);

const isLocalFor = (hosts) => (u) => { try { const x = new URL(u); return hosts.has(x.host) || x.hostname.endsWith(".localhost") || x.hostname === "localhost" || x.hostname === "127.0.0.1" || ["data:", "blob:", "about:"].includes(x.protocol); } catch { return true; } };

/** Se ejecuta en la página: devuelve las mediciones. */
function measureInPage() {
  const de = document.documentElement;
  const hiddenDeep = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0 || n.hidden || n.getAttribute("aria-hidden") === "true" || (n.tagName === "DETAILS" && !n.open && n !== el)) return true;
      if (n.id && document.querySelector(`[aria-expanded="false"][aria-controls="${CSS.escape(n.id)}"]`)) return true;
      if (n.matches?.('[data-state="closed"]')) return true;
    }
    const r = el.getBoundingClientRect();
    return r.right <= 0 || r.left >= window.innerWidth;
  };
  const small = []; let nSmall = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode; const t = n.textContent.trim(); if (!t) continue;
    const el = n.parentElement; if (!el || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName)) continue;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (cs.visibility === "hidden" || cs.display === "none" || r.width === 0 || r.height === 0) continue;
    if (el.closest(".sr-only,[class*=sr-only]")) continue;
    if (parseFloat(cs.fontSize) < 12) { nSmall++; if (small.length < 6) small.push(`${el.tagName}:${t.slice(0, 40)}@${cs.fontSize}`); }
  }
  const inner = []; let shell = 0;
  for (const e of document.querySelectorAll("body *")) {
    const c = getComputedStyle(e); const r = e.getBoundingClientRect();
    if (!r.width || !r.height || c.visibility === "hidden" || c.display === "none") continue;
    if (c.webkitLineClamp && c.webkitLineClamp !== "none") continue; // recorte intencionado
    const clips = /hidden|clip/.test(c.overflowX + c.overflowY) || c.textOverflow === "ellipsis";
    const txt = (e.textContent || "").trim();
    if (!clips || !txt || e.closest(".sr-only,[class*=sr-only]") || hiddenDeep(e)) continue; // texto solo para lectores de pantalla: no es visible
    if (e.closest("aside,[data-sidebar]") || /sidebar-/.test(String(e.className))) { shell++; continue; } // menú lateral global: se cuenta aparte
    const dv = e.scrollHeight - e.clientHeight, dh = e.scrollWidth - e.clientWidth;
    if (dv > 1 || dh > 1) inner.push({ el: (e.tagName + "." + String(e.className).split(" ").slice(0, 3).join(".")).slice(0, 70), dv, dh, text: txt.slice(0, 70) });
  }
  // Táctil (solo móvil): controles interactivos con lado menor <32 px. Informativo.
  const tap = []; let nTap = 0;
  if (window.innerWidth <= 480) {
    for (const e of document.querySelectorAll("button,a[href],select,textarea,input:not([type=hidden]),[role=button],[role=tab],[role=menuitem]")) {
      const c = getComputedStyle(e); if (c.display === "inline" || c.visibility === "hidden" || c.display === "none") continue;
      const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest(".sr-only,[class*=sr-only]") || hiddenDeep(e)) continue;
      if (Math.min(r.width, r.height) < 32) { nTap++; if (tap.length < 6) tap.push(`${e.tagName}:${(e.textContent || e.getAttribute("aria-label") || "").trim().slice(0, 30)}@${Math.round(r.width)}x${Math.round(r.height)}`); }
    }
  }
  // Contraste: color del texto frente al fondo calculado (se salta si hay imagen/degradado). Informativo.
  // Cualquier formato CSS de color (rgb, oklch, color(srgb…), color-mix…: Tailwind 4 los devuelve así) se convierte con un lienzo.
  // Antes solo se leía rgb(): un fondo oscuro en oklch/color-mix se ignoraba y se medía contra blanco (falso 1,00 en /admin/tpv).
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const cache = new Map();
  const parse = (s) => {
    if (!s || s === "transparent") return s === "transparent" ? { r: 0, g: 0, b: 0, a: 0 } : null;
    if (cache.has(s)) return cache.get(s);
    let out = null;
    const m = s.match(/^rgba?\(([^)]+)\)$/);
    if (m) { const p = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); out = { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
    else { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#010203"; cx.fillStyle = s; if (!(cx.fillStyle === "#010203" && !/#010203/i.test(s))) { cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; out = { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }; } }
    cache.set(s, out); return out;
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  // Fondo REAL bajo el texto: se recorre la pila de elementos pintados en el punto del texto (de arriba abajo, desde el propio
  // elemento), de modo que capas fijas (fixed inset-0), superposiciones hermanas y contenedores con fondo propio cuentan.
  const stackAt = (el) => {
    const rc = el.getBoundingClientRect();
    const x = Math.min(Math.max(rc.left + Math.min(rc.width / 2, 40), 0), innerWidth - 1), y = Math.min(Math.max(rc.top + rc.height / 2, 0), innerHeight - 1);
    if (!(rc.width > 0 && rc.height > 0) || rc.bottom < 0 || rc.top > innerHeight) return null;
    const st = document.elementsFromPoint(x, y);
    const i = st.findIndex((n) => n === el || el.contains(n) || n.contains(el));
    return i < 0 ? null : st.slice(i);
  };
  const bgOf = (el) => {
    const layers = [];
    const pila = stackAt(el);
    for (const n of (pila ?? (function* () { for (let q = el; q; q = q.parentElement) yield q; })())) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== "none") return null;
      const c = parse(cs.backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    let base = { r: 255, g: 255, b: 255 };
    for (const c of layers.reverse()) base = { r: c.r * c.a + base.r * (1 - c.a), g: c.g * c.a + base.g * (1 - c.a), b: c.b * c.a + base.b * (1 - c.a) };
    return base;
  };
  const low = []; let nContrast = 0; const seen = new Set(); let checked = 0;
  const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w2.nextNode() && checked < 600) {
    const n = w2.currentNode; const t = n.textContent.trim(); if (!t) continue;
    const el = n.parentElement; if (!el || seen.has(el) || ["SCRIPT", "STYLE", "NOSCRIPT", "OPTION"].includes(el.tagName)) continue;
    seen.add(el);
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    if (cs.visibility === "hidden" || cs.display === "none" || !r.width || !r.height || el.closest(".sr-only,[class*=sr-only]") || hiddenDeep(el) || el.closest("[disabled],[aria-disabled=true]")) continue;
    const fg = parse(cs.color), bg = bgOf(el); if (!fg || !bg) continue;
    checked++;
    let op = 1; for (let q = el; q; q = q.parentElement) op *= parseFloat(getComputedStyle(q).opacity);
    const a = fg.a * op;
    const eff = { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a) };
    const L1 = lum(eff), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const px = parseFloat(cs.fontSize), large = px >= 24 || (px >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
    if (ratio < (large ? 3 : 4.5)) { nContrast++; if (low.length < 6) low.push(`${el.tagName}:${t.slice(0, 30)}@${ratio.toFixed(2)}${op < 1 ? " op=" + op.toFixed(2) : ""}${fg.a < 1 ? " fa=" + fg.a.toFixed(2) : ""}`); }
  }
  return {
    nTap, tap, nContrast, low,
    title: document.title, url: location.pathname, hash: location.hash,
    overflowX: de.scrollWidth - de.clientWidth, bodyOverflowX: document.body.scrollWidth - de.clientWidth,
    nSmall, small, shellClipped: shell, inner: inner.length, innerSample: inner.slice(0, 8),
    blankPage: (document.body.innerText || "").trim().length < 20,
    // Señales de que NO se está validando la pantalla pedida: login, contenido vacío, sin controles ni cabecera.
    // Login real = campo de contraseña SIN el armazón del panel (menú lateral/navegación) o en una ruta /login; un campo de contraseña legítimo dentro de una pantalla del panel (token, credenciales de integración) no es login
    loginForm: !!document.querySelector("input[type=password]") && (/\/login|\/entrar|\/acceso/.test(location.pathname) || !document.querySelector("aside, nav, [role=navigation]")),
    contentChars: ((document.querySelector("main") || document.body).innerText || "").trim().length,
    controls: document.querySelectorAll("button,a[href],input,select,textarea,[role=tab],table").length,
    headings: document.querySelectorAll("h1,h2,h3,[role=heading]").length,
    // Datos visibles: filas de tabla/lista/tarjeta y texto de estado vacío («no hay…», «sin …»)
    // Campos de formulario visibles en el contenido: una pantalla de configuración con varios campos no es una lista vacía
    // Marca de datos sembrados: el laboratorio nombra todo con [LAB]; si se ve en el contenido, la pantalla muestra datos sembrados aunque otra zona diga «no hay…»
    labMarker: /\[LAB\]/.test(((document.querySelector("main") || document.body).innerText || "")),
    sample: ((document.querySelector("main") || document.body).innerText || "").replace(/\s+/g, " ").trim().slice(0, 260),
    texto: (((document.querySelector("main") || document.body).innerText || "").slice(0, 8000) + "\n" + [...document.querySelectorAll("main input, main select, main textarea")].map((e) => e.value).filter(Boolean).join(" | ")),
    // Pantalla de «No incluido en tu plan» (restricción de LICENCIA): el producto la muestra en lugar de la sección
    noContratada: /No incluido en tu plan/i.test(((document.querySelector("main") || document.body).innerText || "").slice(0, 1500)),
    // Identidad gráfica en vigor (variables CSS de marca): sirve para acreditar el perfil «marca propia» frente al de serie
    cssPrimary: (getComputedStyle(document.documentElement).getPropertyValue("--primary") || "").trim().slice(0, 60),
    cssBrand: (getComputedStyle(document.documentElement).getPropertyValue("--brand-primary") || getComputedStyle(document.documentElement).getPropertyValue("--color-primary") || "").trim().slice(0, 60),
    formFields: [...document.querySelectorAll("main input:not([type=hidden]), main select, main textarea")].filter((e) => e.getClientRects().length).length,
    dataRows: document.querySelectorAll("main tbody tr, main [role=row], main [data-row], main [data-testid*=row], main ul > li, main [data-testid*=card]").length,
    emptyText: /\b(no hay|sin (datos|resultados|registros|clientes|elementos)|a[uú]n no|todav[ií]a no|no se (han )?encontr|vac[ií]o|no results)\b/i.test(((document.querySelector("main") || document.body).innerText || "").slice(0, 4000)),
  };
}

const browser = await chromium.launch();
const results = [];
const journeyResults = [];
let shots = 0, blocked = 0;

async function sweep(target) {
  const routes = target.routes.filter((r) => inGroup(r.group ?? target.name));
  if (!routes.length) return;
  const BASE = target.origin.replace(/\/$/, "");
  const isLocal = isLocalFor(new Set([new URL(BASE).host]));
  // Rutas que la pila de laboratorio no monta (artefactos del arnés, no del producto): no cuentan como defecto
  const ignored = (u) => (target.ignore ?? []).some((re) => re.test(String(u)));
  const ignoredText = (t) => (target.ignoreText ?? []).some((re) => re.test(String(t)));
  const widths = target.widths ?? WIDTHS;
  let state;
  try { state = target.login ? await target.login(browser) : undefined; } catch (e) { results.push({ target: target.name, fatal: `login de ${target.name}: ${String(e).slice(0, 200)}` }); return; }
  const themes = target.themes ?? ["light", "dark"];
  const combos = themes.flatMap((theme) => widths.map((w) => [theme, w]));
  const CONC = Number(process.env.CONCURRENCY ?? 2);
  const runCombo = async ([theme, w]) => {
    const ctx = await browser.newContext({ storageState: state, viewport: { width: w, height: 900 }, serviceWorkers: "block" });
    await ctx.route("**/*", (route) => { if (isLocal(route.request().url())) return route.continue(); blocked++; return route.abort("blockedbyclient"); });
    await ctx.addInitScript(([key, dark, light, t]) => {
      try { if (key) localStorage.setItem(key, t === "dark" ? dark : light); } catch {}
      if (key && t === "dark") document.documentElement?.classList.add("dark");
    }, [target.themeKey ?? "", target.themeDark ?? "dark", target.themeLight ?? "light", theme]);
    const page = await ctx.newPage();
    const errs = [], net = [];
    page.on("console", (m) => { if (m.type() === "error" && isLocal(m.location()?.url || BASE) && !ignored(m.location()?.url) && !ignoredText(m.text())) errs.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => errs.push("PAGEERR " + String(e).slice(0, 200)));
    page.on("response", async (rs) => { if (rs.status() >= 400 && isLocal(rs.url()) && !ignored(rs.url())) { let b = ""; try { b = (await rs.text()).replace(/\s+/g, " ").slice(0, 160); } catch {} net.push(rs.status() + " " + rs.url().replace(BASE, "").slice(0, 100) + (b ? " => " + b : "")); } });
    for (const rt of routes) {
      const route = rt.path;
      let navErr = null, m;
      // Un fallo transitorio del arnés (5xx o error de consola sueltos) se reintenta UNA vez; un defecto real se repite y cuenta
      for (let attempt = 0; attempt < 2; attempt++) {
        errs.length = 0; net.length = 0; navErr = null;
        try { await page.goto(BASE + route, { waitUntil: "load", timeout: 45000 }); await page.waitForLoadState("networkidle", { timeout: 3500 }).catch(() => {}); } catch (e) { navErr = "NAV " + String(e).slice(0, 120); }
        if (target.themeKey) await page.evaluate((t) => document.documentElement.classList.toggle("dark", t === "dark"), theme).catch(() => {});
        await page.waitForTimeout(500);
        // Animación de entrada a medias (opacidad parcial) = contraste falso: si hay avisos, se espera a que acaben y se vuelve a medir
        try {
          m = await page.evaluate(measureInPage);
          if (m.nContrast > 0) {
            await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 3000))])).catch(() => {});
            await page.waitForTimeout(1500);
            m = await page.evaluate(measureInPage);
          }
        } catch (e) { m = { fatal: String(e).slice(0, 150), overflowX: 0, nSmall: 0, inner: 0, innerSample: [], small: [] }; }
        if (!(errs.length || net.some((x) => /^5/.test(x)) || navErr)) break;
      }
      if (m.texto !== undefined) { if (rt.evidencia) { try { if (new RegExp(rt.evidencia, "i").test(m.texto)) m.labMarker = true; } catch {} } delete m.texto; }
      const uniqErrs = [...new Set([...(navErr ? [navErr] : []), ...errs])].slice(0, 5);
      const uniqNet = [...new Set(net)].slice(0, 5);
      const defects = [];
      if (m.fatal) defects.push("medición fallida");
      if (m.overflowX > 1) defects.push(`desborde horizontal de página ${m.overflowX}px`);
      if (m.nSmall > 0) defects.push(`${m.nSmall} textos <12px`);
      if (m.inner > 0) defects.push(`${m.inner} elementos con contenido recortado`);
      if (uniqErrs.length) defects.push(`${uniqErrs.length} errores de consola/página`);
      if (uniqNet.some((x) => /^5/.test(x))) defects.push("errores 5xx de red");
      if (uniqNet.some((x) => /^4\d\d \/(api|trpc|cp)\//.test(x))) defects.push("la pantalla recibe 4xx de la API (datos sin cargar)");
      if (m.blankPage) defects.push("página en blanco");
      if (!m.fatal && !navErr) {
        const loc = rt.expect ?? null;
        if (loc) { if (!loc.test((m.url ?? "") + (m.hash ?? ""))) defects.push(`redirección: se pidió ${route} y se cargó ${m.url}${m.hash}`); }
        else {
          const wantPath = route.split("?")[0].split("#")[0].replace(/\/$/, "");
          if (m.url && !(m.url === wantPath || m.url.startsWith(wantPath + "/") || wantPath === "")) defects.push(`redirección: se pidió ${wantPath} y se cargó ${m.url} (no se valida la pantalla pedida)`);
        }
      }
      if (m.loginForm && !rt.allowLogin) defects.push("formulario de login: sesión no válida, no se valida la pantalla");
      if (!m.blankPage && !m.fatal && ((!rt.allowEmpty && m.contentChars < 60) || m.controls < 2 || (m.headings < 1 && !m.labMarker))) defects.push(`pantalla sin contenido real (${m.contentChars} caracteres, ${m.controls} controles, ${m.headings} cabeceras)`);
      const warns = [m.shellClipped ? `menú lateral global con ${m.shellClipped} texto(s) recortado(s) (no cuenta)` : null, uniqNet.filter((x) => !/^5/.test(x)).length ? `respuestas 4xx: ${uniqNet.filter((x) => !/^5/.test(x)).join("; ")}` : null].filter(Boolean);
      // Estado de la pantalla (criterio estricto: que la ruta responda NO la acredita)
      const net403 = uniqNet.some((x) => /^40[13] /.test(x));
      let scr;
      if (m.fatal) scr = "no-medida";
      else if (navErr || uniqNet.some((x) => /^5/.test(x)) || m.blankPage) scr = "error-carga";
      else if (net403) scr = "error-permisos";
      else if (m.loginForm && !rt.allowLogin) scr = "login";
      else if (defects.some((d) => d.startsWith("redirección"))) scr = "redireccion";
      else if (m.noContratada) scr = "no-contratada";
      else if (rt.allowEmpty) scr = "vacio-legitimo";
      else if (m.contentChars < 60 || m.controls < 2 || (m.headings < 1 && !m.labMarker) || (m.emptyText && m.dataRows < 2 && m.formFields < 6 && !m.labMarker)) scr = "sin-datos";
      else scr = "funcional";
      if (scr === "sin-datos" && REQUIRE_DATA && !defects.some((d) => d.startsWith("pantalla sin contenido"))) defects.push("pantalla sin contenido real: sin datos de laboratorio suficientes (no acreditada)");
      let shot = null;
      if (ALL_SHOTS && allShots < 800) {
        fs.mkdirSync(path.join(OUT, "screens", "all"), { recursive: true });
        await page.screenshot({ path: path.join(OUT, `screens/all/${target.name}-${theme}-${w}-${route.replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}.jpg`), type: "jpeg", quality: 55 }).then(() => { allShots++; }).catch(() => {});
      }
      if (defects.length && shots < MAX_SHOTS) {
        shot = `screens/${target.name}-${theme}-${w}-${route.replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}.png`;
        await page.screenshot({ path: path.join(OUT, shot), fullPage: false }).catch(() => { shot = null; });
        if (shot) shots++;
      }
      const counts = {
        overflowX: m.overflowX > 1 ? 1 : 0, small: m.nSmall || 0, clipped: m.inner || 0, tap: m.nTap || 0, contrast: m.nContrast || 0,
        console: uniqErrs.length ? 1 : 0, net5xx: uniqNet.some((x) => /^5/.test(x)) ? 1 : 0, net4xx: uniqNet.some((x) => /^4\d\d \/(api|trpc|cp)\//.test(x)) ? 1 : 0,
        invalid: defects.filter((d) => /^(redirección|formulario de login|pantalla sin contenido|página en blanco|medición fallida)/.test(d)).length,
      };
      const key = `${target.name}|${route}|${theme}|${w}`;
      const base = BASELINE?.[key];
      const regress = Object.entries(counts).filter(([k]) => BLOCK_A11Y || (k !== "tap" && k !== "contrast")).filter(([k, v]) => k !== "invalid" ? v > (base?.[k] ?? 0) : v > 0).map(([k, v]) => `${k}: ${v} (base ${base?.[k] ?? 0})`);
      results.push({ target: target.name, key, route, theme, w, state: scr, excepcion: rt.excepcion, verdict: defects.length ? "FAIL" : "OK", defects, warns, ...m, errs: uniqErrs, net: uniqNet, shot, counts, regress: BASELINE ? regress : null });
      console.log(`${defects.length ? "FAIL" : "ok  "} ${target.name} ${theme} ${w} ${route}${defects.length ? " — " + defects.join("; ") : ""}`);
    }
    await ctx.close();
  };
  const queue = [...combos];
  await Promise.all(Array.from({ length: Math.min(CONC, combos.length) }, async () => { while (queue.length) await runCombo(queue.shift()); }));
}

/** Ayudas para los recorridos funcionales. */
const tracked = [];
const helpers = {
  browser, stack, plan, out: OUT,
  /** Contexto con vídeo (se borra si el recorrido pasa) que bloquea todo tráfico externo. */
  async ctx(target, { width = 1440, height = 900, state } = {}) {
    const dir = path.join(OUT, "video", String(tracked.length));
    const BASE = new URL(target.origin).host;
    const c = await browser.newContext({ storageState: state, viewport: { width, height }, serviceWorkers: "block", recordVideo: { dir, size: { width: Math.min(width, 1280), height: Math.min(height, 720) } } });
    const isLocal = isLocalFor(new Set([BASE]));
    await c.route("**/*", (route) => { if (isLocal(route.request().url())) return route.continue(); blocked++; return route.abort("blockedbyclient"); });
    if (target.themeKey) await c.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch {} }, [target.themeKey, "light"]);
    tracked.push({ c, dir, pages: [] });
    return c;
  },
  async page(ctx) { const p = await ctx.newPage(); const t = tracked.find((x) => x.c === ctx); t?.pages.push(p); return p; },
  assert(cond, msg) { if (!cond) throw new Error(msg); },
};

async function runJourney(j) {
  const t0 = Date.now();
  tracked.length = 0;
  let error = null, shot = null;
  try { await j.run(helpers); } catch (e) { error = String(e?.message ?? e).slice(0, 400); }
  if (error) {
    const t = tracked.at(-1);
    const p = t?.pages.at(-1);
    if (p && !p.isClosed()) { shot = `screens/journey-${j.name.replace(/[^a-z0-9]+/gi, "_").slice(0, 50)}.png`; await p.screenshot({ path: path.join(OUT, shot) }).catch(() => { shot = null; }); }
  }
  for (const t of tracked) await t.c.close().catch(() => {});
  if (!error) for (const t of tracked) fs.rmSync(t.dir, { recursive: true, force: true }); // vídeo solo ante error
  journeyResults.push({ name: j.name, group: j.group, ok: !error, error, shot, ms: Date.now() - t0 });
  console.log(`${error ? "FAIL" : "ok  "} recorrido «${j.name}» (${Math.round((Date.now() - t0) / 1000)} s)${error ? " — " + error : ""}`);
}

try {
  for (const j of plan.journeys ?? []) if (inGroup(j.group)) await runJourney(j);
  for (const t of plan.targets ?? []) await sweep(t);
} catch (e) {
  results.push({ fatal: String(e) });
  console.error("FATAL", String(e));
} finally {
  await browser.close();
}

const rows = results.filter((r) => r.route);
const fatals = results.filter((r) => r.fatal);
fs.writeFileSync(path.join(OUT, "measurements.json"), JSON.stringify({ widths: WIDTHS, externalRequestsBlocked: blocked, journeys: journeyResults, results }, null, 1));
if (process.env.WRITE_BASELINE) {
  const counts = {};
  for (const r of rows) counts[r.key] = r.counts;
  fs.writeFileSync(path.resolve(process.env.WRITE_BASELINE), JSON.stringify({ note: "Defectos heredados medidos con el código base (se tolera lo ya existente; solo falla lo nuevo)", generated: new Date().toISOString().slice(0, 10), counts }, null, 1) + "\n");
}

// ---- Resumen markdown ----
const bad = rows.filter((r) => r.verdict === "FAIL");
const invalid = rows.filter((r) => r.counts?.invalid > 0);
const regressed = rows.filter((r) => r.regress?.length);
const failedJ = journeyResults.filter((j) => !j.ok);
const gate = (BASELINE ? regressed.length + invalid.length : bad.length) + failedJ.length + fatals.length;
const md = [];
md.push(`## ${plan.title ?? "Validación visual"} (datos sintéticos, sin tráfico externo)`, "");
md.push(`**Veredicto: ${gate ? `FALLA (${gate})` : "VERDE"}** · combinaciones medidas: ${rows.length} · con defectos: ${bad.length} · recorridos: ${journeyResults.length - failedJ.length}/${journeyResults.length} · peticiones externas bloqueadas: ${blocked}`);
for (const f of fatals) md.push("", "Error de ejecución: `" + String(f.fatal).replace(/`/g, "'") + "`");
if (journeyResults.length) {
  md.push("", "### Recorridos funcionales", "", "| Recorrido | Grupo | Resultado | s |", "|---|---|---|---|");
  for (const j of journeyResults) md.push(`| ${j.name} | ${j.group} | ${j.ok ? "OK" : "**FALLO**: " + String(j.error).replace(/[\r\n|]/g, " ").slice(0, 200)} | ${Math.round(j.ms / 1000)} |`);
}
for (const t of plan.targets ?? []) {
  const tw = t.widths ?? WIDTHS;
  const routes = t.routes.filter((r) => inGroup(r.group ?? t.name));
  if (!routes.length) continue;
  md.push("", `### Barrido responsive: ${t.name}`, "", "| Ruta | Tema | " + tw.join(" | ") + " |", "|---|---|" + tw.map(() => "---").join("|") + "|");
  for (const rt of routes) for (const theme of t.themes ?? ["light", "dark"]) {
    const cells = tw.map((w) => { const r = rows.find((x) => x.target === t.name && x.route === rt.path && x.theme === theme && x.w === w); return r ? (r.verdict === "OK" ? "OK" : r.regress?.length || r.counts.invalid ? `**REGRESIÓN** (${r.defects.length})` : `heredado (${r.defects.length})`) : "-"; });
    md.push(`| \`${rt.path}\` | ${theme === "light" ? "claro" : "oscuro"} | ${cells.join(" | ")} |`);
  }
}
// ---- Cobertura real por estado de pantalla (ruta x ancho x tema) ----
const ESTADOS = ["funcional", "vacio-legitimo", "no-contratada", "sin-datos", "login", "redireccion", "error-carga", "error-permisos", "no-medida"];
const byRoute = new Map();
for (const r of rows) { const k = r.target + "|" + r.route; (byRoute.get(k) ?? byRoute.set(k, []).get(k)).push(r); }
const cover = [...byRoute.entries()].map(([k, rs]) => {
  const st = new Set(rs.map((x) => x.state));
  const state = st.size === 1 ? [...st][0] : (st.has("funcional") || st.has("vacio-legitimo") ? "parcial" : [...st][0]);
  return { target: rs[0].target, route: rs[0].route, state, estados: [...st], regresion: rs.some((x) => x.regress?.length), combos: rs.length };
});
const cnt = (st) => cover.filter((c) => c.state === st).length;
const acreditadas = cnt("funcional") + cnt("vacio-legitimo");
fs.writeFileSync(path.join(OUT, "cobertura.json"), JSON.stringify({ rutas: cover.length, acreditadas, exigirDatos: REQUIRE_DATA, porEstado: Object.fromEntries([...ESTADOS, "parcial"].map((e) => [e, cnt(e)])), cover }, null, 1));
md.push("", "### Cobertura real por pantalla (que responda no la acredita)", "", `Rutas medidas: **${cover.length}** · acreditadas (funcional o vacío legítimo declarado): **${acreditadas}** · ${[...ESTADOS, "parcial"].filter((e) => cnt(e)).map((e) => e + ": " + cnt(e)).join(" · ")} · con regresión: ${cover.filter((c) => c.regresion).length}${REQUIRE_DATA ? " · modo EXIGIR DATOS" : ""}`);
// Estado por ruta (verificada / parcial / defectuosa / pendiente) a partir de los estados de cobertura
const estadoRuta = (c) => c.state === "funcional" || c.state === "vacio-legitimo" ? (c.regresion ? "defectuosa" : "verificada") : c.state === "parcial" ? "parcial" : ["error-carga", "error-permisos", "redireccion"].includes(c.state) ? "defectuosa" : c.state === "no-contratada" ? "fuera-de-alcance" : "pendiente";
const porEstadoRuta = {};
for (const c of cover) (porEstadoRuta[estadoRuta(c)] ??= []).push(c);
fs.writeFileSync(path.join(OUT, "estado-rutas.json"), JSON.stringify(cover.map((c) => ({ target: c.target, route: c.route, estado: estadoRuta(c), detalle: c.state, estados: c.estados })), null, 1));
md.push("", "### Estado por ruta", "", "verificada = funcional o vacío legítimo sin regresión · parcial = estados mixtos · defectuosa = error de carga/permisos, redirección o regresión · pendiente = sin datos, login o no medida", "", `verificadas: **${(porEstadoRuta.verificada ?? []).length}** · parciales: **${(porEstadoRuta.parcial ?? []).length}** · defectuosas: **${(porEstadoRuta.defectuosa ?? []).length}** · pendientes: **${(porEstadoRuta.pendiente ?? []).length}** · fuera de alcance justificado (no contratada en el plan): **${(porEstadoRuta["fuera-de-alcance"] ?? []).length}**`);
for (const e of ["defectuosa", "parcial", "pendiente", "fuera-de-alcance"]) for (const c of (porEstadoRuta[e] ?? []).slice(0, 80)) md.push(`- ${e} \`${c.target}\` \`${c.route}\` (${c.state}${c.state === "parcial" ? ": " + c.estados.join(", ") : ""})`);
const exc = [...new Map(rows.filter((r) => r.excepcion).map((r) => [r.route, r.excepcion])).entries()];
if (exc.length) md.push("", "### Excepciones documentadas (vacío legítimo por servicio externo)", "", ...exc.map(([r, e]) => `- \`${r}\`: ${e}`));
for (const c of cover.filter((c) => !["funcional", "vacio-legitimo"].includes(c.state)).slice(0, 25)) md.push(`- NO ACREDITADA \`${c.target}\` \`${c.route}\`: ${c.state}${c.state === "parcial" ? " (" + c.estados.join(", ") + ")" : ""}`);
md.push("", "### Control de aceptación", BASELINE ? `Línea base cargada (${Object.keys(BASELINE).length} combinaciones). Regresiones: **${regressed.length}** · validaciones no válidas: **${invalid.length}** · defectos heredados tolerados: ${bad.length - regressed.length - invalid.length > 0 ? bad.length - regressed.length : 0} · recorridos fallidos: **${failedJ.length}**` : `Sin línea base: cualquier defecto cuenta. Recorridos fallidos: **${failedJ.length}**`);
for (const r of regressed.slice(0, 40)) {
  md.push(`- REGRESIÓN \`${r.target}\` \`${r.route}\` ${r.theme} ${r.w}px: ${r.regress.join(", ")} — ${r.defects.join("; ")}`);
  for (const s of (r.small ?? []).slice(0, 2)) md.push(`  - texto pequeño: ${s}`);
  for (const s of (r.errs ?? []).slice(0, 2)) md.push(`  - error: ${s.replace(/[\r\n|]/g, " ")}`);
  for (const s of (r.innerSample ?? []).slice(0, 2)) md.push(`  - recortado ${s.el}: "${s.text}"`);
}
if (regressed.length > 40) md.push(`- ... y ${regressed.length - 40} más en measurements.json`);
const a11y = rows.filter((r) => r.counts?.tap || r.counts?.contrast);
if (a11y.length) {
  md.push("", `### Accesibilidad (${BLOCK_A11Y ? "bloqueante" : "informativo"}): objetivos táctiles <32 px en móvil y contraste <4.5`, "", `Combinaciones afectadas: ${a11y.length} · táctiles: ${a11y.reduce((n, r) => n + r.counts.tap, 0)} · contraste: ${a11y.reduce((n, r) => n + r.counts.contrast, 0)}`);
  for (const r of a11y.slice(0, 12)) md.push(`- ${r.target} \`${r.route}\` ${r.theme} ${r.w}px: ${[(r.tap ?? []).slice(0, 2).map((x) => "táctil " + x).join("; "), (r.low ?? []).slice(0, 2).map((x) => "contraste " + x).join("; ")].filter(Boolean).join(" | ").replace(/[\r\n|]/g, " ")}`);
}
const warned = rows.filter((r) => r.warns?.length);
if (warned.length) { md.push("", "### Avisos (no cuentan como defecto)"); for (const r of warned.slice(0, 10)) md.push(`- ${r.target} \`${r.route}\` ${r.theme} ${r.w}px: ${r.warns.join("; ")}`); }
fs.writeFileSync(path.join(OUT, "summary.md"), md.join("\n") + "\n");
console.log(`\nResumen: ${bad.length} combinaciones con defectos de ${rows.length}; regresiones ${regressed.length}; no válidas ${invalid.length}; recorridos fallidos ${failedJ.length}.`);
process.exit(STRICT && gate ? 1 : 0);
