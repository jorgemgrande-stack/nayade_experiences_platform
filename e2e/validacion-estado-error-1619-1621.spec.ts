/**
 * Validación agrupada (laboratorio sintético) de #1619 y #1621: fallo de lectura tRPC simulado (500 y 403) y recuperación con «Reintentar».
 * Registra código HTTP y número de peticiones por escenario en annotations. Lo no alcanzable queda «NO MEDIDO» con motivo.
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off", viewport: { width: 1440, height: 900 } });
test.setTimeout(90_000);

test.afterEach(async ({}, info) => {
  for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 60)} | ${a.type}: ${a.description}`);
});
const note = (type: string, description: string) => test.info().annotations.push({ type, description });

async function login(page: Page) {
  const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  expect(r.ok(), `login HTTP ${r.status()}`).toBeTruthy();
}
const err = (status: number, message: string) => ({ error: { json: { message, code: status === 403 ? -32003 : -32603, data: { code: status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: status } } } });
async function fallar(page: Page, proc: RegExp, status: number, message = `lab ${status}`) {
  const est = { activo: true, golpes: 0, pasaron: 0 };
  await page.route("**/api/trpc/**", (rt: Route) => {
    const u = new URL(rt.request().url());
    const nombres = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    if (!nombres.some((n) => proc.test(n))) return rt.continue();
    if (!est.activo) { est.pasaron++; return rt.continue(); }
    est.golpes++;
    const batch = u.searchParams.has("batch");
    return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(batch ? nombres.map(() => err(status, message)) : err(status, message)) });
  });
  return est;
}
const reintentar = (p: Page) => p.getByRole("button", { name: /reintentar|retry/i }).first();
const cuerpo = async (p: Page) => (await p.locator("body").innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ").trim();
async function espera(p: Page, f: () => Promise<boolean>, ms: number) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await f().catch(() => false)) return true; await p.waitForTimeout(250); } return false; }
const spinners = (p: Page) => p.locator(".animate-spin, [aria-busy=true]").count().catch(() => 0);

for (const status of [500, 403]) {
  test(`#1619 TpvReports: planInfo falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^tpv\.planInfo$/, status);
    await page.goto("/admin/tpv/informes", { waitUntil: "load" });
    const vis = await espera(page, () => reintentar(page).isVisible(), 10_000);
    const t1 = (await cuerpo(page)).slice(0, 200);
    note(`fallo ${status}`, `peticiones planInfo falladas=${est.golpes} · Reintentar visible=${vis} · spinners=${await spinners(page)} · texto=«${t1}»`);
    if (est.golpes === 0) { note("NO MEDIDO", "la pantalla no llamó a tpv.planInfo (módulo TPV no disponible en el laboratorio)"); test.skip(true, "sin llamada"); }
    expect(vis, "sin Reintentar").toBeTruthy();
    est.activo = false; await reintentar(page).click();
    const rec = await espera(page, async () => !(await page.getByText(/No se ha podido comprobar el plan/i).isVisible()), 12_000);
    note(`recuperación ${status}`, `recuperado=${rec} · peticiones planInfo tras reintentar=${est.pasaron} · texto=«${(await cuerpo(page)).slice(0, 160)}»`);
    expect(rec).toBeTruthy(); expect(est.pasaron).toBeGreaterThan(0);
  });

  test(`#1621 HotelGuests: adminSearchGuests falla ${status} (no PMS)`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^hotel\.adminSearchGuests$/, status);
    await page.goto("/admin/hotel/huespedes", { waitUntil: "load" });
    const vis = await espera(page, () => reintentar(page).isVisible(), 15_000);
    const t1 = await cuerpo(page);
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · Reintentar visible=${vis} · «Aún no hay fichas» visible=${/Aún no hay fichas/.test(t1)} · texto=«${t1.slice(0, 200)}»`);
    if (est.golpes === 0) { note("NO MEDIDO", "la pantalla no llamó a hotel.adminSearchGuests (módulo hotel/PMS no disponible en el laboratorio)"); test.skip(true, "sin llamada"); }
    expect(vis, "sin Reintentar").toBeTruthy(); expect(/Aún no hay fichas/.test(t1)).toBeFalsy();
    est.activo = false; await reintentar(page).click();
    const rec = await espera(page, async () => !(await reintentar(page).isVisible()), 12_000);
    note(`recuperación ${status}`, `recuperado=${rec} · peticiones tras reintentar=${est.pasaron} · texto=«${(await cuerpo(page)).slice(0, 160)}»`);
    expect(rec).toBeTruthy(); expect(est.pasaron).toBeGreaterThan(0);
  });

  test(`#1621 MaintenanceModeControl: getPublicSettings falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^config\.getPublicSettings$/, status);
    est.activo = false;
    await page.goto("/admin/configuracion/sitio", { waitUntil: "load" });
    await page.waitForTimeout(3000);
    const sw = page.locator("button:has(svg.lucide-wrench)");
    const base = await sw.count();
    note("referencia sin fallo", `controles de mantenimiento (llave) en cabecera=${base} · peticiones getPublicSettings=${est.pasaron}`);
    if (base === 0) { note("NO MEDIDO", "el control de mantenimiento no se renderiza en la empresa A del laboratorio (solo admin con instalación única o multi con cms-editor)"); test.skip(true, "control no presente"); }
    est.activo = true;
    await page.reload({ waitUntil: "load" });
    const btn = page.locator("button[aria-label*='eintentar'], button[title*='eintentar']").first();
    const vis = await espera(page, () => btn.isVisible(), 12_000);
    const interr = await sw.count();
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · botón de error con Reintentar visible=${vis} · interruptor (llave) visible=${interr}`);
    expect(vis, "sin botón de error").toBeTruthy(); expect(interr, "se ofrece el interruptor con lectura fallida").toBe(0);
    est.activo = false; await btn.click();
    const rec = await espera(page, async () => (await sw.count()) > 0, 12_000);
    note(`recuperación ${status}`, `interruptor visible=${rec} · peticiones tras reintentar=${est.pasaron}`);
    expect(rec).toBeTruthy();
  });
}

test("#1621 HotelGuests: PMS no instalado conserva el mensaje de siempre", async ({ page }) => {
  await login(page);
  const est = await fallar(page, /^hotel\.adminSearchGuests$/, 403, "[module_not_installed] hotel_pms");
  await page.goto("/admin/hotel/huespedes", { waitUntil: "load" });
  await espera(page, async () => est.golpes > 0, 12_000); await page.waitForTimeout(1500);
  const t = await cuerpo(page);
  note("PMS no instalado (simulado 403 [module_not_installed])", `peticiones=${est.golpes} · Reintentar visible=${await reintentar(page).isVisible().catch(() => false)} · texto=«${t.slice(0, 220)}»`);
  if (est.golpes === 0) { note("NO MEDIDO", "no se llamó a adminSearchGuests"); test.skip(true, "sin llamada"); }
  expect(await reintentar(page).isVisible().catch(() => false), "PanelError en vez del aviso de PMS").toBeFalsy();
});

for (const status of [500, 403]) {
  test(`#1619 Cierre de caja TPV: getSessionSummary falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^tpv\.getSessionSummary$/, status);
    await page.goto("/admin/tpv", { waitUntil: "load" });
    await page.waitForTimeout(4000);
    const cerrar = page.getByRole("button", { name: /^cerrar caja$/i }).first();
    if (!(await cerrar.isVisible().catch(() => false))) {
      note("NO MEDIDO", `sin sesión de TPV abierta en el laboratorio (no hay botón «Cerrar caja»); peticiones getSessionSummary=${est.golpes}`);
      test.skip(true, "sin sesión abierta");
    }
    await cerrar.click();
    const dlg = page.getByRole("dialog").first();
    const vis = await espera(page, () => dlg.getByRole("button", { name: /reintentar/i }).isVisible(), 10_000);
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · Reintentar en diálogo=${vis}`);
    expect(vis).toBeTruthy();
    est.activo = false; await dlg.getByRole("button", { name: /reintentar/i }).click();
    const rec = await espera(page, async () => !(await dlg.getByRole("button", { name: /reintentar/i }).isVisible()), 12_000);
    note(`recuperación ${status}`, `recuperado=${rec} · peticiones tras reintentar=${est.pasaron}`);
    expect(rec).toBeTruthy();
  });
}

test("#1619 BonosTab: detalle de bono (getVoucherById)", async ({ page }) => {
  await login(page);
  const est = await fallar(page, /^cancellations\.getVoucherById$/, 500);
  await page.goto("/admin/crm?tab=bonos", { waitUntil: "load" });
  await page.waitForTimeout(4000);
  const fila = page.locator("tbody tr").first();
  if (!(await fila.isVisible().catch(() => false))) {
    note("NO MEDIDO", "sin bonos sembrados en el laboratorio (tabla sin filas); no se cuenta como verificada");
    test.skip(true, "sin bonos");
  }
  await page.locator("tbody tr button:has(svg.lucide-eye)").first().click({ timeout: 4000 }).catch(() => {});
  if (!(await page.getByRole("dialog").first().isVisible().catch(() => false))) { note("NO MEDIDO", "no se abrió el detalle"); test.skip(true, "sin diálogo"); }
  const dlg = page.getByRole("dialog").first();
  const vis = await espera(page, () => dlg.getByRole("button", { name: /reintentar/i }).isVisible(), 10_000);
  note("fallo 500", `peticiones falladas=${est.golpes} · Reintentar en diálogo=${vis}`);
  expect(vis).toBeTruthy();
});
