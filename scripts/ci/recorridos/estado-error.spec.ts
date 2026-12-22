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
const casos: Array<{ id: string; ruta: string; proc: RegExp; abre?: (p: Page) => Promise<void>; zona?: (p: Page) => ReturnType<Page["locator"]>; recuperado: (p: Page) => Promise<boolean> }> = [
    { id: "Configuración · estado (#1600)", ruta: "/admin/configuracion/estado", proc: /listSystemSettings|setupWizard\.status/, recuperado: async (p) => !(await reintentar(p).isVisible().catch(() => false)) },
    { id: "Configuración · avanzado (#1600)", ruta: "/admin/configuracion/avanzado", proc: /listSystemSettings|featureFlags|flags|getEnv/i, recuperado: async (p) => !(await reintentar(p).isVisible().catch(() => false)) },
    { id: "Configuración · datos de empresa (#1600)", ruta: "/admin/configuracion", proc: /listSystemSettings/, recuperado: async (p) => !(await reintentar(p).isVisible().catch(() => false)) },
    { id: "CRM · detalle de solicitud (#1601)", ruta: "/admin/crm/leads", proc: /^crm\.leads\.get$/, abre: async (p) => { await p.getByText(A.lead!).first().click(); }, zona: (p) => p.getByRole("dialog"), recuperado: async (p) => (await p.getByRole("dialog").innerText().catch(() => "")).includes(A.lead!) },
    { id: "CRM · Anulaciones (lista) (#1601)", ruta: "/admin/crm/anulaciones", proc: /cancell|anulac/i, recuperado: async (p) => !(await reintentar(p).isVisible().catch(() => false)) },
  ];

for (const status of [500, 403]) for (const cs of casos) {
  test(`[estado-error] ${cs.id} · fallo ${status}`, async ({ browser }) => {
    test.setTimeout(90_000); test.skip(s.perfil !== "a", "solo perfil A");
    const r = new Recorrido("estado-error");
    const x = await sesion(browser, A, A.adminEmail, PW_A); exige(x.st, `login ${x.status}`);
    await r.paso(`${cs.id} · fallo ${status}`, "error visible con «Reintentar» (sin spinner eterno ni vacío engañoso); al reintentar con éxito se recupera", async () => {
      const c = await ctx(browser, x.st); const p = await c.newPage();
      const est = await fallar(p, cs.proc, status);
      await p.goto(`${A.origin}${cs.ruta}`, { waitUntil: "load" }).catch(() => {}); await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
      if (cs.abre) await cs.abre(p).catch(() => {});
      const vis = await espera(p, () => reintentar(p).isVisible(), 14_000);
      const zona = cs.zona ? await cs.zona(p).innerText().catch(() => "") : await p.locator("body").innerText().catch(() => "");
      const spinner = await p.locator("[role=status], .animate-spin").count().catch(() => 0);
      const real = `golpes al fallo=${est.golpes} · reintentar visible=${vis} · spinners=${spinner} · texto=«${zona.replace(/\s+/g, " ").slice(-140)}»`;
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
  new Recorrido("estado-error").nota("CRM · detalle/edición de presupuesto y de reserva, edición de solicitud", "error con Reintentar", "no medible: el laboratorio no siembra presupuestos ni reservas, y la edición exige abrir flujos sin datos sintéticos (lo cubre el test de contrato server/crmModalesEstadoError.test.ts)", "no-medible");
});
