/**
 * QA local, DESDE LA INTERFAZ, del permiso corporativo de gestión de telefonía (Playwright, Chromium) contra la pila aislada de
 * scripts/mibe/demo-stack.mts con DEMO_QA_TELEFONIA=1 (Zadarma SIMULADO, MySQL local, *.localhost). Personas y empresas ficticias:
 * root (superadmin), sara (administración) y ana (ventas) del CRM de prueba; una empresa cliente ficticia. Ni llamadas, ni SMS, ni cobros.
 *
 *   STACK_LOG=<registro de la pila> OUT=<capturas> VP=1440|768|390 node scripts/mibe/qa-telefonia-permiso.mjs
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = process.env.OUT ?? "capturas-telefonia-permiso";
const W = Number(process.env.VP ?? 1440);
fs.mkdirSync(OUT, { recursive: true });
const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").find((l) => l.includes('"ready":true')));
const QA = ready.qaPermiso ?? ready.qa;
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
const grant = async (who, allowed) => { check((await ctl("/qa/grant", { who, allowed })).status === 200, `concesión por la interfaz del CRM: telephony.manage ${allowed ? "concedido a" : "retirado a"} ${who}`); await sleep(16000); };

const browser = await chromium.launch();
const ctxOpts = { viewport: { width: W, height: W <= 390 ? 844 : W <= 768 ? 1024 : 900 }, isMobile: W <= 390, hasTouch: W <= 768, locale: "es-ES" };
const newPage = async () => {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => bad(`excepción: ${e.message.slice(0, 140)}`));
  return { ctx, page };
};
const snap = async (p, name) => { n += 1; await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}-${W}.png`) }); };

/** Entra desde Mi Big Elephant (pase firmado de la empresa interna) como la persona indicada */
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
const ROUTES = ["telefonia", "mis-numeros", "centralita", "telefonia/configurar"];
const ADMIN_ACTIONS = /Actualizar|Sincronizar|Pedir un número|Pedir número|Conectar|Asignar|Contratar|Guardar|Registrar/;
const go = async (s, r) => { await s.page.goto(`${s.base}/admin/atencion-comercial/${r}`); await s.page.waitForTimeout(1200); };
async function expectNotice(s, state, label, routes = ROUTES) {
  for (const r of routes) {
    await go(s, r);
    const box = s.page.getByTestId("telephony-access-notice");
    const there = await box.waitFor({ timeout: 8000 }).then(() => true, () => false);
    const got = there ? await box.getAttribute("data-state") : null;
    check(there && got === state, `${label} · /${r}: aviso «${state}»${there ? ` (recibido: ${got})` : " (no apareció)"}`);
    if (there) {
      const main = s.page.locator("main").first();
      const text = (await main.innerText().catch(() => "")).replace(/\s+/g, " ");
      check(/Camino autorizado:/.test(text) && /Mi Big Elephant/.test(text), `${label} · /${r}: indica el camino autorizado desde Mi Big Elephant`);
      const buttons = await main.getByRole("button", { name: ADMIN_ACTIONS }).count() + (await main.getByRole("link", { name: ADMIN_ACTIONS }).count());
      check(buttons === 0, `${label} · /${r}: sin acciones administrativas inutilizables (${buttons})`);
      // Sin desbordamiento horizontal
      const over = await s.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      check(!over, `${label} · /${r}: sin desbordamiento horizontal`);
    }
  }
  await snap(s.page, `${label.replace(/\W+/g, "-")}-${state}`);
}
/** Sin licencia Phone/Voice: la guarda de ruta de la plataforma («No incluido en tu plan») se adelanta al aviso; ambas son válidas y no muestran acciones */
async function expectNoLicense(s, label, routes = ROUTES) {
  for (const r of routes) {
    await go(s, r);
    const guard = await s.page.getByText("No incluido en tu plan").first().isVisible().catch(() => false);
    const notice = (await s.page.getByTestId("telephony-access-notice").getAttribute("data-state").catch(() => null)) === "no_license";
    check(guard || notice, `${label} · /${r}: se indica la falta de licencia (${guard ? "guarda de ruta «No incluido en tu plan»" : notice ? "aviso de telefonía" : "nada"})`);
    const main = s.page.locator("main").first();
    const n2 = await main.getByRole("button", { name: ADMIN_ACTIONS }).count() + (await main.getByRole("link", { name: ADMIN_ACTIONS }).count());
    check(n2 === 0, `${label} · /${r}: sin acciones administrativas inutilizables (${n2})`);
  }
  await snap(s.page, `${label.replace(/\W+/g, "-")}-sin-licencia`);
}
async function expectPanel(s, label, routes = ["telefonia"]) {
  for (const r of routes) {
    await go(s, r);
    const notice = await s.page.getByTestId("telephony-access-notice").count();
    const head = await s.page.getByRole("heading", { name: /Telefonía|Mis números|Centralita/ }).first().isVisible().catch(() => false);
    check(notice === 0 && head, `${label} · /${r}: la pantalla de gestión se muestra sin aviso`);
  }
  await snap(s.page, `${label.replace(/\W+/g, "-")}-ok`);
}

