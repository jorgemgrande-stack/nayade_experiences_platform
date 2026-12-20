/**
 * QA local, DESDE LA INTERFAZ, de las credenciales SIP del agente de voz (Playwright) contra la pila aislada de
 * scripts/mibe/demo-stack.mts con DEMO_QA_TELEFONIA=1 (Zadarma SIMULADO, MySQL local, *.localhost). Dos empresas ficticias:
 * la cliente y la interna. Comprueba: guardar, estado sin contraseña, que la contraseña no vuelve en ninguna respuesta ni en el DOM,
 * aislamiento entre empresas, revocar y desconectar la cuenta (retira también el SIP). Sin llamadas, números, cobros ni cuentas reales.
 *
 *   STACK_LOG=<registro de la pila> OUT=<capturas> VP=1440|768|390 node scripts/mibe/qa-telefonia-sip.mjs
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = process.env.OUT ?? "capturas-sip";
const W = Number(process.env.VP ?? 1440);
fs.mkdirSync(OUT, { recursive: true });
const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").filter((l) => l.startsWith('{"ready"')).pop());
const QA = ready.qa;
const results = [], problems = [];
let n = 0;
const ok = (m) => { results.push(`OK    ${m}`); console.log(`OK    ${m}`); };
const bad = (m) => { problems.push(m); results.push(`FALLO ${m}`); console.log(`FALLO ${m}`); };
const check = (c, m) => (c ? ok(m) : bad(m));
const ctl = async (p, body) => (await fetch(QA.control + p, { method: "POST", body: JSON.stringify(body ?? {}) })).json();
const FAKE_KEY = "ci-only-placeholder-not-a-secret-key";
const FAKE_SEC = "ci-only-placeholder-not-a-secret-1";
const SIP = { pbx: "100200", ext: "101", pass: "Sip-Ficticia-QA-0001" };
const ROUTE = "/admin/atencion-comercial/agente-ia/puesta-en-marcha";

const browser = await chromium.launch();
const ctxOpts = { viewport: { width: W, height: W <= 390 ? 844 : W <= 768 ? 1024 : 900 }, isMobile: W <= 390, hasTouch: W <= 768, locale: "es-ES" };
const snap = async (p, name) => { n += 1; await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}-${W}.png`) }); };
async function open(panel, email, password) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const bodies = [];
  page.on("pageerror", (e) => bad(`excepción: ${e.message.slice(0, 140)}`));
  page.on("response", async (r) => { if (r.url().includes("/api/trpc/")) bodies.push(await r.text().catch(() => "")); });
  await page.goto(`${panel}login`);
  await page.fill('input[type="email"]', email);
  await page.fill('input[type="password"]', password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 25000 });
  return { ctx, page, base: panel.replace(/\/$/, ""), bodies };
}
const rpc = (s, proc, input) => s.page.evaluate(async ([p, i]) => {
  const r = await fetch("/api/trpc/" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: i ?? null }) });
  return { status: r.status, body: await r.text() };
}, [proc, input]);
const rpcGet = (s, proc) => s.page.evaluate(async (p) => { const r = await fetch("/api/trpc/" + p); return { status: r.status, body: await r.text() }; }, proc);

await ctl("/qa/license", { tenant: "client", capability: "voice-ai", status: "active" });
await ctl("/qa/license", { tenant: "client", capability: "phone", status: "active" });
const A = await open(QA.client.panel, QA.client.email, QA.client.password);
// 0 · sin cuenta conectada: el SIP se rechaza (los secretos SIP pertenecen a la cuenta)
let r = await rpc(A, "zadarma.saveSipCredentials", { pbxId: SIP.pbx, extension: SIP.ext, password: SIP.pass });
check(r.status >= 400 && /conecta tu cuenta/i.test(r.body), "sin cuenta conectada: las credenciales SIP se rechazan");
// 1 · conectar la cuenta (simulada, claves ficticias) por el mismo procedimiento que usa el asistente
r = await rpc(A, "zadarma.connectExistingAccount", { userKey: FAKE_KEY, userSecret: FAKE_SEC });
check(r.status === 200, `cuenta existente conectada en simulación (${r.status})`);
// 2 · interfaz de Voz: la tarjeta SIP
await A.page.goto(`${A.base}${ROUTE}`);
await A.page.waitForTimeout(2500);
const card = A.page.getByTestId("sip-credentials");
const shown = await card.waitFor({ timeout: 15000 }).then(() => true, () => false);
check(shown, "la tarjeta de credenciales SIP aparece en la puesta en marcha de Voz");
if (shown) {
  check((await A.page.getByTestId("sip-state").innerText()).includes("Sin credenciales"), "estado inicial: sin credenciales SIP");
  await snap(A.page, "sip-inicial");
  await card.getByLabel("Número de centralita", { exact: true }).fill(SIP.pbx);
  await card.getByLabel("Extensión", { exact: true }).fill(SIP.ext);
  await card.getByLabel("Contraseña SIP de la extensión").fill(SIP.pass);
  await card.getByRole("button", { name: "Guardar credenciales SIP" }).click();
  await A.page.waitForFunction(() => document.querySelector('[data-testid="sip-state"]')?.textContent?.includes("100200-101"), null, { timeout: 15000 }).then(() => ok("guardadas: la interfaz muestra «Conectada como 100200-101»"), () => bad("no se mostró el estado conectado"));
  const dom = await A.page.content();
  check(!dom.includes(SIP.pass), "la contraseña no aparece en el DOM tras guardar");
  check(!(await card.getByLabel("Contraseña SIP de la extensión").count()), "el campo de contraseña desaparece (no se rellena de nuevo)");
  await A.page.reload();
  await A.page.waitForTimeout(2500);
  check(!(await A.page.content()).includes(SIP.pass), "tras recargar tampoco aparece la contraseña");
  await snap(A.page, "sip-guardada");
  const ov = await A.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(ov <= 1, `sin desbordamiento horizontal en la puesta en marcha de Voz (${ov}px)`);
}
check(A.bodies.every((b) => !b.includes(SIP.pass)), "ninguna respuesta del servidor contiene la contraseña SIP");
check(A.bodies.every((b) => !b.includes(FAKE_SEC)), "ninguna respuesta contiene el secreto de la API");
r = await rpcGet(A, "zadarma.sipStatus");
check(r.status === 200 && r.body.includes("100200-101") && !r.body.includes(SIP.pass), "sipStatus devuelve solo estado y usuario");
// 3 · aislamiento: la empresa interna (otra empresa) no ve ni usa las de la cliente
await ctl("/qa/license", { tenant: "internal", capability: "voice-ai", status: "active" });
const B = await open(ready.panel, QA.internal.email, QA.internal.password);
r = await rpcGet(B, "zadarma.sipStatus");
check(r.status === 200 && r.body.includes('"configured":false') && !r.body.includes("100200"), "otra empresa: sin credenciales SIP, no ve las de la cliente");
// 4 · revocar desde la interfaz
if (shown) {
  A.page.on("dialog", (d) => void d.accept());
  await card.getByRole("button", { name: "Quitar credenciales SIP" }).click();
  await A.page.waitForFunction(() => document.querySelector('[data-testid="sip-state"]')?.textContent?.includes("Sin credenciales"), null, { timeout: 15000 }).then(() => ok("revocadas desde la interfaz: vuelve a «Sin credenciales SIP»"), () => bad("la revocación no se reflejó"));
  await snap(A.page, "sip-revocada");
}
// 4b · autorización del titular (G6): registro y revocación desde la interfaz de la centralita, sin desbordes
await A.page.goto(`${A.base}/admin/atencion-comercial/centralita`);
await A.page.waitForTimeout(2500);
const auth = A.page.getByTestId("pbx-authorization");
const authShown = await auth.waitFor({ timeout: 15000 }).then(() => true, () => false);
check(authShown, "la tarjeta de autorización del titular aparece en la centralita");
if (authShown) {
  check((await A.page.getByTestId("pbx-auth-state").innerText()).includes("Sin autorización"), "estado inicial: sin autorización registrada");
  const grantBtn = auth.getByRole("button", { name: "Registrar autorización" });
  check(await grantBtn.isDisabled(), "registrar está desactivado sin nombre ni confirmación");
  await auth.getByLabel("Nombre del titular de la cuenta de Zadarma").fill("Titular Ficticio SL");
  await auth.getByRole("checkbox").check();
  await snap(A.page, "auth-rellena");
  await grantBtn.click();
  await A.page.waitForFunction(() => document.querySelector('[data-testid="pbx-auth-state"]')?.textContent?.includes("Titular Ficticio SL"), null, { timeout: 15000 }).then(() => ok("autorización registrada: la interfaz muestra titular y fecha"), () => bad("la autorización no se registró"));
  await snap(A.page, "auth-registrada");
  // otra empresa no la ve
  r = await rpcGet(B, "zadarma.pbxAuthorization");
  check(r.status === 200 && !r.body.includes("Titular Ficticio"), "otra empresa no ve la autorización de la primera");
  await auth.getByRole("button", { name: "Revocar autorización" }).click();
  await A.page.waitForFunction(() => document.querySelector('[data-testid="pbx-auth-state"]')?.textContent?.includes("Sin autorización"), null, { timeout: 15000 }).then(() => ok("autorización revocada desde la interfaz"), () => bad("la revocación no se reflejó"));
  await auth.getByText("Historial").click();
  check((await A.page.getByTestId("pbx-auth-history").innerText()).includes("Revocada"), "el historial conserva el alta y la revocación");
  await snap(A.page, "auth-revocada");
}
const over = await A.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check(over <= 1, `sin desbordamiento horizontal en la centralita (${over}px)`);
check(A.bodies.every((b) => !b.includes(SIP.pass) && !b.includes(FAKE_SEC)), "ni la autorización ni la centralita exponen contraseñas ni secretos");
// 5 · desconectar la cuenta retira también el SIP
await rpc(A, "zadarma.saveSipCredentials", { pbxId: SIP.pbx, extension: SIP.ext, password: SIP.pass });
r = await rpc(A, "zadarma.disconnectAccount");
check(r.status === 200, "cuenta desconectada desde el asistente");
r = await rpcGet(A, "zadarma.sipStatus");
check(r.body.includes('"configured":false'), "tras desconectar, las credenciales SIP también se han retirado");
await A.ctx.close(); await B.ctx.close();
await browser.close();
fs.writeFileSync(path.join(OUT, `resultado-${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `\n${problems.length} PROBLEMA(S)` : "\nSIN PROBLEMAS");
process.exit(problems.length ? 1 : 0);
