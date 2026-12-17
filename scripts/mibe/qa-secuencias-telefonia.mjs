/**
 * QA local de la COMBINACIÓN de las dos cadenas de telefonía (permisos #1415→#1417→#1420 + consumo #1383→#1394→#1395) con la pila
 * aislada de scripts/mibe/demo-stack.mts arrancada con DEMO_QA_TELEFONIA=1 y DEMO_QA_EMPRESAS=1 a la vez (Zadarma SIMULADO, MySQL
 * local propio, personas y empresas ficticias). Recorrido: gestor (permiso concedido), operador de equipo (ventas) y administración
 * sin permiso en la empresa interna, más dos empresas de QA (qauno, qados) y la empresa cliente de permisos. Sin llamadas, SMS,
 * números, ventas ni cambios reales.
 *
 *   STACK_LOG=<registro de la pila> OUT=<capturas> VP=1440|768|390 node scripts/mibe/qa-secuencias-telefonia.mjs
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = process.env.OUT ?? "capturas-secuencias";
const W = Number(process.env.VP ?? 1440);
fs.mkdirSync(OUT, { recursive: true });
const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").filter((l) => l.startsWith('{"ready"')).pop());
const QA = ready.qa;
const EMP = ready.qaEmpresas;
if (!QA || !EMP) { console.error("Requiere la pila con DEMO_QA_TELEFONIA=1 y DEMO_QA_EMPRESAS=1 sobre el árbol COMBINADO de ambas cadenas (qa y qaEmpresas)."); process.exit(2); }
const results = [], problems = [];
let n = 0;
const ok = (m) => { results.push(`OK    ${m}`); console.log(`OK    ${m}`); };
const bad = (m) => { problems.push(m); results.push(`FALLO ${m}`); console.log(`FALLO ${m}`); };
const check = (c, m) => (c ? ok(m) : bad(m));
const ctl = async (p, body) => (await fetch(QA.control + p, { method: "POST", body: JSON.stringify(body ?? {}) })).json();
const license = (tenant, capability, status) => ctl("/qa/license", { tenant, capability, status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const grant = async (who, allowed) => { check((await ctl("/qa/grant", { who, allowed, capability: "telephony.manage" })).status === 200, `concesión por la interfaz del CRM: telephony.manage ${allowed ? "concedido a" : "retirado a"} ${who}`); await sleep(16000); };

// Coexistencia de fixtures: los dos grupos de QA conviven en la misma pila
check(!!QA?.control && !!QA?.client && !!QA?.internal, "fixtures de permisos presentes (qa: control, cliente, interno)");
check(Array.isArray(EMP) && EMP.length === 2 && EMP.every((e) => e.panel && e.password), `fixtures de dos empresas presentes (qaEmpresas: ${EMP?.map((e) => e.tenantId).join(", ")})`);
check(!EMP.some((e) => e.tenantId === QA.client.tenantId), "los identificadores de ambos grupos no se pisan");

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
const CONSUMO = "/admin/atencion-comercial/telefonia/consumo";
const go = async (s, r) => { await s.page.goto(`${s.base}${r}`); await s.page.waitForTimeout(1500); };
// Desde el navegador (el DNS *.localhost lo resuelve Chromium, no Node), con la sesión de la persona
const rpc = (s, proc, mutation) => s.page.evaluate(async ([p, m]) => {
  const r = m ? await fetch("/api/trpc/" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: {} }) }) : await fetch("/api/trpc/" + p);
  return { status: r.status, body: await r.text() };
}, [proc, !!mutation]);
const denied = (r) => r.status === 403 && /TELEPHONY_CAPABILITY_REQUIRED/.test(r.body);

await license("internal", "phone", "active");
await license("client", "phone", "active");
await grant("sara", false);
await grant("ana", false);

// 1 · Operador de equipo (ventas): sin permiso, la pantalla de consumo no se monta y el servidor rechaza consumo, revisión y resolución
const ana = await enterAs("ana");
await go(ana, CONSUMO);
check(await ana.page.getByTestId("telephony-access-notice").isVisible().catch(() => false), "equipo (ventas): la ruta de consumo muestra el aviso de acceso");
check((await ana.page.getByTestId("usage-registered").count()) === 0, "equipo (ventas): no se monta ninguna cifra de consumo");
for (const [p, m] of [["zadarma.usageConflicts", false], ["zadarma.usageReport", false], ["zadarma.usageReviews", false], ["zadarma.usageResolve", true]]) {
  const r = await rpc(ana, p, m);
  check(denied(r) || r.status === 403, `equipo (ventas): ${p} denegado (${r.status})`);
}
// Operaciones de equipo siguen sin pasar por este permiso (no devuelven TELEPHONY_CAPABILITY_REQUIRED)
const calls = await rpc(ana, "zadarma.calls", false);
check(!/TELEPHONY_CAPABILITY_REQUIRED/.test(calls.body), `equipo (ventas): zadarma.calls no lo frena este permiso (${calls.status})`);
await snap(ana.page, "equipo-consumo-denegado");
await ana.ctx.close();

// 2 · Administración sin permiso: tampoco
let sara = await enterAs("sara");
await go(sara, CONSUMO);
check(await sara.page.getByTestId("telephony-access-notice").getAttribute("data-state").catch(() => null) === "no_capability", "administración sin permiso: aviso «no_capability» en consumo");
check(denied(await rpc(sara, "zadarma.usageConflicts", false)), "administración sin permiso: usageConflicts denegado por el servidor");
await sara.ctx.close();

// 3 · Gestor (permiso concedido por la interfaz del CRM): consumo visible
await grant("sara", true);
sara = await enterAs("sara");
await go(sara, CONSUMO);
const shown = await sara.page.getByTestId("usage-registered").waitFor({ timeout: 15000 }).then(() => true, () => false);
check(shown && (await sara.page.getByTestId("telephony-access-notice").count()) === 0, "gestor: la pantalla de consumo se muestra sin aviso");
const okRes = await rpc(sara, "zadarma.usageConflicts", false);
check(okRes.status === 200, `gestor: usageConflicts responde (${okRes.status})`);
check(!(await sara.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)), "gestor: sin desbordamiento horizontal");
await snap(sara.page, "gestor-consumo");
// Revocación con la sesión abierta: la misma sesión pierde el consumo
await grant("sara", false);
check(denied(await rpc(sara, "zadarma.usageConflicts", false)), "gestor revocado en sesión abierta: usageConflicts denegado");
await sara.ctx.close();

// 4 · Dos empresas de QA (grupo de #1395) y la empresa cliente de permisos (grupo de #1417): coexisten y el consumo funciona en todas
for (const co of [...EMP, { tenantId: QA.client.tenantId, panel: QA.client.panel, email: QA.client.email, password: QA.client.password }]) {
  const s = await localLogin(co.panel, co.email, co.password);
  await go(s, CONSUMO);
  const v = await s.page.getByTestId("usage-registered").waitFor({ timeout: 20000 }).then(() => true, () => false);
  check(v && (await s.page.getByTestId("telephony-access-notice").count()) === 0, `${co.tenantId}: consumo visible, sin el aviso de la empresa interna`);
  await snap(s.page, `${co.tenantId}-consumo`);
  await s.ctx.close();
}

await browser.close();
fs.writeFileSync(path.join(OUT, `resultado-${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `\n${problems.length} PROBLEMA(S)` : "\nSIN PROBLEMAS");
process.exit(problems.length ? 1 : 0);
