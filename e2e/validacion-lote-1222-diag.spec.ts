/** Diagnóstico final #1632/#1634 (laboratorio sintético). Solo códigos, contadores y textos de UI. Falla SOLO la consulta indicada dentro del lote (el resto pasa real). */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off", viewport: { width: 1440, height: 900 } });
test.setTimeout(100_000);
const log = (m: string) => console.log(`[DIAG] ${m}`);
async function login(page: Page) { const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } }); expect(r.ok()).toBeTruthy(); }

/** Falla solo las posiciones del lote que casan con `proc`; las demás se piden de verdad. */
async function fallarSolo(page: Page, proc: RegExp, status: number) {
  const e = { golpes: 0, lotes: [] as string[] };
  await page.route("**/api/trpc/**", async (rt: Route) => {
    const u = new URL(rt.request().url());
    const n = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    const idx = n.map((x, i) => (proc.test(x) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return rt.continue();
    e.golpes++; e.lotes.push(`${n.length} consulta(s) en el lote`);
    const bad = { error: { json: { message: `lab ${status}`, code: status === 403 ? -32003 : -32603, data: { code: status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: status } } } };
    if (!u.searchParams.has("batch")) return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(bad) });
    const real = await rt.fetch(); let arr: unknown[] = [];
    try { arr = await real.json(); } catch { return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(n.map(() => bad)) }); }
    for (const i of idx) arr[i] = bad;
    return rt.fulfill({ status: 207, contentType: "application/json", body: JSON.stringify(arr) });
  });
  return e;
}
const reints = (p: Page) => p.getByRole("button", { name: /Reintentar/ });
/** Describe cada «Reintentar»: texto del bloque PanelError que lo contiene (sin datos comerciales: es UI de laboratorio). */
const quienes = (p: Page) => reints(p).evaluateAll((els) => els.map((b, i) => { const box = b.closest("[role=alert], div") as HTMLElement | null; const par = b.parentElement?.parentElement; return `${i}:«${((par?.textContent || box?.textContent || "").replace(/\s+/g, " ").trim()).slice(0, 90)}»`; }).join(" ;; ")).catch(() => "?");

const casos = [
  { id: "#1632 operadores (/admin/tpv/cajas)", ruta: "/admin/tpv/cajas", proc: /^tpv\.registerOperators$/ },
  { id: "#1632 supervisión (/admin/tpv/backoffice)", ruta: "/admin/tpv/backoffice", proc: /^tpv\.supervision$/ },
  { id: "#1632 devoluciones pendientes (/admin/tpv/backoffice)", ruta: "/admin/tpv/backoffice", proc: /^tpv\.listReturnRequests$/ },
];
for (const status of [500, 403]) for (const c of casos) test(`${c.id} · ${status}`, async ({ page }) => {
  await login(page);
  const resp: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/api/trpc/") && c.proc.test(decodeURIComponent(new URL(r.url()).pathname.split("/api/trpc/")[1] ?? "").split(",").find((x) => c.proc.test(x)) ?? "")) resp.push(`${r.status()}`); });
  await page.goto(c.ruta, { waitUntil: "load" }); await page.waitForTimeout(3500);
  log(`${c.id} ${status} · SIN FALLO · Reintentar=${await reints(page).count()} · respuestas reales=${resp.join(",") || "ninguna"}`);
  resp.length = 0;
  const e = await fallarSolo(page, c.proc, status);
  await page.reload({ waitUntil: "load" }); await page.waitForTimeout(20_000);
  log(`${c.id} ${status} · CON FALLO · peticiones falladas=${e.golpes} (${e.lotes.slice(0, 2).join("; ")}) · Reintentar=${await reints(page).count()} · quién: ${await quienes(page)}`);
  if (!(await reints(page).count())) { log(`${c.id} ${status} · sin Reintentar con fallo`); return; }
  await page.unrouteAll({ behavior: "ignoreErrors" });
  resp.length = 0; const antes = await reints(page).count();
  await reints(page).first().click({ timeout: 8000 }).catch((x) => log(`clic falló: ${String(x).slice(0, 80)}`));
  await page.waitForTimeout(6000);
  log(`${c.id} ${status} · TRAS CLIC (sin interceptación) · respuestas reales=${resp.join(",") || "ninguna"} · Reintentar antes=${antes} después=${await reints(page).count()} · quién: ${await quienes(page)}`);
  await page.waitForTimeout(8000);
  log(`${c.id} ${status} · +8 s · Reintentar=${await reints(page).count()}`);
});

