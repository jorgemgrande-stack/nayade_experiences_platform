/**
 * Congelación de /admin y /admin/studio en condiciones adversas (LABORATORIO sintético; no ejecutar contra producción).
 * Credenciales solo del entorno: BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD. Opcional para el caso (e) con rol acotado:
 * ACOTADO_EMAIL y ACOTADO_PASSWORD (si faltan, esa variante queda como skip explícito).
 * Por caso: console.log «CONGEL caso=<x> auth_me=<n> navegaciones=<n> t_interactivo_ms=<n> resultado=<ok|ciclo|timeout>»
 * y adjunto JSON. Las aserciones solo exigen: sin ciclo (≤5 navegaciones completas en la ventana) y pantalla interactiva
 * en ≤120 s tras recuperar la red. No se exigen tiempos de rendimiento: se registran.
 */
import { test, expect, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { BASE, EMAIL, HAS_ENV, PASS, login } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off" });

const LIMITE_NAV = 5;
const VENTANA_CICLO_MS = 20_000;
const TOPE_INTERACTIVO_MS = 120_000;
const SEL_PANEL = 'aside a, nav a, [role="tab"], main button';

interface Medida {
  caso: string; auth_me: number; navegaciones: number; framenavigated: number;
  t_interactivo_ms: number | null; resultado: "ok" | "ciclo" | "timeout"; url_final?: string; extra?: Record<string, unknown>;
}

/** Cuenta navegaciones completas (evento «load» del frame principal), navegaciones de frame y peticiones a auth.me. */
function contadores(page: Page) {
  const c = { loads: 0, frameNav: 0, authMe: 0, loadTimes: [] as number[] };
  page.on("load", () => { c.loads++; c.loadTimes.push(Date.now()); });
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) c.frameNav++; });
  page.on("request", (r) => { if (/auth\.me/.test(r.url())) c.authMe++; });
  return c;
}

/** Espera al primer elemento del panel visible y clicable (click de prueba, sin pulsar). */
async function esperarInteractivo(page: Page, t0: number, tope: number): Promise<number | null> {
  const fin = t0 + tope;
  while (Date.now() < fin) {
    const el = page.locator(SEL_PANEL).first();
    try {
      if (await el.isVisible()) {
        await el.click({ trial: true, timeout: 3000 });
        return Date.now() - t0;
      }
    } catch { /* aún no */ }
    await page.waitForTimeout(250).catch(() => undefined);
  }
  return null;
}

/** ¿Hubo más de LIMITE_NAV cargas completas dentro de alguna ventana de 20 s? */
function hayCiclo(times: number[]): boolean {
  for (let i = 0; i + LIMITE_NAV < times.length; i++) if (times[i + LIMITE_NAV] - times[i] <= VENTANA_CICLO_MS) return true;
  return false;
}

async function cerrar(testInfo: TestInfo, m: Medida) {
  console.log(`CONGEL caso=${m.caso} auth_me=${m.auth_me} navegaciones=${m.navegaciones} t_interactivo_ms=${m.t_interactivo_ms ?? -1} resultado=${m.resultado}`);
  await testInfo.attach(`congel-${m.caso}.json`, { body: JSON.stringify(m, null, 2), contentType: "application/json" });
}

async function contextoAdmin(browser: import("@playwright/test").Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  return { ctx, page };
}

async function throttling(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (0.75 * 1024 * 1024) / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  return cdp;
}

for (const ruta of ["/admin", "/admin/studio"]) {
  test(`(a) throttling 1,6 Mbps/150 ms + CPU x4: ${ruta}`, async ({ browser }, testInfo) => {
    test.setTimeout(300_000);
    const { ctx, page } = await contextoAdmin(browser);
    await throttling(page);
    const c = contadores(page);
    const t0 = Date.now();
    await page.goto(ruta, { waitUntil: "commit", timeout: 120_000 }).catch(() => undefined);
    const t = await esperarInteractivo(page, t0, TOPE_INTERACTIVO_MS);
    const ciclo = hayCiclo(c.loadTimes);
    const m: Medida = { caso: `a${ruta.replace(/\//g, "_")}`, auth_me: c.authMe, navegaciones: c.loads, framenavigated: c.frameNav, t_interactivo_ms: t, resultado: ciclo ? "ciclo" : t === null ? "timeout" : "ok", url_final: new URL(page.url()).pathname };
    await cerrar(testInfo, m);
    await ctx.close();
    expect(ciclo, "sin ciclo de navegaciones").toBe(false);
    expect(t, "interactivo dentro del tope").not.toBeNull();
  });
}

