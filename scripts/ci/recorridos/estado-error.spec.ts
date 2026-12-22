/**
 * [estado-error] Fallo simulado de consultas (500 y 403 con cuerpo tRPC válido) en Configuración (#1600) y modales/Anulaciones de CRM (#1601):
 * debe verse un error con «Reintentar» (no spinner eterno, no modal en blanco, no lista vacía) y, al quitar el fallo y reintentar, recuperarse.
 * Perfil A (administrador). Los pasos registran lo REAL; no medibles quedan anotados.
 */
import { test, type Page } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, exige, PW_A } from "./helpers";

const err = (status: number) => ({ error: { json: { message: status === 403 ? "lab 403" : "lab 500", code: status === 403 ? -32003 : -32603, data: { code: status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: status } } } });
/** Hace fallar las llamadas tRPC cuyo nombre case con `proc` (también dentro de lotes: se falla el lote entero). Devuelve el interruptor. */
async function fallar(p: Page, proc: RegExp, status: number) {
  const est = { activo: true, golpes: 0 };
  await p.route("**/api/trpc/**", (rt) => {
    const u = new URL(rt.request().url()); const nombres = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    if (!est.activo || !nombres.some((n) => proc.test(n))) return rt.continue();
    est.golpes++; const batch = u.searchParams.has("batch");
    return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(batch ? nombres.map(() => err(status)) : err(status)) });
  });
  return est;
}
const reintentar = (p: Page) => p.getByRole("button", { name: /reintentar|retry/i }).first();
async function espera(p: Page, f: () => Promise<boolean>, ms: number) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await f().catch(() => false)) return true; await p.waitForTimeout(250); } return false; }

const s = pila(); const A = s.companies[0];
const abrirFila = (texto: string) => async (p: Page) => {
  const fila = p.getByText(texto).first(); await fila.waitFor({ state: "visible", timeout: 10_000 }); await fila.click({ timeout: 5000 });
  if (await p.getByRole("dialog").first().waitFor({ state: "visible", timeout: 4000 }).then(() => true, () => false)) return "modal con clic en la fila";
  // Sin modal con el clic: botón «Ver ficha» / «Ver» de la fila
  const fl = p.locator("tr, [role=row], li").filter({ hasText: texto }).last();
  await fl.getByRole("button", { name: /ver ficha|ver detalle|^ver$|abrir/i }).first().click({ timeout: 4000 }).catch(() => fl.getByRole("link", { name: /ver ficha|ver/i }).first().click({ timeout: 4000 }));
  await p.getByRole("dialog").first().waitFor({ state: "visible", timeout: 5000 });
  return "modal con «Ver ficha»";
};
const dialogo = (p: Page) => p.getByRole("dialog").first();
const sinReint = async (p: Page) => !(await reintentar(p).isVisible().catch(() => false));
type Caso = { id: string; perfil?: string; ruta: string; proc: RegExp; abre?: (p: Page) => Promise<void>; zona?: (p: Page) => ReturnType<Page["locator"]>; recuperado: (p: Page) => Promise<boolean> };
const casos: Caso[] = [
  { id: "Configuración · estado (#1600)", ruta: "/admin/configuracion/estado", proc: /listSystemSettings|setupWizard\.status/, recuperado: sinReint },
  { id: "Configuración · avanzado (#1600)", ruta: "/admin/configuracion/avanzado", proc: /listSystemSettings|featureFlags|flags|getEnv/i, recuperado: sinReint },
  { id: "Configuración · datos de empresa /sitio (#1600)", perfil: "limitada", ruta: "/admin/configuracion/sitio", proc: /listSystemSettings/, recuperado: sinReint },
  { id: "CRM · ficha de solicitud (#1601)", ruta: "/admin/crm?tab=leads", proc: /^crm\.leads\.get$/, abre: abrirFila(A.lead ?? "Solicitud exclusiva A"), zona: dialogo, recuperado: sinReint },
  { id: "CRM · ficha de presupuesto (#1601)", ruta: "/admin/crm?tab=quotes", proc: /^crm\.quotes\.get$/, abre: abrirFila("[LAB] Presupuesto de ejemplo"), zona: dialogo, recuperado: sinReint },
  { id: "CRM · ficha de reserva (#1601)", ruta: "/admin/crm?tab=reservations", proc: /^crm\.reservations\.get$/, abre: abrirFila("[LAB] Cliente venta 1"), zona: dialogo, recuperado: sinReint },
  { id: "CRM · ficha de anulación (#1601)", ruta: "/admin/crm?tab=anulaciones", proc: /^cancellations\.getRequest$/, abre: abrirFila("[LAB] Cliente anulación"), zona: dialogo, recuperado: sinReint },
  { id: "CRM · lista de Anulaciones (#1601)", ruta: "/admin/crm?tab=anulaciones", proc: /^cancellations\.(?!getRequest$)(list|getRequests|listRequests|getStats|stats)/, recuperado: sinReint },
];

for (const status of [500, 403]) for (const cs of casos) {
  test(`[estado-error] ${cs.id} · fallo ${status}`, async ({ browser }) => {
    test.setTimeout(70_000); test.skip(s.perfil !== (cs.perfil ?? "a"), "perfil del caso");
    const r = new Recorrido("estado-error");
    const x = await sesion(browser, A, A.adminEmail, PW_A); exige(x.st, `login ${x.status}`);
    await r.paso(`${cs.id} · fallo ${status}`, "error visible con «Reintentar» (sin spinner eterno ni vacío engañoso); al reintentar con éxito se recupera", async () => {
      const c = await ctx(browser, x.st); const p = await c.newPage();
      const est = await fallar(p, cs.proc, status);
      await p.goto(`${A.origin}${cs.ruta}`, { waitUntil: "load" }).catch(() => {}); await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
      const abrio = cs.abre ? await cs.abre(p).catch((e) => `NO ABRE: ${String(e).split("\n")[0].slice(0, 110)}`) : "n/a";
      const vis = await espera(p, () => reintentar(p).isVisible(), 9_000);
      const zona = cs.zona ? await cs.zona(p).innerText({ timeout: 2000 }).catch(async () => "(sin diálogo) " + (await p.locator("body").innerText({ timeout: 2000 }).catch(() => ""))) : await p.locator("body").innerText({ timeout: 2000 }).catch(() => "");
      const spinner = await p.locator("[role=status], .animate-spin").count().catch(() => 0);
      const real = `apertura=${abrio} · golpes al fallo=${est.golpes} · reintentar visible=${vis} · spinners=${spinner} · texto=«${zona.replace(/\s+/g, " ").slice(-140)}»`;
      if (est.golpes === 0) { await c.close(); return `NO MEDIBLE: la pantalla no llamó a ${cs.proc} (ruta inexistente o sin datos) · ${real}`; }
      exige(vis, `sin «Reintentar» · ${real}`);
      est.activo = false; await reintentar(p).click(); const rec = await espera(p, () => cs.recuperado(p), 12_000);
      await c.close(); exige(rec, `no se recupera tras reintentar · ${real}`); return `${real} · recuperado=true`;
    });
    r.cerrar();
  });
}
test("[estado-error] nota de cobertura", async () => {
  test.skip(s.perfil !== "a", "solo perfil A");
  new Recorrido("estado-error").nota("CRM · edición de solicitud y de presupuesto (LeadEditModal/QuoteEditModal)", "error con Reintentar", "no medible en esta tanda: la edición exige abrir el flujo de edición de cada ficha; lo cubre el test de contrato server/crmModalesEstadoError.test.ts", "no-medible");
});
