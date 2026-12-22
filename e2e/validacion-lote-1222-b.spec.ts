/**
 * Validación agrupada del lote 22/12 (laboratorio sintético). Solo códigos HTTP, contadores y texto de UI en annotations.
 * Estado de error: fallo 500/403 simulado en lecturas tRPC, «Reintentar» y recuperación. Lo no alcanzable = NO MEDIDO con motivo.
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off", viewport: { width: 1440, height: 900 } });
test.setTimeout(120_000);
test.afterEach(async ({}, info) => { for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 70)} | ${a.type}: ${a.description}`); });
const note = (t: string, d: string) => test.info().annotations.push({ type: t, description: d });

async function login(page: Page) {
  const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  expect(r.ok(), `login HTTP ${r.status()}`).toBeTruthy();
}
const err = (s: number, m: string) => ({ error: { json: { message: m, code: s === 403 ? -32003 : -32603, data: { code: s === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: s } } } });
async function fallar(page: Page, proc: RegExp, status: number, msg = "lab") {
  const est = { activo: false, golpes: 0, pasaron: 0 };
  await page.route("**/api/trpc/**", (rt: Route) => {
    const u = new URL(rt.request().url());
    const n = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    if (!n.some((x) => proc.test(x))) return rt.continue();
    if (!est.activo) { est.pasaron++; return rt.continue(); }
    est.golpes++;
    const e = err(status, `${msg} ${status}`);
    return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(u.searchParams.has("batch") ? n.map(() => e) : e) });
  });
  return est;
}
async function espera(p: Page, f: () => Promise<boolean>, ms: number) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await f().catch(() => false)) return true; await p.waitForTimeout(250); } return false; }
const reint = (p: Page) => p.getByRole("button", { name: /Reintentar/ }).first();
const dinero = (p: Page) => p.getByRole("button", { name: /devol|reembols|cobrar|cerrar caja|entrada|salida|guardar|añadir/i }).evaluateAll((els) => els.filter((e) => !(e as HTMLButtonElement).disabled).length).catch(() => -1);

type Caso = { id: string; ruta: string; proc: RegExp; previo?: (p: Page) => Promise<boolean>; extra?: (p: Page) => Promise<string> };
async function medir(page: Page, c: Caso, status: number) {
  await login(page);
  const est = await fallar(page, c.proc, status);
  const baseSt: string[] = [];
  page.on("response", (r) => { if (!est.activo && r.url().includes("/api/trpc/") && c.proc.test(decodeURIComponent(new URL(r.url()).pathname.split("/api/trpc/")[1] ?? "").split(",")[0] ?? "")) baseSt.push(String(r.status())); });
  const abrir = async () => { await page.goto(c.ruta, { waitUntil: "load" }); await page.waitForTimeout(2500); if (c.previo) { const ok = await c.previo(page).catch(() => false); if (!ok) return false; await page.waitForTimeout(2500); } return true; };
  if (!(await abrir())) { note("NO MEDIDO", `no se pudo alcanzar el estado previo en el laboratorio (${c.id})`); test.skip(true, "inalcanzable"); }
  await page.waitForTimeout(2500);
  const base = { pasaron: est.pasaron, dinero: await dinero(page), reint: await page.getByRole("button", { name: /Reintentar/ }).count() };
  if (base.pasaron === 0) { note("NO MEDIDO", `la pantalla no llamó a ${c.proc} en el laboratorio (sin datos/capacidad/estado previo)`); test.skip(true, "sin llamada"); }
  note(`referencia sin fallo ${status}`, `HTTP reales de la lectura sin fallo=${baseSt.join(",") || "ninguno"} · Reintentar presentes=${base.reint}`);
  est.activo = true;
  await page.reload({ waitUntil: "load" }); await page.waitForTimeout(2500); if (c.previo) await c.previo(page).catch(() => false);
  const vis = await espera(page, async () => (await page.getByRole("button", { name: /Reintentar/ }).count()) > base.reint, 20_000);
  const ex = c.extra ? await c.extra(page).catch((e) => `extra error ${String(e).slice(0, 50)}`) : "";
  note(`fallo ${status}`, `${c.id} · peticiones falladas=${est.golpes} · Reintentar nuevo visible=${vis} · botones de dinero habilitados base=${base.dinero} con fallo=${await dinero(page)} ${ex}`);
  expect(vis, "sin PanelError con Reintentar").toBeTruthy();
  est.activo = false; const antes = est.pasaron;
  const estados: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/api/trpc/") && c.proc.test(decodeURIComponent(new URL(r.url()).pathname.split("/api/trpc/")[1] ?? "").split(",")[0] ?? "")) estados.push(String(r.status())); });
  const dlg = page.getByRole("dialog").first();
  const rb = (await dlg.isVisible().catch(() => false)) ? dlg.getByRole("button", { name: /Reintentar/ }).first() : reint(page);
  await rb.click({ timeout: 8000, force: true });
  const rec = await espera(page, async () => (await page.getByRole("button", { name: /Reintentar/ }).count()) <= base.reint, 15_000);
  await page.waitForTimeout(1500);
  note(`recuperación ${status}`, `recuperado=${rec} · peticiones tras reintentar=${est.pasaron - antes} · HTTP reales tras reintentar=${estados.join(",") || "ninguno"} · Reintentar restantes=${await page.getByRole("button", { name: /Reintentar/ }).count()} (base ${base.reint}) · «Guardar» disabled=${await page.getByRole("button", { name: /^Guardar$/ }).first().isDisabled().catch(() => "n/a")}`);
  expect(rec).toBeTruthy();
}

const tab = (re: RegExp) => async (p: Page) => { const t = p.getByRole("tab", { name: re }).first(); const b = (await t.count()) ? t : p.getByRole("button", { name: re }).first(); await b.click({ timeout: 4000 }); return true; };
const casos: Caso[] = [
  { id: "#1632 TpvBusiness supervisión", ruta: "/admin/tpv/backoffice", proc: /^tpv\.supervision$/ },
  { id: "#1632 TpvBusiness solicitudes de devolución", ruta: "/admin/tpv/backoffice", proc: /^tpv\.listReturnRequests$/ },
  { id: "#1632 TpvBusiness operadores de caja (/admin/tpv/cajas)", ruta: "/admin/tpv/cajas", proc: /^tpv\.registerOperators$/ },
  { id: "#1634 careNet Bonos spaCatalog (Guardar)", ruta: "/admin/care-net/bonos", proc: /^careNet\.spaCatalog$/, previo: async (p) => { await p.getByRole("button", { name: /nuevo|crear|añadir/i }).first().click({ timeout: 4000 }); return true; },
    extra: async (p) => `· «Guardar» disabled=${await p.getByRole("button", { name: /^Guardar$/ }).first().isDisabled().catch(() => "n/a")}` },
];
for (const status of [500, 403]) for (const c of casos) test(`${c.id} · fallo ${status}`, async ({ page }) => { await medir(page, c, status); });