for (const status of [500, 403]) test(`#1634 careNet Bonos · spaCatalog ${status}`, async ({ page }) => {
  await login(page);
  await fallarSolo(page, /^careNet\.spaCatalog$/, status);
  await page.goto("/admin/care-net/bonos", { waitUntil: "load" }); await page.waitForTimeout(4000);
  const btns = await page.getByRole("button").evaluateAll((els) => els.map((e) => ((e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim()).slice(0, 28)).filter(Boolean).slice(0, 25).join(" | "));
  log(`careNet ${status} · botones de la página: ${btns} · Reintentar=${await reints(page).count()}`);
  const nuevo = page.getByRole("button", { name: /nuevo|crear|añadir/i }).first();
  const ok = await nuevo.click({ timeout: 6000 }).then(() => true, () => false);
  await page.waitForTimeout(4000);
  const d = page.getByRole("dialog").first();
  const dv = await d.isVisible().catch(() => false);
  log(`careNet ${status} · «nuevo» pulsado=${ok} · diálogo visible=${dv}`);
  if (dv) {
    const db = await d.getByRole("button").evaluateAll((els) => els.map((e) => `${(e.textContent || e.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 24)}[dis=${(e as HTMLButtonElement).disabled}]`).join(" | "));
    log(`careNet ${status} · botones del diálogo: ${db} · Reintentar en diálogo=${await d.getByRole("button", { name: /Reintentar/ }).count()}`);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const rb = d.getByRole("button", { name: /Reintentar/ }).first();
    if (await rb.count()) { await rb.click({ timeout: 6000 }).catch((x) => log(`clic falló: ${String(x).slice(0, 80)}`)); await page.waitForTimeout(5000); log(`careNet ${status} · tras Reintentar: Reintentar en diálogo=${await d.getByRole("button", { name: /Reintentar/ }).count()} · «Guardar» disabled=${await d.getByRole("button", { name: /^Guardar$/ }).first().isDisabled().catch(() => "n/a")}`); }
  }
});

test("#1634 Rules y LegoPacks: alcance del estado previo", async ({ page }) => {
  await login(page);
  await page.goto("/admin/formacion", { waitUntil: "load" }); await page.waitForTimeout(3500);
  log(`formacion · pestañas/botones: ${await page.getByRole("tab").evaluateAll((e) => e.map((x) => (x.textContent || "").trim().slice(0, 20)).join(" | "))}`);
  const reglas = page.getByRole("tab", { name: /reglas/i }).first();
  log(`formacion · pestaña «reglas» presente=${await reglas.count()}`);
  if (await reglas.count()) { await reglas.click().catch(() => {}); await page.waitForTimeout(3000); log(`reglas · botones: ${await page.getByRole("button").evaluateAll((e) => e.map((x) => (x.textContent || "").replace(/\s+/g, " ").trim().slice(0, 22)).filter(Boolean).slice(0, 15).join(" | "))}`); }
  await page.goto("/admin/productos/lego-packs", { waitUntil: "load" }); await page.waitForTimeout(3500);
  log(`lego · filas=${await page.locator("tbody tr, [role=row]").count()} · botones: ${await page.getByRole("button").evaluateAll((e) => e.map((x) => ((x.getAttribute("aria-label") || x.textContent || "").replace(/\s+/g, " ").trim()).slice(0, 22)).filter(Boolean).slice(0, 15).join(" | "))}`);
});
