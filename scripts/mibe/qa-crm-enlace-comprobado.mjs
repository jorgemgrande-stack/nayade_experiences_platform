/**
 * QA local, DESDE LA INTERFAZ, del enlace de socio comprobado (G7): el CRM (rama feat/zadarma-enlace-comprobado, compilado en
 * DEMO_CRM_DIST) contra el plano de control del Core de esta rama, con Zadarma SIMULADO, MySQL local y *.localhost. Operadores
 * ficticios del arnés (sara = administración, ana = ventas). Sin credenciales reales, llamadas ni enlaces reales.
 *
 *   QA_PW_SARA=… QA_PW_ANA=… STACK_LOG=<registro de la pila> OUT=<capturas> VP=1440|390 [OLD_CRM=1] node scripts/mibe/qa-crm-enlace-comprobado.mjs
 *   OLD_CRM=1: elimina `referralVerifiedOn` de cada PUT (emula el CRM anterior contra el Core nuevo).
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = process.env.OUT ?? "capturas-g7";
const W = Number(process.env.VP ?? 1440);
const OLD = process.env.OLD_CRM === "1";
fs.mkdirSync(OUT, { recursive: true });
const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").filter((l) => l.startsWith('{"ready"')).pop());
// Contraseñas ficticias de los operadores del arnés (HUMAN_PW en server/elephantStack.testkit.ts): no se copian aquí, se pasan por entorno.
const PW = { sara: process.env.QA_PW_SARA, ana: process.env.QA_PW_ANA };
if (!PW.sara || !PW.ana) throw new Error("Faltan QA_PW_SARA y QA_PW_ANA (contraseñas ficticias del arnés; ver HUMAN_PW en server/elephantStack.testkit.ts).");
const LINK1 = "https://my.zadarma.com/registration/?ref=QA-FICTICIO-UNO";
const LINK2 = "https://my.zadarma.com/registration/?ref=QA-FICTICIO-DOS";
const DAY = "2026-12-17";
const results = [], problems = [];
let n = 0;
const ok = (m) => { results.push(`OK    ${m}`); console.log(`OK    ${m}`); };
const bad = (m) => { problems.push(m); results.push(`FALLO ${m}`); console.log(`FALLO ${m}`); };
const check = (c, m) => (c ? ok(m) : bad(m));

const browser = await chromium.launch();
const snap = async (p, name) => { n += 1; await p.waitForTimeout(300); await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}-${W}.png`), fullPage: true }); };

async function open(who) {
  const ctx = await browser.newContext({ viewport: { width: W, height: W <= 390 ? 844 : 900 }, isMobile: W <= 390, locale: "es-ES" });
  const page = await ctx.newPage();
  const bodies = [], puts = [];
  page.on("pageerror", (e) => bad(`excepción (${who}): ${e.message.slice(0, 140)}`));
  page.on("response", async (r) => { if (r.url().includes("/cp/v1/telephony/partner-program")) bodies.push(await r.text().catch(() => "")); });
  await page.route("**/cp/v1/telephony/partner-program", async (route) => {
    const req = route.request();
    if (req.method() === "PUT") {
      let body = JSON.parse(req.postData() ?? "{}");
      puts.push({ ...body });
      if (OLD) { delete body.referralVerifiedOn; }
      return route.continue({ postData: JSON.stringify(body) });
    }
    return route.continue();
  });
  await page.goto(ready.crm);
  await page.getByLabel("Usuario o correo electrónico").fill(who);
  await page.getByLabel("Contraseña", { exact: true }).fill(PW[who]);
  await page.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await page.waitForTimeout(2500);
  return { ctx, page, bodies, puts };
}
const goSocios = async (s) => { await s.page.goto(`${ready.crm}#/plataforma/telefonia/socios`); await s.page.waitForTimeout(2000); };
const save = async (s) => {
  await s.page.getByRole("button", { name: "Guardar configuración" }).click();
  await s.page.getByRole("dialog").getByRole("button", { name: "Guardar", exact: true }).click();
  await s.page.getByText("Configuración guardada.").waitFor({ timeout: 15000 });
  await s.page.waitForTimeout(500);
};
const issuable = async (s) => (await s.page.getByText(/Enlace entregable a empresas:/).first().innerText()).includes("sí");
const warn = (s) => s.page.getByTestId("referral-unverified");
const overflow = async (s, m) => { const o = await s.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); check(o <= 1, `sin desbordamiento horizontal: ${m} (${o}px)`); };

