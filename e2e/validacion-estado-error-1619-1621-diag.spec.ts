/** Diagnóstico del DOM (laboratorio sintético): cabecera/MaintenanceModeControl y acciones de fila de BonosTab. Solo lectura; no pulsa acciones destructivas. */
import { test, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off", viewport: { width: 1440, height: 900 } });
test.setTimeout(150_000);
const log = (m: string) => console.log(`[DIAG] ${m}`);

async function login(page: Page) {
  const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  log(`login HTTP ${r.status()}`);
}
const err = (s: number) => ({ error: { json: { message: `lab ${s}`, code: s === 403 ? -32003 : -32603, data: { code: s === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: s } } } });
function interceptar(page: Page, proc: RegExp, status: number | null) {
  const e = { activo: status !== null, falladas: 0, pasaron: 0, procs: [] as string[] };
  return page.route("**/api/trpc/**", (rt: Route) => {
    const u = new URL(rt.request().url());
    const nombres = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    for (const n of nombres) if (/getVoucherById|getPublicSettings/.test(n)) e.procs.push(n);
    if (!nombres.some((n) => proc.test(n))) return rt.continue();
    if (!e.activo || status === null) { e.pasaron++; return rt.continue(); }
    e.falladas++;
    const batch = u.searchParams.has("batch");
    return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(batch ? nombres.map(() => err(status)) : err(status)) });
  }).then(() => e);
}
const volcar = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.map((e, i) => {
  const t = (e.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
  return `${i}:role=${e.getAttribute("role") || e.tagName.toLowerCase()}|aria=${e.getAttribute("aria-label") || ""}|title=${e.getAttribute("title") || ""}|txt=${t}|vis=${!!((e as HTMLElement).offsetParent)}`;
}).join(" ;; ")).catch((x) => `error ${String(x).slice(0, 60)}`);

test("diag cabecera y MaintenanceModeControl", async ({ page }) => {
  await login(page);
  const e = await interceptar(page, /^config\.getPublicSettings$/, null);
  await page.goto("/admin/configuracion/sitio", { waitUntil: "load" }); await page.waitForTimeout(3000);
  log(`SIN FALLO · peticiones getPublicSettings=${e.pasaron} · llave(Wrench)=${await page.locator("button:has(svg.lucide-wrench)").count()}`);
  log(`SIN FALLO · botones cabecera: ${await volcar(page, "header button, header a")}`);
  e.activo = true; (e as any).status = 500;
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const f = await interceptar(page, /^config\.getPublicSettings$/, 500);
  await page.reload({ waitUntil: "load" });
  for (const s of [3, 15]) {
    await page.waitForTimeout(s === 3 ? 3000 : 12000);
    log(`FALLO 500 a ${s}s · getPublicSettings falladas=${f.falladas} · llave=${await page.locator("button:has(svg.lucide-wrench)").count()} · alert-triangle en header=${await page.locator("header button:has(svg.lucide-triangle-alert), header button:has(svg.lucide-alert-triangle)").count()}`);
    log(`FALLO 500 a ${s}s · botones cabecera: ${await volcar(page, "header button, header a")}`);
  }
});

test("diag BonosTab fila y menú", async ({ page }) => {
  await login(page);
  const e = await interceptar(page, /^cancellations\.getVoucherById$/, null);
  await page.goto("/admin/crm?tab=bonos", { waitUntil: "load" }); await page.waitForTimeout(4000);
  log(`filas=${await page.locator("tbody tr").count()} · celdas/botones de la fila 0: ${await volcar(page, "tbody tr:first-child button, tbody tr:first-child a")}`);
  const menu = page.locator("tbody tr:first-child button[aria-haspopup='menu'], tbody tr:first-child button:has(svg.lucide-ellipsis), tbody tr:first-child button:has(svg.lucide-more-horizontal), tbody tr:first-child button:has(svg.lucide-more-vertical)").first();
  if (await menu.isVisible().catch(() => false)) {
    await menu.click(); await page.waitForTimeout(800);
    log(`MENÚ abierto · items: ${await volcar(page, "[role=menuitem]")}`);
    await page.keyboard.press("Escape");
  } else log("MENÚ «…» no encontrado en la fila 0");
  // Acciones no destructivas: ver/detalle/ficha/abrir
  const cand = page.locator("tbody tr:first-child button").filter({ hasNot: page.locator("svg.lucide-trash-2, svg.lucide-send, svg.lucide-ban, svg.lucide-refresh-cw") });
  const n = await cand.count();
  for (let i = 0; i < n; i++) {
    const b = cand.nth(i); const lab = `${(await b.getAttribute("aria-label")) || ""}|${(await b.getAttribute("title")) || ""}`;
    if (!/ver|detalle|ficha|abrir/i.test(lab) || /reserva|expediente|anulaci/i.test(lab)) continue;
    const antes = e.procs.length;
    await b.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(2500);
    log(`ACCIÓN «${lab.slice(0, 50)}» · peticiones getVoucherById nuevas=${e.procs.length - antes} · diálogo=${await page.getByRole("dialog").count()}`);
    await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  }
  for (const status of [500, 403]) {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const f = await interceptar(page, /^cancellations\.getVoucherById$/, status);
    await page.reload({ waitUntil: "load" }); await page.waitForTimeout(4000);
    const ver = page.locator("tbody tr:first-child button[aria-label*='etalle'], tbody tr:first-child button:has(svg.lucide-eye)").first();
    if (!(await ver.isVisible().catch(() => false))) { log(`FALLO ${status}: acción de detalle no localizada`); continue; }
    await ver.click(); await page.waitForTimeout(12000);
    const d = page.getByRole("dialog").first();
    log(`FALLO ${status} · diálogos=${await page.getByRole("dialog").count()} · getVoucherById falladas=${f.falladas} · botones del diálogo: ${await volcar(page, "[role=dialog] button")}`);
    await page.keyboard.press("Escape");
  }
});
