/**
 * DIAGNÓSTICO (solo lectura) del «/admin en blanco» visto en Quantum Soulrise, sobre la empresa A de LABORATORIO.
 * Cada caso inyecta una condición (addInitScript / page.route) ANTES de navegar a /admin con sesión válida y registra
 * en annotations: «renderiza» / «BLANCO» / «spinner infinito» / «error visible» / «login», con el texto observado.
 * El diagnóstico NO hace fallar: solo falla un pageerror inesperado (distinto del provocado).
 */
import { test, expect, type Page, type Route } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "off" });
test.setTimeout(150_000);

test.afterEach(async ({}, info) => {
  for (const a of info.annotations) console.log(`[ANOTACION] ${info.title.slice(0, 30)} | ${a.type}: ${a.description}`);
});
const note = (type: string, description: string) => test.info().annotations.push({ type, description });

async function login(page: Page) {
  const r = await page.context().request.post("/api/auth/login", { data: { email: EMAIL, password: PASS } });
  expect(r.ok(), `login HTTP ${r.status()}`).toBeTruthy();
}
const text = async (page: Page) => (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").trim();

/** Clasifica lo que ve el usuario. */
async function classify(page: Page): Promise<{ verdict: string; text: string; url: string }> {
  const t = await text(page);
  const url = new URL(page.url()).pathname + new URL(page.url()).search;
  const spinner = await page.locator('.animate-spin, [role="status"], [aria-busy="true"]').first().isVisible().catch(() => false);
  const navLinks = await page.locator("nav a, aside a").count();
  let verdict: string;
  if (/\/login/.test(url)) verdict = "login";
  else if (/no se ha(n)? podido|error|reintentar|algo sali/i.test(t) && t.length > 20) verdict = navLinks > 3 ? "renderiza (con error visible)" : "error visible";
  else if (navLinks > 3 && t.length > 120) verdict = "renderiza";
  else if (spinner || /cargando/i.test(t)) verdict = "spinner infinito";
  else if (t.length < 30) verdict = "BLANCO";
  else verdict = "renderiza (poco contenido)";
  return { verdict, text: t.slice(0, 240), url };
}

function collect(page: Page, provoked: RegExp) {
  const unexpected: string[] = [], all: string[] = [], cons: string[] = [];
  page.on("pageerror", (e) => { const s = String(e).slice(0, 200); all.push(s); if (!provoked.test(s)) unexpected.push(s); });
  page.on("console", (m) => { if (m.type() === "error") cons.push(m.text().slice(0, 140)); });
  return { unexpected, all, cons };
}
function report(tag: string, c: { verdict: string; text: string; url: string }, e: { all: string[]; cons: string[] }) {
  note(`${tag}: ${c.verdict}`, `URL ${c.url} · texto: «${c.text}» · pageerror: ${e.all.join(" | ") || "ninguno"} · console.error: ${e.cons.slice(0, 4).join(" | ") || "ninguno"}`);
}

/** Sustituye la respuesta de procedimientos tRPC concretos (por lote o suelta). */
async function failProcs(page: Page, match: RegExp, status: number, code: string, delayMs = 0) {
  const hit: string[] = [];
  await page.route("**/api/trpc/**", async (route: Route) => {
    const u = new URL(route.request().url());
    const procs = decodeURIComponent(u.pathname.split("/api/trpc/")[1] ?? "").split(",");
    const idx = procs.map((p, i) => (match.test(p) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return route.continue();
    hit.push(...idx.map((i) => procs[i]));
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (!status) return route.continue();
    const err = { error: { json: { message: `Fallo provocado ${status}`, code: -32603, data: { code, httpStatus: status, path: procs[idx[0]] } } } };
    const batch = u.searchParams.get("batch") === "1" || procs.length > 1;
    if (!batch) return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(err) });
    const real = await route.fetch();
    let arr: unknown[] = [];
    try { arr = await real.json(); } catch { return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(procs.map(() => err)) }); }
    for (const i of idx) arr[i] = err;
    return route.fulfill({ status: 207, contentType: "application/json", body: JSON.stringify(arr) });
  });
  return hit;
}

async function open(page: Page) {
  await page.goto("/admin", { waitUntil: "domcontentloaded" });
}

test.describe("Diagnóstico /admin en blanco (laboratorio, solo lectura)", () => {
  test("a) localStorage.setItem lanza QuotaExceeded", async ({ page }) => {
    await login(page);
    const e = collect(page, /quota|storage|setItem/i);
    await page.addInitScript(() => {
      Storage.prototype.setItem = function () { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); };
    });
    await open(page);
    await page.waitForTimeout(8000);
    const c = await classify(page);
    report("a) setItem lanza", c, e);
    expect(e.unexpected, e.unexpected.join("|")).toEqual([]);
  });

  test("b) acceso a localStorage bloqueado (SecurityError)", async ({ page }) => {
    await login(page);
    const e = collect(page, /security|denied|storage/i);
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); }, configurable: true });
    });
    await open(page);
    await page.waitForTimeout(8000);
    const c = await classify(page);
    report("b) localStorage bloqueado", c, e);
    expect(e.unexpected, e.unexpected.join("|")).toEqual([]);
  });

  test("c) auth.me tarda 40 s: indicador de carga visible, no lienzo vacío", async ({ page }) => {
    await login(page);
    const e = collect(page, /$^/);
    const hit = await failProcs(page, /^auth\.me$/, 0, "", 40_000);
    await open(page);
    await page.waitForTimeout(6000);
    const durante = await classify(page);
    report("c) a los 6 s (auth.me pendiente)", durante, e);
    const spin = await page.locator('.animate-spin, [role="status"], [aria-busy="true"], svg.lucide-loader-2').first().isVisible().catch(() => false);
    note("c) indicador de carga visible a los 6 s", String(spin));
    await page.waitForTimeout(40_000);
    const despues = await classify(page);
    report("c) tras resolverse (46 s)", despues, e);
    note("c) peticiones retrasadas", hit.join(", ") || "ninguna auth.me interceptada (¿otro nombre de procedimiento?)");
    expect(e.unexpected, e.unexpected.join("|")).toEqual([]);
  });

  test("d) subscription.overview / capabilities devuelve 500: mensaje de error y no lienzo vacío", async ({ page }) => {
    await login(page);
    const e = collect(page, /$^/);
    const hit = await failProcs(page, /subscription\.overview|capabilit/i, 500, "INTERNAL_SERVER_ERROR");
    await open(page);
    await page.waitForTimeout(10_000);
    const c = await classify(page);
    report("d) 500 en suscripción/capacidades", c, e);
    note("d) procedimientos interceptados", [...new Set(hit)].join(", ") || "ninguno (el panel no los pide en /admin)");
    expect(e.unexpected, e.unexpected.join("|")).toEqual([]);
  });

  test("e) auth.me devuelve 401: redirección a login, ¿con ruta de retorno?", async ({ page }) => {
    await login(page);
    const e = collect(page, /$^/);
    const hit = await failProcs(page, /^auth\.me$/, 401, "UNAUTHORIZED");
    await page.goto("/admin/crm/clientes", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(10_000);
    const c = await classify(page);
    report("e) 401 en auth.me desde /admin/crm/clientes", c, e);
    const full = new URL(page.url());
    note("e) ruta de retorno", /crm\/clientes/.test(decodeURIComponent(full.search + full.hash)) ? `conservada en ${full.search}${full.hash}` : `PERDIDA (URL final ${full.pathname}${full.search})`);
    note("e) peticiones interceptadas", hit.join(", ") || "ninguna");
    expect(e.unexpected, e.unexpected.join("|")).toEqual([]);
  });
});
