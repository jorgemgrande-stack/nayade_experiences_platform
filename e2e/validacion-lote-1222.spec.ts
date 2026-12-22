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
  const abrir = async () => { await page.goto(c.ruta, { waitUntil: "load" }); await page.waitForTimeout(2500); if (c.previo) { const ok = await c.previo(page).catch(() => false); if (!ok) return false; await page.waitForTimeout(2500); } return true; };
  if (!(await abrir())) { note("NO MEDIDO", `no se pudo alcanzar el estado previo en el laboratorio (${c.id})`); test.skip(true, "inalcanzable"); }
  await page.waitForTimeout(2500);
  const base = { pasaron: est.pasaron, dinero: await dinero(page), reint: await page.getByRole("button", { name: /Reintentar/ }).count() };
  if (base.pasaron === 0) { note("NO MEDIDO", `la pantalla no llamó a ${c.proc} en el laboratorio (sin datos/capacidad/estado previo)`); test.skip(true, "sin llamada"); }
  est.activo = true;
  await page.reload({ waitUntil: "load" }); await page.waitForTimeout(2500); if (c.previo) await c.previo(page).catch(() => false);
  const vis = await espera(page, async () => (await page.getByRole("button", { name: /Reintentar/ }).count()) > base.reint, 20_000);
  const ex = c.extra ? await c.extra(page).catch((e) => `extra error ${String(e).slice(0, 50)}`) : "";
  note(`fallo ${status}`, `${c.id} · peticiones falladas=${est.golpes} · Reintentar nuevo visible=${vis} · botones de dinero habilitados base=${base.dinero} con fallo=${await dinero(page)} ${ex}`);
  expect(vis, "sin PanelError con Reintentar").toBeTruthy();
  est.activo = false; const antes = est.pasaron; await reint(page).click();
  const rec = await espera(page, async () => (await page.getByRole("button", { name: /Reintentar/ }).count()) <= base.reint, 15_000);
  note(`recuperación ${status}`, `recuperado=${rec} · peticiones tras reintentar=${est.pasaron - antes}`);
  expect(rec).toBeTruthy();
}

const tab = (re: RegExp) => async (p: Page) => { const t = p.getByRole("tab", { name: re }).first(); const b = (await t.count()) ? t : p.getByRole("button", { name: re }).first(); await b.click({ timeout: 4000 }); return true; };
const casos: Caso[] = [
  { id: "#1632 TpvBusiness consolidado (/admin/tpv/backoffice)", ruta: "/admin/tpv/backoffice", proc: /^tpv\.reports\.consolidated$/ },
  { id: "#1632 TpvBusiness supervisión", ruta: "/admin/tpv/backoffice", proc: /^tpv\.supervision$/ },
  { id: "#1632 TpvBusiness solicitudes de devolución", ruta: "/admin/tpv/backoffice", proc: /^tpv\.listReturnRequests$/ },
  { id: "#1632 TpvBusiness operadores de caja (/admin/tpv/cajas)", ruta: "/admin/tpv/cajas", proc: /^tpv\.registerOperators$/ },
  { id: "#1633 QuoteParticipants (/admin/formacion)", ruta: "/admin/formacion", proc: /^learning\.admin\.quoteParticipants$/ },
  { id: "#1634 learning Rules getExtensionCatalog", ruta: "/admin/formacion", proc: /^learning\.admin\.getExtensionCatalog$/, previo: tab(/reglas/i) },
  { id: "#1634 careNet Bonos spaCatalog (Guardar)", ruta: "/admin/care-net/bonos", proc: /^careNet\.spaCatalog$/, previo: async (p) => { await p.getByRole("button", { name: /nuevo|crear|añadir/i }).first().click({ timeout: 4000 }); return true; },
    extra: async (p) => `· «Guardar» disabled=${await p.getByRole("button", { name: /^Guardar$/ }).first().isDisabled().catch(() => "n/a")}` },
  { id: "#1634 LegoPacksManager legoPacks.get", ruta: "/admin/productos/lego-packs", proc: /^legoPacks\.get$/, previo: async (p) => { await p.locator("button[aria-label*='ditar'], button[title*='ditar'], button:has(svg.lucide-pencil)").first().click({ timeout: 4000 }); return true; } },
  { id: "#1634 LegoPacksManager legoPacks.calculatePrice", ruta: "/admin/productos/lego-packs", proc: /^legoPacks\.calculatePrice$/, previo: async (p) => { await p.locator("button[aria-label*='ditar'], button[title*='ditar'], button:has(svg.lucide-pencil)").first().click({ timeout: 4000 }); return true; } },
  { id: "#1631 PlanContractSection subscription.plan", ruta: "/admin/suscripcion", proc: /^subscription\.plan$/ },
  { id: "#1631 WithdrawalSection subscription.withdrawalStatus", ruta: "/admin/suscripcion", proc: /^subscription\.withdrawalStatus$/ },
  { id: "#1631 DomainServices domains.services", ruta: "/admin/configuracion/dominios", proc: /^domains\.services$/ },
];
for (const status of [500, 403]) for (const c of casos) test(`${c.id} · fallo ${status}`, async ({ page }) => { await medir(page, c, status); });

