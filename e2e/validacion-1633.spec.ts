/**
 * Validación #1633 (laboratorio sintético, solo cifras). Fila sintética de learning.admin.pendingQuotes; falla SOLO quoteParticipants dentro del lote.
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off" });
test.setTimeout(120_000);
const log = (m: string) => console.log(`[M1633] ${m}`);

async function login(page: Page) { const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } }); expect(r.ok(), `login ${r.status()}`).toBeTruthy(); }

const ROW = { quoteId: 9001, quoteNumber: "P-LAB-9001", email: "lab@example.test", paidAt: new Date().toISOString(), seats: 3, participants: 0, needsTermsMinDays: null };
const ok = (json: unknown, meta?: unknown) => ({ result: { data: meta ? { json, meta } : { json } } });
const bad = (status: number) => ({ error: { json: { message: `lab ${status}`, code: status === 403 ? -32003 : -32603, data: { code: status === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR", httpStatus: status } } } });

type Modo = { status: number | null; reales: string[]; golpes: number; filas: number };
async function instalar(page: Page, modo: { v: "fallo500" | "fallo403" | "vacio" | "real" }) {
  const e: Modo = { status: null, reales: [], golpes: 0, filas: 0 };
  await page.route("**/api/trpc/**", async (rt: Route) => {
    const u = new URL(rt.request().url());
    const n = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    const iPend = n.indexOf("learning.admin.pendingQuotes");
    const iPart = n.indexOf("learning.admin.quoteParticipants");
    if (iPend < 0 && iPart < 0) return rt.continue();
    const batch = u.searchParams.has("batch");
    const real = await rt.fetch();
    let arr: any[] = [];
    try { arr = await real.json(); } catch { return rt.fulfill({ response: real }); }
    if (!batch) arr = [arr];
    if (iPend >= 0) { arr[iPend] = ok([ROW], { values: { "0.paidAt": ["Date"] } }); e.filas++; }
    if (iPart >= 0) {
      if (modo.v === "fallo500") { e.golpes++; arr[iPart] = bad(500); }
      else if (modo.v === "fallo403") { e.golpes++; arr[iPart] = bad(403); }
      else if (modo.v === "vacio") { e.golpes++; arr[iPart] = ok([]); }
      else { e.reales.push(String(real.status()) + (arr[iPart]?.error ? "/error" : "/ok")); }
    }
    const status = iPart >= 0 && (modo.v === "fallo500" || modo.v === "fallo403") ? 207 : 200;
    return rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(batch ? arr : arr[0]) });
  });
  return e;
}
async function espera(p: Page, f: () => Promise<boolean>, ms: number) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await f().catch(() => false)) return true; await p.waitForTimeout(250); } return false; }

async function cuenta(page: Page) {
  const sc = page.locator("[data-testid=participantes-9001]");
  return {
    montado: await sc.count(),
    panelError: await sc.locator("[role=alert]").count(),
    reintentar: await sc.getByRole("button", { name: /Reintentar/ }).count(),
    nombre: await sc.locator("input[aria-label*='ombre'], input[placeholder*='ombre']").count(),
    email: await sc.locator("input[aria-label*='mail' i], input[aria-label*='orreo' i], input[placeholder*='mail' i], input[placeholder*='orreo' i]").count(),
    anadir: await sc.getByRole("button", { name: /^Añadir|^Agregar/ }).count(),
    inputs: await sc.locator("input").count(),
  };
}
const fmt = (c: Awaited<ReturnType<typeof cuenta>>) => `montado=${c.montado} PanelError=${c.panelError} Reintentar=${c.reintentar} campoNombre=${c.nombre} campoEmail=${c.email} Añadir=${c.anadir} (inputs totales=${c.inputs})`;

const VISTAS = [
  { id: "1440-oscuro", w: 1440, h: 900, tema: "dark" },
  { id: "390-claro", w: 390, h: 844, tema: "light" },
];

for (const v of VISTAS) {
  for (const caso of [
    { id: "500", modo: "fallo500" as const },
    { id: "403", modo: "fallo403" as const },
    { id: "control", modo: "vacio" as const },
  ]) {
    test(`quoteParticipants ${caso.id} ${v.id}`, async ({ page }) => {
      const errs: string[] = [];
      page.on("pageerror", (x) => errs.push(String(x).slice(0, 120)));
      await page.setViewportSize({ width: v.w, height: v.h });
      await page.addInitScript((t) => { try { localStorage.setItem("nayade-admin-theme", t); } catch {} }, v.tema);
      await login(page);
      const modo = { v: caso.modo };
      const e = await instalar(page, modo);
      await page.goto("/admin/formacion", { waitUntil: "load" });
      const fila = await espera(page, async () => (await page.getByText("P-LAB-9001").count()) > 0, 25_000);
      if (!fila) { log(`${caso.id} ${v.id} · NO MEDIDO (fila sintética no apareció; filas interceptadas=${e.filas})`); test.skip(true, "sin fila"); }
      const btn = page.getByRole("button", { name: /P-LAB-9001/ }).first();
      if (!(await btn.count())) { log(`${caso.id} ${v.id} · NO MEDIDO (sin botón de plazas)`); test.skip(true, "sin botón"); }
      await btn.click({ timeout: 8000 });
      await espera(page, async () => (await page.locator("[data-testid=participantes-9001]").count()) > 0, 10_000);
      const esperado = caso.modo === "vacio" ? async () => (await cuenta(page)).nombre >= 1 : async () => (await cuenta(page)).reintentar >= 1;
      await espera(page, esperado, 25_000);
      await page.waitForTimeout(1500);
      const c1 = await cuenta(page);
      log(`${caso.id} ${v.id} · FASE 1 (${caso.modo}) · peticiones modificadas=${e.golpes} · ${fmt(c1)}`);
      let c2 = c1; let veredicto: boolean;
      if (caso.modo === "vacio") {
        veredicto = c1.montado === 1 && c1.panelError === 0 && c1.reintentar === 0 && c1.nombre >= 1 && c1.email >= 1 && c1.anadir >= 1;
      } else {
        modo.v = "real"; e.reales.length = 0;
        if (c1.reintentar >= 1) await page.locator("[data-testid=participantes-9001]").getByRole("button", { name: /Reintentar/ }).first().click({ timeout: 8000 }).catch((x) => log(`clic falló: ${String(x).slice(0, 80)}`));
        await espera(page, async () => (await cuenta(page)).reintentar === 0, 20_000);
        await page.waitForTimeout(1500);
        c2 = await cuenta(page);
        log(`${caso.id} ${v.id} · FASE 2 tras Reintentar · consulta real=${e.reales.join(",") || "ninguna"} · ${fmt(c2)}`);
        veredicto = c1.montado === 1 && c1.panelError === 1 && c1.reintentar === 1 && c1.nombre === 0 && c1.email === 0 && c1.anadir === 0 && c2.reintentar === 0 && c2.nombre >= 1 && c2.anadir >= 1;
      }
      log(`${caso.id} ${v.id} · pageerror=${errs.length} ${errs.join(" | ")}`);
      log(`${caso.id} ${v.id} · VEREDICTO ${veredicto && errs.length === 0 ? "PASA" : "FALLA"}`);
      expect(errs.length, "sin pageerror").toBe(0);
      expect(veredicto, "criterio").toBeTruthy();
    });
  }
}
