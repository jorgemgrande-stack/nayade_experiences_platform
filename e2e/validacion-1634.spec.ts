/**
 * Validación #1634 (laboratorio sintético, solo cifras). Falla SOLO la consulta medida dentro del lote (el resto pasa real).
 * Rules (?tab=reglas), Bonos (diálogo «Nuevo bono») y Packs Lego (diálogo «Editar» de un pack [LAB] sembrado por la vía real).
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off", viewport: { width: 1440, height: 900 } });
test.setTimeout(120_000);
const log = (m: string) => console.log(`[M1634] ${m}`);

async function login(page: Page) { const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } }); expect(r.ok(), `login ${r.status()}`).toBeTruthy(); }

async function fallarSolo(page: Page, proc: RegExp, status: number) {
  const e = { golpes: 0, reales: [] as string[] };
  await page.route("**/api/trpc/**", async (rt: Route) => {
    const u = new URL(rt.request().url());
    const n = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    const idx = n.map((x, i) => (proc.test(x) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return rt.continue();
    e.golpes++;
    const bad = { error: { json: { message: `lab ${status}`, code: status === 403 ? -32003 : -32603, data: { code: status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: status } } } };
    if (!u.searchParams.has("batch")) return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(bad) });
    const real = await rt.fetch(); let arr: unknown[] = [];
    try { arr = await real.json(); } catch { return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(n.map(() => bad)) }); }
    for (const i of idx) arr[i] = bad;
    return rt.fulfill({ status: 207, contentType: "application/json", body: JSON.stringify(arr) });
  });
  page.on("response", (r) => { if (r.url().includes("/api/trpc/")) { const n = decodeURIComponent(new URL(r.url()).pathname.split("/api/trpc/")[1] ?? "").split(","); if (n.some((x) => proc.test(x)) && r.request().headers()["x-lab-real"] === undefined) e.reales.push(String(r.status())); } });
  return e;
}
async function espera(p: Page, f: () => Promise<boolean>, ms: number) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await f().catch(() => false)) return true; await p.waitForTimeout(250); } return false; }
const enabledSave = (s: ReturnType<Page["locator"]>, re: RegExp) => s.getByRole("button", { name: re }).evaluateAll((els) => els.filter((e) => !(e as HTMLButtonElement).disabled).length);
const count = (s: ReturnType<Page["locator"]>, re: RegExp) => s.getByRole("button", { name: re }).count();

type Ctx = { scope: (p: Page) => ReturnType<Page["locator"]>; guardar: RegExp; abrir: (p: Page) => Promise<boolean> };
async function medir(page: Page, id: string, status: number, proc: RegExp, c: Ctx) {
  await login(page);
  const e = await fallarSolo(page, proc, status);
  if (!(await c.abrir(page))) { log(`${id} ${status} · NO MEDIDO (no se alcanzó el estado previo)`); test.skip(true, "inalcanzable"); }
  const sc = c.scope(page);
  const vis = await espera(page, async () => (await count(sc, /Reintentar/)) >= 1, 25_000);
  await page.waitForTimeout(1500);
  const rF = await count(sc, /Reintentar/); const gF = await count(sc, c.guardar); const gFe = await enabledSave(sc, c.guardar);
  log(`${id} ${status} · CON FALLO · peticiones falladas=${e.golpes} · Reintentar=${rF} · Guardar presentes=${gF} habilitados=${gFe}`);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  e.reales.length = 0;
  if (rF >= 1) await sc.getByRole("button", { name: /Reintentar/ }).first().click({ timeout: 8000 }).catch((x) => log(`clic falló: ${String(x).slice(0, 80)}`));
  const rec = await espera(page, async () => (await count(sc, /Reintentar/)) === 0, 20_000);
  await page.waitForTimeout(1500);
  const rR = await count(sc, /Reintentar/); const gR = await count(sc, c.guardar); const gRe = await enabledSave(sc, c.guardar);
  log(`${id} ${status} · TRAS REINTENTAR · HTTP reales=${e.reales.join(",") || "ninguno"} · Reintentar=${rR} (antes ${rF}) · Guardar presentes=${gR} habilitados=${gRe}`);
  log(`${id} ${status} · VEREDICTO ${vis && rF === 1 && gFe === 0 && rec && rR === 0 && gRe >= 1 ? "PASA" : "FALLA"} (PanelError con Reintentar=${vis && rF === 1}; sin Guardar habilitable con fallo=${gFe === 0}; recupera=${rec && rR === 0}; Guardar vuelve=${gRe >= 1})`);
  expect(vis && rF === 1, "1 PanelError con Reintentar").toBeTruthy();
  expect(gFe, "Guardar no habilitado con la lectura fallida").toBe(0);
  expect(rec && rR === 0, "Reintentar 1→0 tras lectura real").toBeTruthy();
  expect(gRe, "Guardar vuelve tras lectura válida").toBeGreaterThanOrEqual(1);
}

const rules: Ctx = {
  scope: (p) => p.locator("[data-testid=extension-catalog]"),
  guardar: /Guardar catálogo/,
  abrir: async (p) => { await p.goto("/admin/formacion?tab=reglas", { waitUntil: "load" }); return espera(p, async () => (await p.locator("[data-testid=extension-catalog]").count()) > 0, 20_000); },
};
const bonos: Ctx = {
  scope: (p) => p.getByRole("dialog").first(),
  guardar: /^Guardar$/,
  abrir: async (p) => {
    await p.goto("/admin/care-net/bonos", { waitUntil: "load" }); await p.waitForTimeout(3000);
    const b = p.getByRole("button", { name: /^Nuevo bono$/ }).first();
    const n = await b.count(); log(`bonos · botón «Nuevo bono» presentes=${n} · botones con «Nuevo»=${await p.getByRole("button", { name: /Nuevo/ }).count()}`);
    if (!n) return false; await b.click({ timeout: 8000 });
    return espera(p, () => p.getByRole("dialog").first().isVisible(), 8000);
  },
};
const lego: Ctx = {
  scope: (p) => p.getByRole("dialog").first(),
  guardar: /Guardar cambios/,
  abrir: async (p) => {
    const sl = `lab-1634-${Date.now()}`;
    const r = await p.context().request.post("/api/trpc/legoPacks.create", { data: { json: { slug: sl, title: "[LAB] Pack 1634", category: "dia" } } });
    log(`lego · siembra legoPacks.create HTTP ${r.status()}`);
    await p.goto("/admin/productos/lego-packs", { waitUntil: "load" }); await p.waitForTimeout(3000);
    const b = p.getByRole("button", { name: /^Editar$/ }).first();
    const n = await b.count(); log(`lego · botones «Editar» presentes=${n}`);
    if (!n) return false; await b.click({ timeout: 8000 });
    return espera(p, () => p.getByRole("dialog").first().isVisible(), 8000);
  },
};

for (const status of [500, 403]) {
  test(`Rules getExtensionCatalog ${status}`, async ({ page }) => { await medir(page, "Rules", status, /^learning\.admin\.getExtensionCatalog$/, rules); });
  test(`Bonos spaCatalog ${status}`, async ({ page }) => { await medir(page, "Bonos", status, /^careNet\.spaCatalog$/, bonos); });
  test(`Lego legoPacks.get ${status}`, async ({ page }) => { await medir(page, "Lego.get", status, /^legoPacks\.get$/, lego); });
  test(`Lego legoPacks.calculatePrice ${status}`, async ({ page }) => { await medir(page, "Lego.calculatePrice", status, /^legoPacks\.calculatePrice$/, lego); });
}