// ── Empresa interna ───────────────────────────────────────────────────────────────────────────────────────────
await license("internal", "phone", "suspended");
await license("internal", "voice-ai", "suspended");
await grant("sara", false);
await grant("ana", false);

// 1 · Permiso sí (superadmin) y licencia no → «sin licencia»
let root = await enterAs("root");
await expectNoLicense(root, "superadmin sin licencia");
// 2 · Licencia Phone sí → superadmin gestiona (camino legítimo)
await license("internal", "phone", "active");
await expectPanel(root, "superadmin con Phone", ["telefonia", "mis-numeros", "centralita"]);
await root.ctx.close();

// 3 · Administración (sara): licencia sí, permiso no → «sin permiso»; no escala por ser administradora
let sara = await enterAs("sara");
await expectNotice(sara, "no_capability", "administración sin permiso");
// 4 · Concesión explícita desde la interfaz autorizada; la sesión vieja no la lleva, la entrada nueva sí
await grant("sara", true);
await go(sara, "telefonia");
check(await sara.page.getByTestId("telephony-access-notice").isVisible().catch(() => false), "la sesión anterior a la concesión sigue sin permiso hasta reentrar");
await sara.ctx.close();
sara = await enterAs("sara");
await expectPanel(sara, "administración con permiso", ["telefonia", "mis-numeros", "centralita"]);
// 5 · Revocación con la sesión abierta: al recargar, aviso (y el servidor ya rechaza)
await grant("sara", false);
await go(sara, "telefonia");
await expectNotice(sara, "no_capability", "revocado en sesión abierta", ["telefonia"]);
// 6 · Licencia independiente: permiso sí, sin Phone ni Voice
await grant("sara", true);
await sara.ctx.close();
sara = await enterAs("sara");
await license("internal", "phone", "suspended");
await expectNoLicense(sara, "permiso sin licencia", ["telefonia"]);
await license("internal", "voice-ai", "active");
await expectPanel(sara, "Voice incluye la telefonía", ["telefonia"]);
await license("internal", "voice-ai", "suspended");
await license("internal", "phone", "active");
await sara.ctx.close();

// 7 · Ventas con el permiso: no sustituye al rol de panel (sin escalada)
await grant("ana", true);
const ana = await enterAs("ana");
await expectNotice(ana, "no_panel_role", "ventas con permiso", ["telefonia", "centralita"]);
await ana.ctx.close();
await grant("ana", false);

// 8 · Entrada local con usuario y contraseña (sin sesión de Mi Big Elephant): no verificable
const local = await localLogin(ready.panel, QA.internal.email, QA.internal.password);
await expectNotice(local, "session_unverifiable", "entrada local sin Mi Big Elephant");
await local.ctx.close();

// ── Empresa cliente: sin cambios ──────────────────────────────────────────────────────────────────────────────
await license("client", "phone", "active");
const cli = await localLogin(QA.client.panel, QA.client.email, QA.client.password);
await expectPanel(cli, "cliente con Phone", ["telefonia", "mis-numeros"]);
await license("client", "phone", "suspended");
await license("client", "voice-ai", "suspended");
for (const r of ["telefonia"]) {
  await go(cli, r);
  const notice = await cli.page.getByTestId("telephony-access-notice").count();
  check(notice === 0, `cliente sin licencia · /${r}: sin el aviso de la empresa interna (se mantiene el comportamiento de siempre)`);
}
await snap(cli.page, "cliente-sin-licencia");
await cli.ctx.close();
await license("client", "phone", "active");

await browser.close();
fs.writeFileSync(path.join(OUT, `resultado-${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `\n${problems.length} PROBLEMA(S)` : "\nSIN PROBLEMAS");
process.exit(problems.length ? 1 : 0);
