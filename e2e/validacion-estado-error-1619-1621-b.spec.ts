/**
 * Tercera tanda (laboratorio sintético): MaintenanceModeControl, BonosTab y cierre de caja TPV con fallo de lectura 500/403 y reintento.
 * Solo códigos HTTP y contadores de peticiones en annotations; lo no alcanzable queda «NO MEDIDO» con motivo.
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off", viewport: { width: 1440, height: 900 } });
test.setTimeout(120_000);

test.afterEach(async ({}, info) => {
  for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 60)} | ${a.type}: ${a.description}`);
});
const note = (type: string, description: string) => test.info().annotations.push({ type, description });

async function login(page: Page) {
  const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  expect(r.ok(), `login HTTP ${r.status()}`).toBeTruthy();
}
const err = (status: number) => ({ error: { json: { message: `lab ${status}`, code: status === 403 ? -32003 : -32603, data: { code: status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: status } } } });
async function fallar(page: Page, proc: RegExp, status: number, activo = true) {
  const est = { activo, golpes: 0, pasaron: 0 };
  await page.route("**/api/trpc/**", (rt: Route) => {
    const u = new URL(rt.request().url());
    const nombres = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    if (!nombres.some((n) => proc.test(n))) return rt.continue();
    if (!est.activo) { est.pasaron++; return rt.continue(); }
    est.golpes++;
    const batch = u.searchParams.has("batch");
    return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(batch ? nombres.map(() => err(status)) : err(status)) });
  });
  return est;
}
async function espera(p: Page, f: () => Promise<boolean>, ms: number) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await f().catch(() => false)) return true; await p.waitForTimeout(250); } return false; }

for (const status of [500, 403]) {
  test(`#1621 MaintenanceModeControl: getPublicSettings falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^config\.getPublicSettings$/, status);
    await page.goto("/admin/configuracion/sitio", { waitUntil: "load" });
    const sw = page.locator("button:has(svg.lucide-wrench)");
    const btn = page.getByRole("button", { name: /Reintentar/ }).first();
    const vis = await espera(page, () => btn.isVisible(), 30_000);
    const etiquetas = await page.locator("header button").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || "").slice(0, 40)).filter(Boolean)).catch(() => []);
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · botón error Reintentar visible=${vis} · interruptor(llave)=${await sw.count()} · botones cabecera con etiqueta=${etiquetas.length}`);
    expect(vis, "sin botón de error").toBeTruthy(); expect(await sw.count()).toBe(0);
    est.activo = false; await btn.click();
    const rec = await espera(page, async () => (await sw.count()) > 0, 15_000);
    note(`recuperación ${status}`, `interruptor visible=${rec} · peticiones tras reintentar=${est.pasaron}`);
    expect(rec).toBeTruthy(); expect(est.pasaron).toBeGreaterThan(0);
  });

  test(`#1619 BonosTab: getVoucherById falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^cancellations\.getVoucherById$/, status);
    await page.goto("/admin/crm?tab=bonos", { waitUntil: "load" });
    const ver = page.locator("button[aria-label*='etalle'], button[aria-label*='ficha'], button:has(svg.lucide-eye)").first();
    const hay = await espera(page, () => ver.isVisible(), 15_000);
    if (!hay) { note("NO MEDIDO", `sin bonos o sin acción de detalle visible en el laboratorio (filas=${await page.locator("tbody tr").count()})`); test.skip(true, "sin bonos"); }
    await ver.click();
    const dlg = page.getByRole("dialog").first();
    const abre = await espera(page, () => dlg.isVisible(), 8_000);
    if (!abre) { note("NO MEDIDO", `el detalle no abre diálogo tras pulsar la acción (peticiones getVoucherById=${est.golpes})`); test.skip(true, "sin diálogo"); }
    const rb = dlg.getByRole("button", { name: /Reintentar/ }).first();
    const vis = await espera(page, () => rb.isVisible(), 30_000);
    const spin = await dlg.locator(".animate-spin").count();
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · Reintentar en diálogo=${vis} · spinners en diálogo=${spin}`);
    expect(vis).toBeTruthy();
    est.activo = false; await rb.click();
    const rec = await espera(page, async () => !(await rb.isVisible()), 15_000);
    note(`recuperación ${status}`, `recuperado=${rec} · peticiones tras reintentar=${est.pasaron}`);
    expect(rec).toBeTruthy(); expect(est.pasaron).toBeGreaterThan(0);
  });
}

/** Crea caja y abre sesión por la vía normal del producto (datos sintéticos de laboratorio). */
async function asegurarSesion(page: Page): Promise<string> {
  await page.goto("/admin/tpv", { waitUntil: "load" });
  const cerrar = page.getByRole("button", { name: /^cerrar caja$/i }).first();
  const fin = Date.now() + 30_000;
  while (Date.now() < fin) {
    if (await cerrar.isVisible().catch(() => false)) return "sesión ya abierta";
    const nombre = page.locator("#tpv-new-register");
    if (await nombre.isVisible().catch(() => false)) { await nombre.fill("[LAB] Mostrador"); await page.getByRole("button", { name: /^crear caja$/i }).click(); }
    const abrir = page.getByRole("button", { name: /^abrir caja$/i }).first();
    if (await abrir.isVisible().catch(() => false)) {
      await abrir.click();
      const d = page.getByRole("dialog").first();
      await d.getByPlaceholder("0.00").fill("50");
      await d.getByRole("button", { name: /^abrir caja$/i }).click();
      await espera(page, () => cerrar.isVisible(), 15_000);
      continue;
    }
    const eleg = page.locator("button:has(svg.lucide-store)").first();
    if (await eleg.isVisible().catch(() => false)) await eleg.click();
    await page.waitForTimeout(500);
  }
  return "no se pudo abrir sesión";
}