// ---- #1630 HotelReports: IVA del alojamiento
for (const status of [500, 403]) {
  test(`#1630 HotelReports IVA del alojamiento · adminGetPmsSettings falla ${status}`, async ({ page }) => {
    await login(page);
    const est = await fallar(page, /^hotel\.adminGetPmsSettings$/, status);
    est.activo = true;
    await page.goto("/admin/hotel/informes", { waitUntil: "load" });
    const card = page.locator("div").filter({ hasText: /IVA del alojamiento/ }).filter({ has: page.getByText("IVA del alojamiento") }).last();
    const vis = await espera(page, () => reint(page).isVisible(), 20_000);
    const campo = await page.getByLabel("Tipo (%)").count();
    const guardar = await page.getByRole("button", { name: /^Guardar$/ }).count();
    note(`fallo ${status}`, `peticiones falladas=${est.golpes} · Reintentar visible=${vis} · campo «Tipo (%)»=${campo} · «Guardar»=${guardar} · título IVA visible=${await card.count() > 0}`);
    if (est.golpes === 0) { note("NO MEDIDO", "la pantalla no llamó a adminGetPmsSettings"); test.skip(true, "sin llamada"); }
    expect(vis).toBeTruthy(); expect(campo).toBe(0); expect(guardar).toBe(0);
    est.activo = false; const a = est.pasaron; await reint(page).click();
    const rec = await espera(page, async () => (await page.getByLabel("Tipo (%)").count()) > 0, 15_000);
    note(`recuperación ${status}`, `campo aparece=${rec} · peticiones tras reintentar=${est.pasaron - a} · «Guardar» habilitado=${await page.getByRole("button", { name: /^Guardar$/ }).first().isEnabled().catch(() => "n/a")}`);
    expect(rec).toBeTruthy();
  });
}
test("#1630 HotelReports con PMS no instalado: sin tarjeta IVA", async ({ page }) => {
  await login(page);
  const est = await fallar(page, /^hotel\.adminGetPmsSettings$/, 403, "[module_not_installed] hotel_pms"); est.activo = true;
  await page.goto("/admin/hotel/informes", { waitUntil: "load" }); await page.waitForTimeout(4000);
  const t = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  note("PMS no instalado (403 simulado)", `peticiones=${est.golpes} · «IVA del alojamiento» visible=${/IVA del alojamiento/.test(t)} · Reintentar visible=${await reint(page).isVisible().catch(() => false)} · campo=${await page.getByLabel("Tipo (%)").count()}`);
  if (est.golpes === 0) { note("NO MEDIDO", "sin llamada a adminGetPmsSettings"); test.skip(true, "sin llamada"); }
  expect(/IVA del alojamiento/.test(t)).toBeFalsy();
});

