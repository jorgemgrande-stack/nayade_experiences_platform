/**
 * INSTRUMENTACIÓN (solo lectura) del «/admin en blanco». Mide y REPORTA; no falla por umbrales.
 * Solo falla si hay pageerror inesperado o si, tras la ventana de medida, el body no tiene NINGÚN texto.
 * Casos: C-1 cascada de arranque (frío/caliente), C-3/C-8 presión (CPU x4/x6 + 3G rápido), C-4 estabilidad 60 s,
 * C-7 multipestaña (4 páginas), C-2 index antiguo (page.route). No modifica datos del servidor.
 *
 *   BASE_URL=… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/admin-blanco-instrumentacion.spec.ts
 * (CI: workflow «Validación visual (bajo demanda)» con -f spec=e2e/admin-blanco-instrumentacion.spec.ts)
 * «BLANCO» = body con <= 20 caracteres de texto y 0 enlaces: se registra explícitamente y se adjunta captura.
 */
import { test, expect, type Page, type BrowserContext, type CDPSession } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off" });
test.setTimeout(300_000);

const note = (type: string, description: string) => test.info().annotations.push({ type, description });
test.afterEach(async ({}, info) => {
  for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 30)} | ${a.type}: ${a.description}`);
});
async function attachJson(name: string, data: unknown) {
  await test.info().attach(name, { body: JSON.stringify(data, null, 2), contentType: "application/json" });
  console.log(`[JSON] ${name} ${JSON.stringify(data).slice(0, 3500)}`);
}

async function login(ctx: BrowserContext) {
  const r = await ctx.request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  expect(r.ok(), `login HTTP ${r.status()}`).toBeTruthy();
}

/** Sonda inyectada antes de cualquier script de la página. */
const PROBE = () => {
  const w = window as any;
  const p = (w.__probe = { longtasks: [] as number[], mutations: 0, es: { opened: 0, closed: 0 }, listeners: 0, rafs: 0 });
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => p.longtasks.push(Math.round(e.duration)))).observe({ type: "longtask", buffered: true } as any);
  } catch {}
  const startMo = () => {
    try { new MutationObserver((m) => { p.mutations += m.length; }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true }); } catch {}
  };
  startMo();
  const ES = w.EventSource;
  if (ES) {
    w.EventSource = function (...a: any[]) {
      const es = new ES(...a); p.es.opened++;
      const c = es.close.bind(es); es.close = () => { p.es.closed++; return c(); };
      return es;
    };
    w.EventSource.prototype = ES.prototype;
  }
  const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (...a: any[]) { p.listeners++; return (add as any).apply(this, a); };
  EventTarget.prototype.removeEventListener = function (...a: any[]) { p.listeners--; return (rem as any).apply(this, a); };
};

type Net = { total: number; byType: Record<string, number>; bytes: number; errors: string[]; pending: number; trpc: { proc: string; ms: number; status: number }[]; t0: number; reqs: number[] };
function watch(page: Page) {
  const n: Net = { total: 0, byType: {}, bytes: 0, errors: [], pending: 0, trpc: [], t0: Date.now(), reqs: [] };
  const pageErrors: string[] = [], consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 160)); });
  page.on("request", (r) => { n.total++; n.pending++; n.reqs.push(Date.now() - n.t0); n.byType[r.resourceType()] = (n.byType[r.resourceType()] ?? 0) + 1; });
  page.on("requestfailed", (r) => { n.pending--; n.errors.push(`${r.url().slice(-80)} ${r.failure()?.errorText}`); });
  page.on("requestfinished", async (r) => {
    n.pending--;
    try {
      const s = await r.sizes(); n.bytes += s.responseBodySize + s.responseHeadersSize;
      const u = new URL(r.url());
      if (u.pathname.startsWith("/api/trpc/")) {
        const t = r.timing(); const resp = await r.response();
        const proc = decodeURIComponent(u.pathname.split("/api/trpc/")[1]);
        n.trpc.push({ proc: proc.slice(0, 70), ms: Math.round(t.responseEnd >= 0 ? t.responseEnd : -1), status: resp?.status() ?? 0 });
      }
    } catch {}
  });
  page.on("response", (r) => { if (r.status() >= 400) n.errors.push(`${r.status()} ${r.url().slice(-80)}`); });
  return { n, pageErrors, consoleErrors };
}

async function snap(page: Page, tag: string, shot = false) {
  const ev = page.evaluate(() => ({
    len: (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length,
    links: document.querySelectorAll("a").length,
    navLinks: document.querySelectorAll("nav a, aside a").length,
    vis: document.visibilityState,
    h1: document.querySelector("h1")?.textContent?.slice(0, 40) ?? null,
    sample: (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 100),
    mem: (performance as any).memory ? Math.round((performance as any).memory.usedJSHeapSize / 1048576) : null,
    probe: (window as any).__probe ? { lt: (window as any).__probe.longtasks.length, mut: (window as any).__probe.mutations, es: (window as any).__probe.es, listeners: (window as any).__probe.listeners } : null,
  }));
  const t0 = Date.now();
  const r = await Promise.race([ev, new Promise<null>((res) => setTimeout(() => res(null), 5000))]).catch(() => null);
  const evalMs = Date.now() - t0;
  if (!r) { note(`${tag}: evaluate SIN RESPUESTA en 5 s`, "renderer ocupado o congelado"); return { len: -1, links: -1, blank: false, hung: true }; }
  const blank = r.len <= 20 && r.links === 0;
  note(`${tag}${blank ? " BLANCO" : ""}`, `texto=${r.len} enlaces=${r.links} nav=${r.navLinks} vis=${r.vis} h1=${r.h1} evalMs=${evalMs} memMB=${r.mem} probe=${JSON.stringify(r.probe)} «${r.sample}»`);
  if (blank || shot) await test.info().attach(`captura-${tag.replace(/\W+/g, "_")}`, { body: await page.screenshot().catch(() => Buffer.from("")), contentType: "image/png" });
  return { ...r, blank, hung: false };
}

/** Espera a primer enlace nav y a contenido >50 caracteres; devuelve ms (o null). */
async function firstTimes(page: Page, t0: number, maxMs: number) {
  const nav = page.locator("nav a, aside a").first().waitFor({ state: "visible", timeout: maxMs }).then(() => Date.now() - t0).catch(() => null);
  const txt = page.waitForFunction(() => (document.body?.innerText ?? "").trim().length > 50, undefined, { timeout: maxMs, polling: 100 }).then(() => Date.now() - t0).catch(() => null);
  return { navMs: await nav, textMs: await txt };
}
async function timeline(page: Page, tag: string) {
  const out: any[] = [];
  let last = 0;
  for (const s of [5, 15, 30]) {
    await page.waitForTimeout((s - last) * 1000); last = s;
    out.push({ s, ...(await snap(page, `${tag} a los ${s}s`, s === 30)) });
  }
  return out;
}
async function finalChecks(page: Page, errs: { pageErrors: string[]; consoleErrors: string[] }, tag: string) {
  const f = await snap(page, `${tag} final`, true);
  note(`${tag} errores`, `pageerror=${errs.pageErrors.join(" | ") || "ninguno"} · console.error=${errs.consoleErrors.slice(0, 5).join(" | ") || "ninguno"}`);
  expect(errs.pageErrors, errs.pageErrors.join("|")).toEqual([]);
  expect(f.len > 0 || f.hung, `${tag}: body sin ningún texto tras la ventana de medida`).toBeTruthy();
}
async function cdp(page: Page): Promise<CDPSession> { return page.context().newCDPSession(page); }

const entriesSummary = (page: Page) => page.evaluate(() => {
  const rs = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const protos: Record<string, number> = {};
  rs.forEach((r) => { protos[r.nextHopProtocol || "?"] = (protos[r.nextHopProtocol || "?"] ?? 0) + 1; });
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return { resources: rs.length, transferKB: Math.round(rs.reduce((a, r) => a + r.transferSize, 0) / 1024), decodedKB: Math.round(rs.reduce((a, r) => a + r.decodedBodySize, 0) / 1024), protos, dcl: nav ? Math.round(nav.domContentLoadedEventEnd) : null, load: nav ? Math.round(nav.loadEventEnd) : null };
}).catch(() => null);

test.describe("Instrumentación /admin en blanco (laboratorio, solo lectura)", () => {
  test("C-1 cascada de arranque: caché fría vs caliente", async ({ page }) => {
    await login(page.context());
    await page.addInitScript(PROBE);
    const e = watch(page);
    const result: any = {};
    for (const mode of ["fria", "caliente"]) {
      e.n.total = 0; e.n.bytes = 0; e.n.byType = {}; e.n.trpc = []; e.n.reqs = []; e.n.errors = []; e.n.t0 = Date.now();
      const t0 = Date.now();
      if (mode === "fria") await page.goto("/admin", { waitUntil: "commit" });
      else await page.reload({ waitUntil: "commit" });
      const ft = await firstTimes(page, t0, 30_000);
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const idleMs = Date.now() - t0;
      const lt = await page.evaluate(() => (window as any).__probe?.longtasks ?? []).catch(() => []);
      const pick = (p: string) => e.n.trpc.filter((t) => t.proc.split(",").some((x) => x.startsWith(p)));
      result[mode] = {
        peticiones: e.n.total, porTipo: e.n.byType, bytesTransferidos: e.n.bytes, msHastaPrimerEnlaceNav: ft.navMs, msHastaTexto50: ft.textMs, msHastaNetworkIdle: idleMs,
        authMe: pick("auth.me"), subscriptionOverview: pick("subscription.overview"), trpcTotal: e.n.trpc.length,
        trpcLentas: [...e.n.trpc].sort((a, b) => b.ms - a.ms).slice(0, 5),
        longtasks: { n: lt.length, mas200: lt.filter((x: number) => x > 200).length, mas1000: lt.filter((x: number) => x > 1000).length, max: Math.max(0, ...lt) },
        maxPeticionesPorSegundo: Math.max(0, ...Object.values(e.n.reqs.reduce((a: Record<number, number>, t) => { const s = Math.floor(t / 1000); a[s] = (a[s] ?? 0) + 1; return a; }, {}))),
        erroresRed: e.n.errors.slice(0, 8), resources: await entriesSummary(page),
      };
      note(`C-1 ${mode}`, JSON.stringify({ req: result[mode].peticiones, KB: Math.round(result[mode].bytesTransferidos / 1024), navMs: ft.navMs, textMs: ft.textMs, idleMs, lt: result[mode].longtasks, protos: result[mode].resources?.protos }));
      await snap(page, `C-1 ${mode}`, true);
    }
    await attachJson("C-1-cascada", result);
    await timeline(page, "C-1");
    await finalChecks(page, e, "C-1");
  });

  for (const [name, cpu, net] of [
    ["C-3 CPU x4 + 3G rápido", 4, { latency: 150, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 }],
    ["C-8 CPU x6 + 3G rápido", 6, { latency: 150, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 }],
  ] as const) {
    test(`${name}: tiempo hasta contenido y respuesta del renderer`, async ({ page }) => {
      await login(page.context());
      await page.addInitScript(PROBE);
      const e = watch(page);
      const c = await cdp(page);
      await c.send("Network.enable");
      await c.send("Emulation.setCPUThrottlingRate", { rate: cpu });
      await c.send("Network.emulateNetworkConditions", { offline: false, latency: net.latency, downloadThroughput: net.down, uploadThroughput: net.up });
      const t0 = Date.now();
      await page.goto("/admin", { waitUntil: "commit" });
      const pings: { atMs: number; ms: number | null }[] = [];
      let done = false;
      const pinger = (async () => {
        while (!done && Date.now() - t0 < 90_000) {
          const s = Date.now();
          const ok = await Promise.race([page.evaluate(() => 1).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 5000))]).catch(() => false);
          pings.push({ atMs: s - t0, ms: ok ? Date.now() - s : null });
          await new Promise((r) => setTimeout(r, 1000));
        }
      })();
      const ft = await firstTimes(page, t0, 90_000);
      done = true; await pinger;
      const lt: number[] = await page.evaluate(() => (window as any).__probe?.longtasks ?? []).catch(() => []);
      const sinResp = pings.filter((p) => p.ms === null).length, lentas = pings.filter((p) => p.ms !== null && p.ms >= 5000).length;
      await attachJson(name.slice(0, 4) + "-presion", {
        cpu, red: "3G rápido 1.6 Mbps/150 ms", msHastaPrimerEnlaceNav: ft.navMs, msHastaTexto50: ft.textMs, peticiones: e.n.total, KB: Math.round(e.n.bytes / 1024),
        pings: { total: pings.length, sinRespuesta5s: sinResp, maxMs: Math.max(0, ...pings.map((p) => p.ms ?? 0)), detalle: pings.slice(0, 60) },
        longtasks: { n: lt.length, mas200: lt.filter((x) => x > 200).length, mas1000: lt.filter((x) => x > 1000).length, max: Math.max(0, ...lt), lista: lt.slice(0, 40) },
        erroresRed: e.n.errors.slice(0, 8),
      });
      note(`${name} resumen`, `navMs=${ft.navMs} textMs=${ft.textMs} evaluate>5s: ${sinResp}/${pings.length} longtasks>200ms=${lt.filter((x) => x > 200).length} >1000ms=${lt.filter((x) => x > 1000).length}`);
      await c.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await c.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await timeline(page, name.slice(0, 4));
      await finalChecks(page, e, name.slice(0, 4));
    });
  }

  test("C-4 estabilidad 60 s sin interacción", async ({ page }) => {
    await login(page.context());
    await page.addInitScript(PROBE);
    const e = watch(page);
    await page.goto("/admin", { waitUntil: "load" });
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
    await snap(page, "C-4 inicio", true);
    const base = { req: e.n.total, t: Date.now() };
    const read = () => page.evaluate(() => { const p = (window as any).__probe; return p ? { lt: p.longtasks.slice(), mut: p.mutations, es: { ...p.es }, listeners: p.listeners, mem: (performance as any).memory?.usedJSHeapSize ?? null } : null; }).catch(() => null);
    const s0 = await read();
    const muestras: any[] = [];
    let prev = s0, prevReq = e.n.total;
    for (let s = 10; s <= 60; s += 10) {
      await page.waitForTimeout(10_000);
      const cur = await read();
      if (cur && prev) muestras.push({ s, mutPorS: +((cur.mut - prev.mut) / 10).toFixed(1), reqPorS: +((e.n.total - prevReq) / 10).toFixed(2), longtasksNuevas: cur.lt.length - prev.lt.length, eventSourceAbiertos: cur.es.opened - cur.es.closed, listenersNetos: cur.listeners, memMB: cur.mem ? Math.round(cur.mem / 1048576) : null });
      prev = cur; prevReq = e.n.total;
    }
    const lt = prev?.lt ?? [];
    await attachJson("C-4-estabilidad", { muestras, reqTotal60s: e.n.total - base.req, reqPorMin: e.n.total - base.req, longtasks: { n: lt.length, mas200: lt.filter((x: number) => x > 200).length, mas1000: lt.filter((x: number) => x > 1000).length, max: Math.max(0, ...lt) }, eventSource: prev?.es, trpcUltimos: e.n.trpc.slice(-10).map((t) => t.proc), erroresRed: e.n.errors.slice(0, 8) });
    note("C-4 resumen", `peticiones en 60 s=${e.n.total - base.req} longtasks=${lt.length} (>1 s: ${lt.filter((x: number) => x > 1000).length}) EventSource opened/closed=${JSON.stringify(prev?.es)} listeners=${prev?.listeners}`);
    await finalChecks(page, e, "C-4");
  });

  test("C-7 multipestaña: 4 páginas del mismo contexto cargando /admin a la vez", async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: BASE });
    await login(ctx);
    await ctx.addInitScript(PROBE);
    const pages = await Promise.all([0, 1, 2, 3].map(() => ctx.newPage()));
    const ws = pages.map((p) => watch(p));
    const t0 = Date.now();
    await Promise.all(pages.map((p) => p.goto("/admin", { waitUntil: "commit" }).catch(() => {})));
    const times = await Promise.all(pages.map((p) => firstTimes(p, t0, 60_000)));
    const maxPend = ws.map((w) => w.n.pending);
    const res: any[] = [];
    for (let i = 0; i < pages.length; i++) {
      const s = await snap(pages[i], `C-7 pestaña ${i + 1}`, true);
      res.push({ pestana: i + 1, msHastaNav: times[i].navMs, msHastaTexto50: times[i].textMs, peticiones: ws[i].n.total, pendientesAlMedir: maxPend[i], KB: Math.round(ws[i].n.bytes / 1024), trpcLentas: [...ws[i].n.trpc].sort((a, b) => b.ms - a.ms).slice(0, 3), blanco: s.blank, erroresRed: ws[i].n.errors.slice(0, 4), protos: (await entriesSummary(pages[i]))?.protos });
    }
    await attachJson("C-7-multipestana", res);
    note("C-7 resumen", res.map((r) => `p${r.pestana}: textMs=${r.msHastaTexto50} req=${r.peticiones} pend=${r.pendientesAlMedir} blanco=${r.blanco}`).join(" | "));
    await pages[0].waitForTimeout(15_000);
    const errs = ws.flatMap((w) => w.pageErrors);
    const lens = await Promise.all(pages.map((p) => snap(p, "C-7 final", false)));
    await ctx.close();
    expect(errs, errs.join("|")).toEqual([]);
    expect(lens.some((l) => l.len > 0), "C-7: ninguna pestaña con texto").toBeTruthy();
  });

  test("C-2 índice antiguo: entry con hash inexistente (page.route, sin tocar el servidor)", async ({ page }) => {
    await login(page.context());
    const e = watch(page);
    let rewritten = "";
    await page.route("**/admin", async (route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const r = await route.fetch();
      const html = await r.text();
      const out = html.replace(/\/assets\/index-[\w-]+\.js/g, (m) => { rewritten = m; return "/assets/index-ANTIGUO0.js"; });
      return route.fulfill({ response: r, body: out });
    });
    const navs: string[] = [];
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) navs.push(f.url().slice(-40)); });
    await page.goto("/admin", { waitUntil: "load" }).catch(() => {});
    note("C-2 hash reemplazado", rewritten || "NO se encontró el entry en el HTML");
    const tl = await timeline(page, "C-2");
    const info = await page.evaluate(() => ({ h1: document.querySelector("h1")?.textContent ?? null, botones: [...document.querySelectorAll("button")].map((b) => b.textContent?.trim()).slice(0, 6), recargar: /recargar/i.test(document.body.innerText), root: document.getElementById("root")?.innerHTML.slice(0, 200) ?? null })).catch(() => null);
    await attachJson("C-2-indice-antiguo", { hashOriginal: rewritten, navegaciones: navs, linea: tl, info, erroresRed: e.n.errors.slice(0, 8), consola: e.consoleErrors.slice(0, 5) });
    note("C-2 qué ve el usuario", `h1=${info?.h1} botón Recargar=${info?.recargar} botones=${JSON.stringify(info?.botones)} navegaciones=${navs.length}`);
    // El 404 del entry es provocado: no se exige texto, solo que no haya pageerror inesperado.
    expect(e.pageErrors.filter((x) => !/MIME|module|import|Failed to fetch|Unexpected token/i.test(x)), "pageerror inesperado").toEqual([]);
  });
});