let habBase: string | null = null;
test("#1619 Cierre de caja: referencia sin fallo (siembra de sesión de laboratorio)", async ({ page }) => {
  await login(page);
  const est = await fallar(page, /^tpv\.getSessionSummary$/, 500, false);
  const sembrado = await asegurarSesion(page);
  const cerrar = page.getByRole("button", { name: /^cerrar caja$/i }).first();
  if (!(await cerrar.isVisible().catch(() => false))) { note("NO MEDIDO", `siembra no viable: ${sembrado}`); test.skip(true, "sin sesión"); }
  await cerrar.click();
  const dlg = page.getByRole("dialog").first();
  await dlg.waitFor({ state: "visible", timeout: 8000 });
  await page.waitForTimeout(2500);
  const bt = dlg.getByRole("button", { name: /cerrar caja/i }).last();
  habBase = String(await bt.isDisabled());
  note("referencia", `${sembrado} · resumen cargado=${/Efectivo|Ventas|esperado/i.test(await dlg.innerText())} · «Cerrar caja» disabled=${habBase} · peticiones getSessionSummary=${est.pasaron}`);
});

for (const status of [500, 403]) {
  test(`#1619 Cierre de caja TPV: getSessionSummary falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^tpv\.getSessionSummary$/, status);
    await page.goto("/admin/tpv", { waitUntil: "load" });
    const cerrar = page.getByRole("button", { name: /^cerrar caja$/i }).first();
    if (!(await espera(page, () => cerrar.isVisible(), 20_000))) { note("NO MEDIDO", "no aparece «Cerrar caja» con la sesión abierta"); test.skip(true, "sin botón"); }
    await cerrar.click();
    const dlg = page.getByRole("dialog").first();
    const rb = dlg.getByRole("button", { name: /Reintentar/ }).first();
    const vis = await espera(page, () => rb.isVisible(), 30_000);
    const bt = dlg.getByRole("button", { name: /cerrar caja/i }).last();
    const dis = String(await bt.isDisabled().catch(() => "n/a"));
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · Reintentar en diálogo=${vis} · «Cerrar caja» disabled=${dis} (referencia=${habBase})`);
    expect(vis).toBeTruthy(); if (habBase !== null) expect(dis).toBe(habBase);
    est.activo = false; await rb.click();
    const rec = await espera(page, async () => !(await rb.isVisible()) && /Efectivo|Ventas|esperado/i.test(await dlg.innerText()), 15_000);
    note(`recuperación ${status}`, `resumen visible=${rec} · peticiones tras reintentar=${est.pasaron}`);
    expect(rec).toBeTruthy(); expect(est.pasaron).toBeGreaterThan(0);
  });
}