test("(b) corte total 30 s a mitad de carga de /admin", async ({ browser }, testInfo) => {
  test.setTimeout(360_000);
  const { ctx, page } = await contextoAdmin(browser);
  const c = contadores(page);
  const t0 = Date.now();
  const nav = page.goto("/admin", { waitUntil: "commit", timeout: 120_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
  await ctx.setOffline(true);
  await page.waitForTimeout(30_000);
  await ctx.setOffline(false);
  const tOnline = Date.now();
  await nav;
  let t = await esperarInteractivo(page, tOnline, 30_000);
  let recargado = false;
  if (t === null) { // si la pantalla no se recupera sola, una recarga manual del usuario
    recargado = true;
    await page.reload({ waitUntil: "commit", timeout: 60_000 }).catch(() => undefined);
    t = await esperarInteractivo(page, Date.now(), TOPE_INTERACTIVO_MS - 30_000);
  }
  const ciclo = hayCiclo(c.loadTimes);
  const m: Medida = { caso: "b_corte_total", auth_me: c.authMe, navegaciones: c.loads, framenavigated: c.frameNav, t_interactivo_ms: t, resultado: ciclo ? "ciclo" : t === null ? "timeout" : "ok", url_final: new URL(page.url()).pathname, extra: { recuperaSola: !recargado && t !== null, recargaManual: recargado, ms_desde_inicio: Date.now() - t0 } };
  await cerrar(testInfo, m);
  await ctx.close();
  expect(ciclo, "sin ciclo de navegaciones").toBe(false);
  expect(t, "interactivo ≤120 s tras recuperar la red").not.toBeNull();
});

test("(c) respuesta lenta: tRPC con 25 s de retraso en /admin", async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  const { ctx, page } = await contextoAdmin(browser);
  await page.route("**/api/trpc/**", async (route) => {
    await new Promise((r) => setTimeout(r, 25_000));
    await route.continue().catch(() => undefined);
  });
  const c = contadores(page);
  const t0 = Date.now();
  await page.goto("/admin", { waitUntil: "commit", timeout: 120_000 }).catch(() => undefined);
  const t = await esperarInteractivo(page, t0, TOPE_INTERACTIVO_MS);
  const ciclo = hayCiclo(c.loadTimes);
  const m: Medida = { caso: "c_respuesta_lenta", auth_me: c.authMe, navegaciones: c.loads, framenavigated: c.frameNav, t_interactivo_ms: t, resultado: ciclo ? "ciclo" : t === null ? "timeout" : "ok", url_final: new URL(page.url()).pathname };
  await cerrar(testInfo, m);
  await page.unrouteAll({ behavior: "ignoreErrors" }).catch(() => undefined);
  await ctx.close();
  expect(ciclo, "sin ciclo de navegaciones").toBe(false);
  expect(t, "interactivo dentro del tope").not.toBeNull();
});

test("(d) sesión caducada: sin cookie de sesión, /admin no entra en ciclo", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const { ctx, page } = await contextoAdmin(browser);
  await ctx.clearCookies();
  const c = contadores(page);
  const t0 = Date.now();
  await page.goto("/admin", { waitUntil: "commit", timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(VENTANA_CICLO_MS); // ventana de observación de 20 s
  const t = await esperarInteractivo(page, t0, 30_000); // login o panel, algo interactivo
  const ciclo = hayCiclo(c.loadTimes) || c.loads > LIMITE_NAV;
  const m: Medida = { caso: "d_sesion_caducada", auth_me: c.authMe, navegaciones: c.loads, framenavigated: c.frameNav, t_interactivo_ms: t, resultado: ciclo ? "ciclo" : t === null ? "timeout" : "ok", url_final: new URL(page.url()).pathname };
  await cerrar(testInfo, m);
  await ctx.close();
  expect(ciclo, `sin ciclo: ≤${LIMITE_NAV} navegaciones completas en 20 s`).toBe(false);
  expect(t, "pantalla interactiva (login o panel)").not.toBeNull();
});

async function medirSeguridad(page: Page, caso: string, testInfo: TestInfo, extra: Record<string, unknown> = {}) {
  const c = contadores(page);
  const t0 = Date.now();
  await page.goto("/admin/studio/seguridad", { waitUntil: "commit", timeout: 120_000 }).catch(() => undefined);
  const t = await esperarInteractivo(page, t0, TOPE_INTERACTIVO_MS);
  await page.waitForTimeout(VENTANA_CICLO_MS / 2);
  const ciclo = hayCiclo(c.loadTimes);
  const sinAcceso = await page.getByTestId("studio-sin-acceso").count();
  const m: Medida = { caso, auth_me: c.authMe, navegaciones: c.loads, framenavigated: c.frameNav, t_interactivo_ms: t, resultado: ciclo ? "ciclo" : t === null ? "timeout" : "ok", url_final: new URL(page.url()).pathname, extra: { ...extra, sinAcceso } };
  await cerrar(testInfo, m);
  expect(ciclo, "sin ciclo de navegaciones").toBe(false);
  expect(t, "interactivo dentro del tope").not.toBeNull();
}

test("(e) /admin/studio/seguridad con sesión admin", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const { ctx, page } = await contextoAdmin(browser);
  await medirSeguridad(page, "e_seguridad_admin", testInfo, { rol: "admin" });
  await ctx.close();
});

test("(e) /admin/studio/seguridad con rol acotado", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const email = process.env.ACOTADO_EMAIL ?? "";
  const pass = process.env.ACOTADO_PASSWORD ?? "";
  test.skip(!email || !pass, "Sin variables ACOTADO_EMAIL/ACOTADO_PASSWORD (no hay perfil de rol acotado en este laboratorio): solo se mide el administrador");
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', pass);
  await page.click('button[type="submit"]');
  await page.waitForLoadState("load");
  await medirSeguridad(page, "e_seguridad_acotado", testInfo, { rol: "acotado" });
  await ctx.close();
});