// ---- #1629 contraste en oscuro (1440)
async function oscuro(page: Page) {
  await page.goto("/admin", { waitUntil: "load" }); await page.waitForTimeout(2000);
  if (!(await page.evaluate(() => document.documentElement.classList.contains("dark")))) { await page.getByRole("button", { name: /modo oscuro/i }).first().click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(800); }
  return page.evaluate(() => document.documentElement.classList.contains("dark"));
}
const contraste = (page: Page, kind: string) => page.evaluate((k) => {
  const cv = document.createElement("canvas"); cv.width = cv.height = 1; const cx = cv.getContext("2d", { willReadFrequently: true })!;
  const rgba = (c: string) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lum = (r: number, g: number, b: number) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const els = Array.from(document.querySelectorAll("span, div, td, a")).filter((e) => e.children.length === 0 && (e as HTMLElement).offsetParent !== null).filter((e) => {
    const t = (e.textContent || "").trim();
    if (k === "borrador") return t === "Borrador";
    if (k === "contador") return e.classList.contains("tabular-nums") && /^\d+$/.test(t) && e.className.includes("rounded-full");
    if (k === "actividades") return /^\(.*\)?$/.test(t) && t.length < 12;
    if (k === "separador") return t === "·" || t === "—";
    return false;
  });
  const out: number[] = [];
  for (const e of els) {
    const cs = getComputedStyle(e); const fg = rgba(cs.color); let op = 1; const chain: Element[] = [];
    for (let n: Element | null = e; n; n = n.parentElement) { chain.push(n); op *= parseFloat(getComputedStyle(n).opacity || "1"); }
    let bg = [255, 255, 255];
    for (const n of chain.reverse()) { const b = rgba(getComputedStyle(n).backgroundColor); if (b[3] > 0) bg = bg.map((v, i) => b[i] * b[3] + v * (1 - b[3])); }
    const a = fg[3] * op; const f = [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a));
    const l1 = lum(f[0], f[1], f[2]), l2 = lum(bg[0], bg[1], bg[2]); out.push(+(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05))).toFixed(2));
  }
  return out;
}, kind);
const rutasContraste: { id: string; ruta: string; kind: string }[] = [
  { id: "«Borrador» en presupuestos", ruta: "/admin/crm?tab=quotes", kind: "borrador" },
  { id: "contadores Restaurant-net sala", ruta: "/admin/restaurant-net/sala", kind: "contador" },
  { id: "contadores Restaurant-net carta", ruta: "/admin/restaurant-net/carta", kind: "contador" },
  { id: "actividades «(»", ruta: "/admin/operaciones/actividades", kind: "actividades" },
  { id: "separadores personal/nominas", ruta: "/admin/personal/nominas", kind: "separador" },
  { id: "separadores personal/bonus", ruta: "/admin/personal/bonus", kind: "separador" },
  { id: "separadores personal/fiscal", ruta: "/admin/personal/fiscal", kind: "separador" },
  { id: "separadores personal/empleados", ruta: "/admin/personal/empleados", kind: "separador" },
  { id: "separadores personal/empleados/1", ruta: "/admin/personal/empleados/1", kind: "separador" },
  { id: "separadores personal/remesas", ruta: "/admin/personal/remesas", kind: "separador" },
  { id: "separadores personal/remesas/1", ruta: "/admin/personal/remesas/1", kind: "separador" },
];
for (const r of rutasContraste) test(`#1629 contraste oscuro 1440 · ${r.id}`, async ({ page }) => {
  await login(page);
  if (!(await oscuro(page))) { note("NO MEDIDO", "no se pudo activar el modo oscuro"); test.skip(true, "sin oscuro"); }
  await page.goto(r.ruta, { waitUntil: "load" }); await page.waitForTimeout(4000);
  const v = await contraste(page, r.kind);
  note("contraste", `${r.ruta} · elementos medidos=${v.length} · mínimo=${v.length ? Math.min(...v) : "n/a"} · valores=${v.slice(0, 8).join(",")}`);
  if (!v.length) { note("NO MEDIDO", "no hay elementos de ese tipo con contenido real en el laboratorio"); test.skip(true, "sin elementos"); }
  expect(Math.min(...v), "contraste < 4.5").toBeGreaterThanOrEqual(4.5);
});

// ---- #1628 CLS de portada
async function cls(page: Page, ruta: string) {
  await page.addInitScript(() => { (window as any).__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) (window as any).__cls += e.value; }).observe({ type: "layout-shift", buffered: true }); });
  await page.goto(ruta, { waitUntil: "load" }); await page.waitForTimeout(4000);
  return page.evaluate(() => ({ cls: +((window as any).__cls as number).toFixed(4), centrada: !!document.querySelector("[data-hero-overlay]"), acabado: document.querySelector("main")?.getAttribute("data-finish") ?? "ninguno", h1: document.querySelectorAll("h1").length }));
}
for (const ancho of [390, 1440]) for (const ruta of ["/", "/contacto"]) test(`#1628 CLS portada ${ruta} · ${ancho}px`, async ({ page }) => {
  await page.setViewportSize({ width: ancho, height: 900 });
  const r = await cls(page, ruta);
  note("CLS", `${ruta} ${ancho}px · CLS=${r.cls} · data-hero-overlay=${r.centrada} · acabado=${r.acabado} · h1=${r.h1}`);
  expect(r.cls, "CLS > 0.1").toBeLessThanOrEqual(0.1);
});
