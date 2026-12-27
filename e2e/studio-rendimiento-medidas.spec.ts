/**
 * Elephant Studio · mediciones de RENDIMIENTO de LABORATORIO (no son datos de usuarios reales ni de producción).
 * Empresa de laboratorio con administrador efímero, runner de Actions, Chromium. Sin servidor de producción: sin la
 * compresión ni la caché/CDN reales. Crea páginas «qa-e2e-perf-…» (una típica de 12 bloques y una GRANDE de 60, el
 * límite) y las borra al final.
 *
 * Perfiles: «normal» (sin limitar) y «limitado» (CDP: CPU ×4, red 1,6 Mbps / 150 ms). Cada perfil mide, con y sin caché
 * (frío = caché del navegador vaciada; caliente = segunda visita del mismo contexto), el editor y la página pública, y
 * repite 3 veces con un contexto nuevo cada vez. Informa mediana y rango por cifra.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-rendimiento-medidas.spec.ts [-g NORMAL|LIMITADO]
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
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

const REPS = 3;
const KNOWN_404 = /\/_corp\/context|\/api\/ghl\/inbox\/stream/;

const OBSERVER = `(() => {
  const m = (window.__m = { lcp: 0, lcpEl: "", cls: 0, ls: [], ev: [], tbt: 0, lt: 0, fcp: 0 });
  try { performance.setResourceTimingBufferSize(3000); } catch (e) {}
  const desc = (n) => {
    if (!n) return "?";
    if (n.nodeType !== 1) return "#text";
    const cn = typeof n.className === "string" && n.className ? "." + n.className.trim().split(/\\s+/).slice(0, 3).join(".") : "";
    const b = n.closest && n.closest("[data-studio-block]");
    return n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + cn + (b ? " [bloque " + b.getAttribute("data-studio-block") + "]" : "");
  };
  const rect = (r) => r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null;
  const ob = (type, cb, opts) => { try { const o = new PerformanceObserver((l) => { for (const e of l.getEntries()) cb(e); }); o.observe(Object.assign({ type: type, buffered: true }, opts || {})); return o; } catch (e) { return null; } };
  ob("largest-contentful-paint", (e) => { m.lcp = e.startTime; m.lcpEl = desc(e.element) + (e.url ? " url=" + String(e.url).slice(-50) : ""); });
  ob("layout-shift", (e) => {
    if (e.hadRecentInput) return;
    m.cls += e.value;
    m.ls.push({ t: Math.round(e.startTime), v: Math.round(e.value * 10000) / 10000, src: (e.sources || []).slice(0, 4).map((s) => ({ n: desc(s.node), p: rect(s.previousRect), c: rect(s.currentRect) })) });
  });
  ob("paint", (e) => { if (e.name === "first-contentful-paint") m.fcp = e.startTime; });
  ob("longtask", (e) => { m.lt++; m.tbt += Math.max(0, e.duration - 50); });
  window.__handleEv = (e) => { if (e.interactionId > 0) m.ev.push({ n: e.name, d: e.duration, id: e.interactionId, i: e.processingStart - e.startTime, p: e.processingEnd - e.processingStart, tg: desc(e.target) }); };
  window.__evObs = ob("event", window.__handleEv, { durationThreshold: 16 });
})();`;

type Num = number | null;
type Sample = Record<string, Num>;
const r1 = (n: number) => (Math.abs(n) < 10 ? Math.round(n * 10000) / 10000 : Math.round(n * 10) / 10);
const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function stat(vals: Array<Num | undefined>) {
  const v = vals.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? { mediana: r1(med(v)), min: r1(Math.min(...v)), max: r1(Math.max(...v)), n: v.length } : null;
}

interface Probe { consoleErrors: string[]; pageErrors: string[]; badResponses: string[]; failed: string[] }
function watch(page: Page, p: Probe) {
  page.on("console", (m) => { if (m.type() === "error" && !KNOWN_404.test(m.location().url)) p.consoleErrors.push(`${m.text().slice(0, 160)} @ ${m.location().url.replace(/\?.*/, "").slice(0, 100)}`); });
  page.on("pageerror", (e) => p.pageErrors.push(String(e.message).slice(0, 200)));
  page.on("response", (r) => { if (r.status() >= 400 && !KNOWN_404.test(r.url())) p.badResponses.push(`${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, "").slice(0, 140)}`); });
  page.on("requestfailed", (r) => { if (!KNOWN_404.test(r.url())) p.failed.push(`${r.method()} ${r.url().replace(/\?.*/, "").slice(0, 120)} ${r.failure()?.errorText ?? ""}`); });
}

async function throttle(page: Page, limited: boolean) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: limited ? 4 : 1 });
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: limited ? 150 : 0,
    downloadThroughput: limited ? (1.6 * 1024 * 1024) / 8 : -1, uploadThroughput: limited ? (750 * 1024) / 8 : -1,
  });
  return cdp;
}

/** Métricas de una vista (documento principal o lienzo). */
const readFrame = (f: Frame) => f.evaluate(() => {
  const w = window as any;
  const m = w.__m ?? { lcp: 0, lcpEl: "", cls: 0, ls: [], ev: [], tbt: 0, lt: 0, fcp: 0 };
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const rs = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const own = rs.filter((x) => x.name.startsWith(location.origin));
  const sum = (a: PerformanceResourceTiming[], k: "transferSize" | "decodedBodySize") => a.reduce((t, x) => t + (x[k] || 0), 0);
  return {
    ttfb: nav?.responseStart ?? 0, dcl: nav?.domContentLoadedEventEnd ?? 0, load: nav?.loadEventEnd ?? 0,
    fcp: m.fcp, lcp: m.lcp, lcpEl: m.lcpEl, cls: m.cls, ls: m.ls.slice(0, 12), tbt: m.tbt, lt: m.lt,
    bytes: sum(own, "transferSize") + (nav?.transferSize ?? 0), decoded: sum(own, "decodedBodySize") + (nav?.decodedBodySize ?? 0),
    jsBytes: sum(own.filter((x) => /\.js(\?|$)/.test(x.name)), "transferSize"),
    req: own.length + 1, cached: own.filter((x) => x.transferSize === 0).length, cross: rs.length - own.length,
    res: own.map((x) => x.name.replace(location.origin, "")),
    top: [...own].sort((a, b) => b.transferSize - a.transferSize).slice(0, 4).map((x) => ({ n: x.name.replace(location.origin, "").slice(0, 70), b: x.transferSize, d: x.decodedBodySize })),
  };
}).catch(() => null);
type FrameData = NonNullable<Awaited<ReturnType<typeof readFrame>>>;

async function resetEv(page: Page) {
  for (const f of page.frames()) await f.evaluate(() => { const w = window as any; try { w.__evObs?.takeRecords().forEach(() => undefined); } catch { /* sin observador */ } if (w.__m) w.__m.ev = []; }).catch(() => undefined);
}
async function readEv(page: Page): Promise<{ inp: Num; n: number; input: Num; proc: Num; who: string }> {
  const all: Array<{ id: number; d: number; i: number; p: number; tg: string }> = [];
  for (const f of page.frames()) {
    const ev = await f.evaluate(() => { const w = window as any; try { w.__evObs?.takeRecords().forEach(w.__handleEv); } catch { /* sin observador */ } return w.__m ? w.__m.ev.slice() : []; }).catch(() => []);
    for (const e of ev as any[]) all.push({ id: e.id, d: e.d, i: e.i, p: e.p, tg: e.tg });
  }
  if (!all.length) return { inp: null, n: 0, input: null, proc: null, who: "" };
  const w = all.reduce((a, b) => (b.d > a.d ? b : a));
  return { inp: w.d, n: new Set(all.map((x) => x.id)).size, input: r1(w.i), proc: r1(w.p), who: w.tg };
}

const blocksFor = (tag: string, total: number) => {
  const t = (id: string, html: string) => ({ ...createBlock("text"), id, data: { title: "", html: `<p>${html}</p>`, align: "left" } });
  const head = [
    t("e1", `${tag} uno`), t("e2", `${tag} dos`),
    { ...createBlock("heading"), id: "e3", data: { ...createBlock("heading").data, title: `${tag} titular` } },
  ];
  const cycle = ["cta", "features", "faq", "stats", "pricing", "button", "tabs", "accordion", "timeline", "testimonials", "cards", "columns"] as const;
  const out: unknown[] = [...head];
  for (let i = 0; out.length < total; i++) out.push(createBlock(cycle[i % cycle.length]));
  return out;
};

const INSPECTOR = "aside[aria-label='Inspector']";
const timeoutFor = (limited: boolean) => (limited ? 180_000 : 60_000);

async function measureEditor(ctx: BrowserContext, slug: string, n: number, limited: boolean, cold: boolean, probe: Probe): Promise<{ s: Sample; extra: any }> {
  const page = await ctx.newPage();
  watch(page, probe);
  const cdp = await throttle(page, limited);
  if (cold) await cdp.send("Network.clearBrowserCache");
  const T = timeoutFor(limited);
  const s: Sample = {};
  const t0 = performance.now();
  await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
  s.t_dcl = performance.now() - t0;
  await expect(page.getByRole("tab", { name: "Estructura" })).toBeVisible({ timeout: T });
  s.t_panel = performance.now() - t0;
  await dismissGuide(page);
  let fr: Frame;
  try { fr = await canvasReady(page, n, T); s.lienzo_completo = 1; } catch { fr = await canvasReady(page, 1, 30_000); s.lienzo_completo = 0; }
  s.t_lienzo = performance.now() - t0;
  await page.getByRole("tab", { name: "Estructura" }).click({ timeout: T });
  await expect(page.locator("ol[aria-label='Bloques de la página'] > li").nth(Math.min(n, 3) - 1)).toBeVisible({ timeout: T });
  s.t_editor_listo = performance.now() - t0;
  await dismissGuide(page);

  // Peso del arranque (hasta «listo»), antes de las interacciones
  const wBoot = await readFrame(page.mainFrame());
  const wCanvas = await readFrame(fr);
  const tSettle = performance.now();
  await page.waitForTimeout(3000); // deja asentar LCP y CLS de la carga
  const settleMs = performance.now() - tSettle;
  const main = (await readFrame(page.mainFrame())) as FrameData;
  const canvas = ((await readFrame(fr)) ?? wCanvas) as FrameData;

  // 1. Primer clic en un bloque → campo de texto editable (tiempo hasta poder editar)
  const edit = fr.locator('[data-studio-block="e1"] .studio-editable[data-placeholder="Escribe aquí el texto"]').first();
  await resetEv(page);
  let t = performance.now();
  await fr.locator('[data-studio-block="e1"]').first().click({ position: { x: 20, y: 10 }, timeout: T });
  await expect(page.locator(INSPECTOR)).toBeVisible({ timeout: T });
  await expect(edit).toBeVisible({ timeout: T });
  s.t_poder_editar_desde_clic = performance.now() - t;
  s.t_poder_editar = performance.now() - t0 - settleMs; // desde la navegación (descontando la espera de asentado)
  await page.waitForTimeout(600);
  let ev = await readEv(page);
  s.inp_clic_bloque = ev.inp; s.n_clic_bloque = ev.n;

  // 2. Escribir en un texto (6 pulsaciones) y tiempo de guardado
  await resetEv(page);
  await edit.click({ timeout: T });
  const saved = page.waitForResponse((r) => r.url().includes("cms.savePageDraft") && r.request().method() === "POST", { timeout: T });
  for (const ch of "Medida") {
    await page.keyboard.type(ch, { delay: 0 });
    await page.waitForTimeout(60);
  }
  const tLast = performance.now();
  await saved;
  s.t_guardado_desde_ultima_tecla = performance.now() - tLast;
  await page.waitForTimeout(400);
  ev = await readEv(page);
  s.inp_escribir = ev.inp; s.n_escribir = ev.n;

  // 3. Abrir el inspector
  const hide = page.getByRole("button", { name: "Ocultar inspector" });
  if (await hide.isVisible().catch(() => false)) { await hide.click(); await expect(page.locator(INSPECTOR)).toBeHidden({ timeout: T }); }
  await resetEv(page);
  await page.getByRole("button", { name: "Mostrar inspector" }).click({ timeout: T });
  await expect(page.locator(INSPECTOR)).toBeVisible({ timeout: T });
  await page.waitForTimeout(600);
  ev = await readEv(page);
  s.inp_abrir_inspector = ev.inp; s.n_abrir_inspector = ev.n;

  // 4. Cambiar de bloque
  await resetEv(page);
  await fr.locator('[data-studio-block="e2"]').first().click({ position: { x: 20, y: 10 }, timeout: T });
  await page.waitForTimeout(800);
  ev = await readEv(page);
  s.inp_cambiar_bloque = ev.inp; s.n_cambiar_bloque = ev.n;

  // 5. Abrir el historial
  await resetEv(page);
  await page.getByRole("button", { name: "Historial de versiones" }).click({ timeout: T });
  await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: T });
  await page.waitForTimeout(600);
  ev = await readEv(page);
  s.inp_abrir_historial = ev.inp; s.n_abrir_historial = ev.n;
  await page.keyboard.press("Escape");

  const fin = (await readFrame(page.mainFrame())) as FrameData;
  const finC = ((await readFrame(fr)) ?? canvas) as FrameData;
  Object.assign(s, {
    ttfb: main.ttfb, fcp: main.fcp, lcp: main.lcp, cls: main.cls, tbt: main.tbt, long_tasks: main.lt,
    lcp_lienzo: canvas.lcp, cls_lienzo: canvas.cls, tbt_lienzo: canvas.tbt, fcp_lienzo: canvas.fcp,
    cls_lienzo_final: finC.cls, cls_final: fin.cls,
    peso_arranque_bytes: (wBoot?.bytes ?? 0) + (wCanvas?.bytes ?? 0), peticiones_arranque: (wBoot?.req ?? 0) + (wCanvas?.req ?? 0),
    peso_total_bytes: main.bytes + canvas.bytes, descomprimido_bytes: main.decoded + canvas.decoded, js_bytes: main.jsBytes + canvas.jsBytes,
    peticiones_total: main.req + canvas.req, peticiones_cache_0b: main.cached + canvas.cached, peticiones_otro_origen: main.cross + canvas.cross,
  });
  const extra = { res: main.res, lcpEl: main.lcpEl, lcpElLienzo: canvas.lcpEl, lsLienzo: canvas.ls, lsMain: main.ls, top: main.top, topLienzo: canvas.top, ultimoEvento: ev.who };
  await page.close();
  return { s, extra };
}

async function measurePublic(ctx: BrowserContext, slug: string, tag: string, limited: boolean, cold: boolean, probe: Probe): Promise<{ s: Sample; extra: any }> {
  const page = await ctx.newPage();
  watch(page, probe);
  const cdp = await throttle(page, limited);
  if (cold) await cdp.send("Network.clearBrowserCache");
  const T = timeoutFor(limited);
  const s: Sample = {};
  const t0 = performance.now();
  const resp = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
  expect(resp?.status()).toBe(200);
  await expect(page.locator("body")).toContainText(`${tag} uno`, { timeout: T });
  s.t_texto_visible = performance.now() - t0;
  await page.waitForTimeout(3000);
  const m = (await readFrame(page.mainFrame())) as FrameData;
  await resetEv(page);
  const acc = page.locator("button[aria-expanded]").first();
  if (await acc.isVisible().catch(() => false)) { await acc.click({ timeout: T }).catch(() => undefined); await page.waitForTimeout(600); }
  const ev = await readEv(page);
  Object.assign(s, {
    ttfb: m.ttfb, fcp: m.fcp, lcp: m.lcp, cls: m.cls, tbt: m.tbt, long_tasks: m.lt, load: m.load,
    inp_clic_acordeon: ev.inp, peso_bytes: m.bytes, descomprimido_bytes: m.decoded, js_bytes: m.jsBytes, peticiones: m.req, peticiones_cache_0b: m.cached, peticiones_otro_origen: m.cross,
  });
  const extra = { lcpEl: m.lcpEl, ls: m.ls, top: m.top };
  await page.close();
  return { s, extra };
}

/** Descarga los recursos propios del arranque y calcula qué pesarían comprimidos (gzip/brotli) y qué cabeceras de caché/compresión sirve el laboratorio. */
async function compressionProbe(ctx: BrowserContext, names: string[]) {
  const uniq = [...new Set(names)].filter((n) => !n.startsWith("/api/"));
  let raw = 0, gz = 0, br = 0, noCache = 0, enc = 0;
  const big: any[] = [];
  for (const n of uniq) {
    const r = await ctx.request.get(n).catch(() => null);
    if (!r || !r.ok()) continue;
    const body = await r.body();
    const g = gzipSync(body).length, b = brotliCompressSync(body).length;
    raw += body.length; gz += g; br += b;
    const h = r.headers();
    if (!h["cache-control"]) noCache++;
    if (h["content-encoding"]) enc++;
    big.push({ n: n.slice(0, 60), raw: body.length, gzip: g, brotli: b, cc: h["cache-control"] ?? "(sin cabecera)", ce: h["content-encoding"] ?? "(sin compresion)", ct: h["content-type"] });
  }
  big.sort((a, b) => b.raw - a.raw);
  return { recursos: uniq.length, rawBytes: raw, gzipBytes: gz, brotliBytes: br, sinCacheControl: noCache, conContentEncoding: enc, mayores: big.slice(0, 6) };
}

function summarize(samples: Sample[]) {
  const keys = new Set<string>();
  samples.forEach((x) => Object.keys(x).forEach((k) => keys.add(k)));
  const out: Record<string, ReturnType<typeof stat>> = {};
  for (const k of keys) out[k] = stat(samples.map((x) => x[k]));
  return out;
}

async function suite(browser: Browser, page: Page, limited: boolean, only?: string) {
  const perfil = (limited ? "LIMITADO" : "NORMAL") + (only ? "-" + only : "");
  const tag = "QA perf " + Math.random().toString(36).slice(2, 6);
  const slugs: string[] = [];
  const probe: Probe = { consoleErrors: [], pageErrors: [], badResponses: [], failed: [] };
  const results: Record<string, { muestras: Sample[]; resumen: any; extra: any[] }> = {};
  const compresion: any = {};
  try {
    await login(page);
    const typical = await createPage(page, `${tag} T`, blocksFor(`${tag} T`, 12), "qa-e2e-perf-");
    const large = await createPage(page, `${tag} G`, blocksFor(`${tag} G`, 60), "qa-e2e-perf-");
    slugs.push(typical.slug, large.slug);
    expect(typical.save.status, typical.save.error).toBe(200);
    expect(large.save.status, large.save.error).toBe(200);
    for (const s of [typical.slug, large.slug]) { const p = await trpc(page, "cms.publishPage", { slug: s }); expect(p.status, p.error ?? p.raw).toBe(200); }
    const storageState = await page.context().storageState();
    const docs = [{ nombre: "tipico12", slug: typical.slug, n: 12, tag: `${tag} T` }, { nombre: "grande60", slug: large.slug, n: 60, tag: `${tag} G` }];

    for (const d of docs.filter((x) => !only || x.nombre === only)) {
      for (const kind of ["editor", "publica"] as const) {
        const cold: Sample[] = [], warm: Sample[] = [], ec: any[] = [], ew: any[] = [];
        for (let i = 0; i < REPS; i++) {
          const ctx = await browser.newContext({ baseURL: BASE, ...(kind === "editor" ? { storageState } : {}), viewport: { width: 1440, height: 900 } });
          await ctx.addInitScript(OBSERVER);
          try {
            // Calienta la sesión (cookies, tokens) sin medir, con la caché vaciada después para el «frío»
            if (kind === "editor") {
              const c = await measureEditor(ctx, d.slug, d.n, limited, true, probe); cold.push(c.s); ec.push(c.extra);
              if (i === 0 && !compresion.hecho) { compresion.hecho = true; Object.assign(compresion, await compressionProbe(ctx, c.extra.res ?? [])); }
              if (!limited || i === 0) { const w = await measureEditor(ctx, d.slug, d.n, limited, false, probe); warm.push(w.s); ew.push(w.extra); }
            } else {
              const c = await measurePublic(ctx, d.slug, d.tag, limited, true, probe); cold.push(c.s); ec.push(c.extra);
              if (!limited || i === 0) { const w = await measurePublic(ctx, d.slug, d.tag, limited, false, probe); warm.push(w.s); ew.push(w.extra); }
            }
          } finally { await ctx.close(); }
        }
        results[`${perfil}|${kind}|${d.nombre}|sin_cache`] = { muestras: cold, resumen: summarize(cold), extra: ec.slice(0, 1) };
        results[`${perfil}|${kind}|${d.nombre}|con_cache`] = { muestras: warm, resumen: summarize(warm), extra: ew.slice(0, 1) };
        for (const [k, v] of Object.entries({ sin_cache: cold, con_cache: warm })) {
          console.log(`[rendimiento] ${perfil} ${kind} ${d.nombre} ${k} (LABORATORIO) ` + JSON.stringify(summarize(v)));
        }
      }
    }
  } finally {
    for (const s of slugs) await dispose(page, s);
    const dedupe = (a: string[]) => [...new Set(a)].slice(0, 25);
    const errs = { consola: dedupe(probe.consoleErrors), pagina: dedupe(probe.pageErrors), red: dedupe(probe.badResponses), fallidas: dedupe(probe.failed) };
    console.log(`[rendimiento] ${perfil} ERRORES ` + JSON.stringify(errs));
    results["COMPRESION_Y_CACHE_DEL_SERVIDOR_DE_LABORATORIO"] = { muestras: [], resumen: null, extra: [compresion] };
    const all = { perfil, entorno: "LABORATORIO (runner de Actions, sin compresion ni CDN de produccion; NO son datos de campo)", repeticiones: REPS, resultados: results, errores: errs };
    const file = outPath(`rendimiento-${perfil.toLowerCase()}.json`);
    writeFileSync(file, JSON.stringify(all, null, 1));
    // Una línea por bloque de resultados para leerlas desde el registro del job
    for (const [k, v] of Object.entries(results)) console.log(`[rendimiento-extra] ${k} ` + JSON.stringify(v.extra));
    await test.info().attach(`rendimiento-${perfil.toLowerCase()}.json`, { path: file, contentType: "application/json" });
  }
  expect(probe.pageErrors, "excepciones no capturadas").toEqual([]);
}

test("RENDIMIENTO NORMAL: editor y página pública, con y sin caché, 3 repeticiones", async ({ browser, page }) => {
  test.setTimeout(900_000);
  await suite(browser, page, false);
});

test("RENDIMIENTO LIMITADO TIPICO (CPU x4, 1,6 Mbps, 150 ms): documento de 12 bloques, con y sin caché, 3 repeticiones", async ({ browser, page }) => {
  test.setTimeout(1_200_000);
  await suite(browser, page, true, "tipico12");
});

test("RENDIMIENTO LIMITADO GRANDE (CPU x4, 1,6 Mbps, 150 ms): documento de 60 bloques, con y sin caché, 3 repeticiones", async ({ browser, page }) => {
  test.setTimeout(1_200_000);
  await suite(browser, page, true, "grande60");
});
