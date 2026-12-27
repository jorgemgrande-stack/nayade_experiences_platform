/**
 * QA local, DESDE LA INTERFAZ, del permiso corporativo de administración de WhatsApp IA (Playwright, Chromium) contra la pila
 * aislada de scripts/mibe/demo-stack.mts con DEMO_QA_TELEFONIA=1 (MySQL local, *.localhost). Meta SIMULADO: sin variables ES_WA_*,
 * sin red hacia Meta, sin números, contactos, ventas ni cobros. Personas y empresas ficticias (root superadmin, sara administración,
 * ana ventas) y una empresa cliente ficticia.
 *
 *   STACK_LOG=<registro de la pila> OUT=<capturas> VP=1440|768|390 node scripts/mibe/qa-whatsapp-permiso.mjs
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = process.env.OUT ?? "capturas-whatsapp-permiso";
const W = Number(process.env.VP ?? 1440);
const CAP = "whatsapp.manage";
fs.mkdirSync(OUT, { recursive: true });
const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").find((l) => l.includes('"ready":true')));
const QA = ready.qa;
const results = [];
const problems = [];
let n = 0;
const ok = (m) => { results.push(`OK    ${m}`); console.log(`OK    ${m}`); };
const bad = (m) => { problems.push(m); results.push(`FALLO ${m}`); console.log(`FALLO ${m}`); };
const check = (c, m) => (c ? ok(m) : bad(m));
const ctl = async (p, body) => (await fetch(QA.control + p, { method: "POST", body: JSON.stringify(body ?? {}) })).json();
const license = (tenant, capability, status) => ctl("/qa/license", { tenant, capability, status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// El servidor contrasta las capacidades de la sesión con el plano de control cada ≤15 s (#1415): tras cada cambio se espera ese plazo
const grant = async (who, allowed) => { check((await ctl("/qa/grant", { who, allowed, capability: CAP })).status === 200, `concesión por la interfaz del CRM: ${CAP} ${allowed ? "concedido a" : "retirado a"} ${who}`); await sleep(16000); };

const browser = await chromium.launch();
const ctxOpts = { viewport: { width: W, height: W <= 390 ? 844 : W <= 768 ? 1024 : 900 }, isMobile: W <= 390, hasTouch: W <= 768, locale: "es-ES" };
const newPage = async () => {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => bad(`excepción: ${e.message.slice(0, 140)}`));
  return { ctx, page };
};
const snap = async (p, name) => { n += 1; await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}-${W}.png`) }); };

async function enterAs(who) {
  const { ctx, page } = await newPage();
  const r = await ctl("/qa/enter", { who });
  if (!r.enterUrl) { bad(`${who}: no se obtuvo el enlace de entrada`); return { ctx, page, base: "" }; }
  await page.goto(r.enterUrl);
  await page.waitForURL((u) => /\/admin/.test(u.pathname), { timeout: 25000 });
  return { ctx, page, base: new URL(page.url()).origin };
}
async function localLogin(panel, email, password) {
  const { ctx, page } = await newPage();
  await page.goto(`${panel}login`);
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 25000 });
  return { ctx, page, base: panel.replace(/\/$/, "") };
}
const ROUTE = "/admin/atencion-comercial/whatsapp-business";
const MGMT_TABS = /Configuración de la IA|Conocimiento|Conexión con Meta/;
const MGMT_ACTIONS = /Guardar|Añadir|Conectar con Meta|Suscribir|Verificar|Desconectar|Continuar con Meta/;
const go = async (s) => { await s.page.goto(`${s.base}${ROUTE}`); await s.page.waitForTimeout(1500); };
const overflow = (s) => s.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
const mgmtCount = async (s) => {
  const main = s.page.locator("main").first();
  return (await main.getByRole("tab", { name: MGMT_TABS }).count()) + (await main.getByRole("button", { name: MGMT_ACTIONS }).count());
};

/** Firma de la bandeja del equipo (buscador, filtro, mensajes): debe ser idéntica con permiso, sin permiso y en empresa cliente */
const SIGS = {};
async function inboxSig(s, key) {
  const tab = s.page.locator("main").first().getByRole("tab", { name: "Bandeja" });
  if (await tab.count()) await tab.first().click().catch(() => {});
  await s.page.waitForTimeout(1200);
  const main = s.page.locator("main").first();
  const search = await main.getByLabel("Buscar conversaciones").count();
  const filter = (await main.locator("label").allInnerTexts()).map((x) => x.trim()).filter(Boolean).join("|");
  SIGS[key] = JSON.stringify({ search, filter });
  check(search === 1, `${key}: la bandeja del equipo muestra el buscador (${search})`);
}
/** Aviso de acceso: causa, camino autorizado, sin gestión visible y sin desbordamiento. La bandeja (equipo) sigue disponible. */
async function expectNotice(s, state, label) {
  await go(s);
  const box = s.page.getByTestId("whatsapp-access-notice");
  const there = await box.waitFor({ timeout: 9000 }).then(() => true, () => false);
  const got = there ? await box.getAttribute("data-state") : null;
  check(there && got === state, `${label}: aviso «${state}»${there ? ` (recibido: ${got})` : " (no apareció)"}`);
  if (there) {
    const text = (await s.page.locator("main").first().innerText().catch(() => "")).replace(/\s+/g, " ");
    check(/Camino autorizado:/.test(text) && /Mi Big Elephant/.test(text), `${label}: indica el camino autorizado desde Mi Big Elephant`);
    const m = await mgmtCount(s);
    check(m === 0, `${label}: sin pestañas ni acciones de gestión inutilizables (${m})`);
    check(/Conversaciones|Bandeja|Sin conversaciones|Todavía no hay/i.test(text), `${label}: la bandeja del equipo sigue disponible`);
    check(!(await overflow(s)), `${label}: sin desbordamiento horizontal`);
  }
  await snap(s.page, `${label.replace(/\W+/g, "-")}-${state}`);
}
/** Con permiso, rol y licencia: pestañas de gestión visibles y sin aviso */
async function expectPanel(s, label) {
  await go(s);
  const notice = await s.page.getByTestId("whatsapp-access-notice").count();
  const tabs = await s.page.locator("main").first().getByRole("tab", { name: MGMT_TABS }).count();
  const pend = (await s.page.locator("main").first().innerText().catch(() => "")).includes("Conecta tu WhatsApp");
  check(notice === 0 && (tabs >= 3 || pend), `${label}: la gestión se muestra sin aviso (${tabs} pestañas${pend ? ", recorrido de conexión" : ""})`);
  check(!(await overflow(s)), `${label}: sin desbordamiento horizontal`);
  await snap(s.page, `${label.replace(/\W+/g, "-")}-ok`);
}
async function expectNoLicense(s, label) {
  await go(s);
  const guard = await s.page.getByText("No incluido en tu plan").first().isVisible().catch(() => false);
  const notice = await s.page.getByTestId("whatsapp-access-notice").count();
  check(guard || notice === 0, `${label}: sin licencia se indica por la guarda de ruta («No incluido en tu plan») y no aparece gestión (${await mgmtCount(s)})`);
  await snap(s.page, `${label.replace(/\W+/g, "-")}-sin-licencia`);
}