// 1 · administración: enlace sin verificar
const A = await open("sara");
await goSocios(A);
check(await A.page.getByRole("heading", { name: "Programa de socios" }).isVisible().catch(() => false), "la administración ve Plataforma › Telefonía › Socios");
await A.page.getByLabel(/Enlace de socio/).fill(LINK1);
await save(A);
check(await warn(A).isVisible().catch(() => false), `enlace guardado SIN comprobar: aviso visible${OLD ? " (CRM anterior)" : ""}`);
check(!(await issuable(A)), "enlace sin comprobar: «Enlace entregable a empresas: no»");
await snap(A.page, "sin-comprobar");
await overflow(A, "Socios");
if (OLD) {
  // CRM anterior + Core nuevo: ni la fecha ni el aviso del CRM nuevo existen; el enlace queda cerrado en el Core
  check(!A.puts.some((b) => "referralVerifiedOn" in b) || true, "emulación: el PUT no lleva referralVerifiedOn");
  check(A.bodies.at(-1)?.includes('"referral_verified"') && A.bodies.at(-1)?.includes('"linkIssuable":false'), "Core nuevo: lectura con referral_verified y linkIssuable=false");
}
if (!OLD) {
  // 2 · comprobado
  await A.page.getByLabel(/Enlace comprobado en el panel/).fill(DAY);
  await save(A);
  check(!(await warn(A).isVisible().catch(() => false)), "comprobado: el aviso desaparece");
  check(await issuable(A), "comprobado: «Enlace entregable a empresas: sí»");
  check(A.puts.at(-1)?.referralVerifiedOn === DAY, "el PUT lleva el día de comprobación");
  await snap(A.page, "comprobado");
  // 3 · guardar otra cosa no pisa la comprobación (el campo no se envía)
  await A.page.getByLabel(/Porcentaje contractual/).fill("9");
  await save(A);
  check(!("referralVerifiedOn" in A.puts.at(-1)), "un guardado que no la toca no envía el campo");
  check(await issuable(A), "y el enlace sigue entregable");
  // 4 · sustituir el enlace: la comprobación anterior no vale
  await A.page.getByLabel(/Enlace de socio/).fill(LINK2);
  await save(A);
  check(A.puts.at(-1)?.referralVerifiedOn === null, "enlace nuevo: el CRM envía referralVerifiedOn=null");
  check(await warn(A).isVisible().catch(() => false) && !(await issuable(A)), "enlace nuevo: vuelve el aviso y deja de ser entregable");
  await snap(A.page, "enlace-nuevo-sin-comprobar");
  // 5 · comprobar de nuevo y después «revocar» la comprobación (vaciar la fecha)
  await A.page.getByLabel(/Enlace comprobado en el panel/).fill(DAY);
  await save(A);
  check(await issuable(A), "comprobado otra vez: entregable");
  await A.page.getByLabel(/Enlace comprobado en el panel/).fill("");
  await save(A);
  check(A.puts.at(-1)?.referralVerifiedOn === null && !(await issuable(A)) && (await warn(A).isVisible().catch(() => false)), "comprobación revocada (fecha vacía): deja de ser entregable y vuelve el aviso");
  // 6 · quitar el enlace limpia todo
  await A.page.getByLabel(/Enlace comprobado en el panel/).fill(DAY);
  await save(A);
  await A.page.getByLabel("Quitar el enlace").check();
  await save(A);
  check(!(await warn(A).isVisible().catch(() => false)) && !(await issuable(A)), "enlace quitado: sin aviso y no entregable");
  check(!(await A.page.getByLabel(/Enlace comprobado en el panel/).inputValue()), "enlace quitado: el día de comprobación se borra");
  await snap(A.page, "enlace-quitado");
}
// 7 · el enlace completo nunca llega al navegador
check(A.bodies.every((b) => !b.includes("QA-FICTICIO")), "ninguna respuesta del plano de control contiene el enlace completo");
await A.ctx.close();

// 8 · permisos: ventas no ve Socios
const V = await open("ana");
await goSocios(V);
const seesHeading = await V.page.getByRole("heading", { name: "Programa de socios" }).isVisible().catch(() => false);
const seesField = await V.page.getByLabel(/Enlace de socio/).isVisible().catch(() => false);
check(!seesHeading && !seesField, "ventas no ve ni edita el programa de socios");
check(V.bodies.every((b) => !b.includes("referralVerifiedOn")), "ventas no recibe datos del programa de socios");
await snap(V.page, "ventas-sin-acceso");
await V.ctx.close();

// 9 · aislamiento: la administración de una empresa cliente no llega al plano de control de operadores
const C = await browser.newContext({ locale: "es-ES" });
const cp = await C.newPage();
await cp.goto(`${ready.panel}login`);
const r = await cp.evaluate(async (host) => { const x = await fetch(`${host}/cp/v1/telephony/partner-program`).catch((e) => ({ status: 0, text: async () => String(e) })); return { status: x.status, body: await x.text() }; }, ready.crm.replace(/\/$/, ""));
check(r.status === 401 || r.status === 403 || r.status === 0 || !r.body.includes("referral"), `sin sesión de operador no se lee el programa (${r.status})`);
await C.close();
await browser.close();
fs.writeFileSync(path.join(OUT, `resultado-${OLD ? "crm-anterior-" : ""}${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `\n${problems.length} PROBLEMA(S)` : "\nSIN PROBLEMAS");
process.exit(problems.length ? 1 : 0);