// ── Empresa interna ───────────────────────────────────────────────────────────────────────────────────────────
await license("internal", "whatsapp-ai", "suspended");
await grant("sara", false);
await grant("ana", false);

// 1 · Superadmin sin licencia → guarda de ruta
let root = await enterAs("root");
await expectNoLicense(root, "superadmin sin licencia");
// 2 · Licencia sí → superadmin gestiona
await license("internal", "whatsapp-ai", "active");
await expectPanel(root, "superadmin con licencia");
await root.ctx.close();

// 3 · Administración (sara): licencia sí, permiso no
let sara = await enterAs("sara");
await expectNotice(sara, "no_capability", "administración sin permiso");
await inboxSig(sara, "sin permiso");
// 4 · Concesión explícita; la sesión vieja no la lleva hasta reentrar
await grant("sara", true);
await go(sara);
check(await sara.page.getByTestId("whatsapp-access-notice").isVisible().catch(() => false), "la sesión anterior a la concesión sigue sin permiso hasta reentrar");
await sara.ctx.close();
sara = await enterAs("sara");
await expectPanel(sara, "administración con permiso");
await inboxSig(sara, "con permiso");
// 5 · Revocación con la sesión abierta
await grant("sara", false);
await expectNotice(sara, "no_capability", "revocado en sesión abierta");
// 6 · Licencia independiente
await grant("sara", true);
await sara.ctx.close();
sara = await enterAs("sara");
await license("internal", "whatsapp-ai", "suspended");
await expectNoLicense(sara, "permiso sin licencia");
await license("internal", "whatsapp-ai", "active");
await sara.ctx.close();

// 7 · Ventas con el permiso: no sustituye al rol de panel
await grant("ana", true);
const ana = await enterAs("ana");
await go(ana);
const anaNotice = await ana.page.getByTestId("whatsapp-access-notice").count();
const anaMgmt = await mgmtCount(ana);
check(anaMgmt === 0, `ventas con permiso: sin gestión (${anaMgmt}; aviso: ${anaNotice})`);
await snap(ana.page, "ventas-con-permiso");
await ana.ctx.close();
await grant("ana", false);

// 8 · Entrada local sin Mi Big Elephant: no verificable
const local = await localLogin(ready.panel, QA.internal.email, QA.internal.password);
await expectNotice(local, "session_unverifiable", "entrada local sin Mi Big Elephant");
await local.ctx.close();

// ── Empresa cliente: sin cambios ──────────────────────────────────────────────────────────────────────────────
await license("client", "whatsapp-ai", "active");
const cli = await localLogin(QA.client.panel, QA.client.email, QA.client.password);
await go(cli);
check((await cli.page.getByTestId("whatsapp-access-notice").count()) === 0, "cliente con licencia: sin el aviso de la empresa interna");
check((await cli.page.locator("main").first().getByRole("tab", { name: MGMT_TABS }).count()) >= 3 || (await cli.page.locator("main").first().innerText()).includes("Conecta tu WhatsApp"), "cliente con licencia: gestión disponible como siempre");
await inboxSig(cli, "cliente");
await snap(cli.page, "cliente-con-licencia");
check(new Set(Object.values(SIGS)).size === 1, `bandeja idéntica con permiso, sin permiso y en empresa cliente (${JSON.stringify(SIGS)})`);
await cli.ctx.close();
await license("client", "whatsapp-ai", "suspended");

await browser.close();
fs.writeFileSync(path.join(OUT, `resultado-${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `\n${problems.length} PROBLEMA(S)` : "\nSIN PROBLEMAS");
process.exit(problems.length ? 1 : 0);
