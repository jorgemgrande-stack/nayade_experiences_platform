/**
 * Recorrido con los ADJUNTOS APAGADOS (como producción con CP_SUPPORT_ATTACHMENTS sin definir) sobre la pila local aislada.
 * Arranque de la pila:  QA_ADJUNTOS=off pnpm exec tsx scripts/soporte/qa-stack.mts
 * Uso: node scripts/soporte/recorrido-sin-adjuntos.mjs <empresaA> <correoA> <empresaB> <correoB>
 * Comprueba, en navegador y solo con datos ficticios: (1) el cliente NO ve ninguna opción de adjuntar y puede abrir una
 * incidencia y responder sin archivo; (2) el CRM tampoco la ofrece y el agente responde sin archivo, con correo SIMULADO
 * (bandeja en memoria); (3) las rutas de adjuntos no existen (404) y la empresa B no ve nada de A.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
const PORT = 8095, PW = "Panel-Segura-2026-qa!", OP = { user: "sara", pw: "Monte-Gestion-Roble-7731" };
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas-sin-adjuntos";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond }); console.log(`${cond ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`); };
const ids = { A: `http://${TA}.localhost:${PORT}`, B: `http://${TB}.localhost:${PORT}`, CRM: `http://localhost:${PORT}` };
const browser = await chromium.launch();
const shot = async (p, name) => { await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/${name}.png` }); };
async function panelPage(origin, email, vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] } });
  const p = await ctx.newPage();
  await p.goto(`${origin}/admin/login`);
  const st = await p.evaluate(async ([e, pw]) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) })).status, [email, PW]);
  if (st !== 200) throw new Error(`login ${origin} ${st}`);
  return { ctx, p };
}
async function crmPage(vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] } });
  const p = await ctx.newPage();
  await p.goto(`${ids.CRM}/`);
  await p.fill("#login-user", OP.user);
  await p.fill("#login-password", OP.pw);
  await p.waitForFunction(() => { const b = document.querySelector("button[type=submit]"); return b && !b.disabled; }, null, { timeout: 60000 });
  await p.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await p.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
  await p.waitForTimeout(1200);
  return { ctx, p };
}
const mail = async (p) => p.evaluate(async () => (await (await fetch("/__qa/mail")).json()));

// 0. La pila debe estar arrancada con los adjuntos apagados: la ruta del equipo no existe
const crm0 = await crmPage();
const probe = await crm0.p.evaluate(async () => (await fetch("/cp/v1/tickets/1/attachments", { credentials: "include" })).status);
ok("0 Con adjuntos apagados la ruta de adjuntos del equipo no existe (404)", probe === 404, `${probe}`);

// 1. Cliente A: abre una incidencia y responde, sin ninguna opción de adjuntar
const A = await panelPage(ids.A, EA);
await A.p.goto(`${ids.A}/admin/soporte`);
await A.p.getByRole("button", { name: /Nueva incidencia/ }).click();
await A.p.fill("#soporte-titulo", "Prueba sin adjuntos");
await A.p.fill("#soporte-detalle", "Texto ficticio de la incidencia sin archivos.");
await shot(A.p, "01-cliente-nueva-incidencia-1440");
ok("1a El formulario de nueva incidencia no ofrece adjuntar", (await A.p.locator('[data-testid="soporte-adjuntar"], input[type=file]').count()) === 0);
await A.p.getByRole("button", { name: /^Enviar$/ }).click();
await A.p.waitForURL(/\/admin\/soporte\/\d+/, { timeout: 15000 });
const TICKET = Number(A.p.url().match(/soporte\/(\d+)/)[1]);
await A.p.waitForTimeout(2000);
await shot(A.p, "02-cliente-detalle-1440");
const attachControls = await A.p.locator('[data-testid="soporte-adjuntar"], input[type=file]').count();
const attachText = await A.p.locator("form").getByText(/adjunt|archivo/i).count();
ok("1b El detalle de la incidencia del cliente NO ofrece adjuntar (sin selector de archivo)", attachControls === 0, `selectores=${attachControls}`);
ok("1c El formulario de respuesta del cliente no muestra textos de adjuntar/archivos", attachText === 0, `coincidencias=${attachText}`);
await A.p.fill("#soporte-respuesta", "Segundo mensaje del cliente, sin archivo.");
await A.p.getByRole("button", { name: /Enviar respuesta/ }).click();
await A.p.waitForTimeout(2000);
ok("1d El cliente responde sin archivo y su mensaje queda en la cronología", (await A.p.getByText("Segundo mensaje del cliente, sin archivo.").count()) >= 1);
await shot(A.p, "03-cliente-respondido-1440");

// 2. CRM: el agente no ve adjuntar y responde al cliente sin archivo, con correo simulado
const op = await crmPage();
const before = (await mail(op.p)).sent;
await op.p.goto(`${ids.CRM}/#/soporte`);
await op.p.waitForTimeout(2500);
await op.p.locator("tr", { hasText: "Prueba sin adjuntos" }).first().click();
await op.p.waitForSelector(".so-comment-form");
await op.p.waitForTimeout(1500);
const crmAttach = await op.p.locator('[data-testid="adjuntar"], .so-comment-form input[type=file], .so-attach-list').count();
ok("2a El CRM NO ofrece adjuntar (ni selector ni lista de archivos)", crmAttach === 0, `elementos=${crmAttach}`);
await shot(op.p, "04-crm-detalle-sin-adjuntar-1440");
await op.p.fill(".so-comment-form textarea", "Respuesta del agente sin archivo.");
await op.p.getByRole("button", { name: "Responder al cliente", exact: true }).click();
await op.p.waitForTimeout(2500);
ok("2b La respuesta del agente aparece en la cronología", (await op.p.locator(".so-timeline", { hasText: "Respuesta del agente sin archivo." }).count()) >= 1);
const after = await mail(op.p);
ok("2c Se registró un correo SIMULADO para el cliente (bandeja en memoria)", after.sent > before, `${before} → ${after.sent}`);
ok("2d Todo correo del recorrido está en la bandeja simulada, sin proveedor real", after.rows.every((r) => !r.status || r.status !== "failed"));
await shot(op.p, "05-crm-respondido-1440");

// 3. El cliente A ve la respuesta; la empresa B no ve nada de A
await A.p.goto(`${ids.A}/admin/soporte/${TICKET}`);
await A.p.waitForTimeout(2500);
ok("3a El cliente A ve la respuesta del agente", (await A.p.getByText("Respuesta del agente sin archivo.").count()) >= 1);
const B = await panelPage(ids.B, EB);
await B.p.goto(`${ids.B}/admin/soporte/${TICKET}`);
await B.p.waitForTimeout(2500);
const bMain = await B.p.locator("main").innerText();
ok("3b La empresa B no ve el ticket de A", !/Prueba sin adjuntos|Segundo mensaje|Respuesta del agente/.test(bMain));
const filesB = await B.p.evaluate(async (t) => { const r = await fetch(`/api/trpc/support.files?input=${encodeURIComponent(JSON.stringify({ json: { id: t } }))}`); return { status: r.status, text: (await r.text()).slice(0, 200) }; }, TICKET);
ok("3c La empresa B no obtiene archivos de A por la API", !/"fileName"/.test(filesB.text), `${filesB.status}`);
await shot(B.p, "06-empresa-b-sin-acceso-1440");

// 4. Responsive: 390 px, sin ofrecer adjuntar y sin desbordamiento
for (const [tag, w, h] of [["390", 390, 844]]) {
  const c = await panelPage(ids.A, EA, [w, h]);
  await c.p.goto(`${ids.A}/admin/soporte/${TICKET}`); await c.p.waitForTimeout(2500);
  await shot(c.p, `07-cliente-${tag}`);
  ok(`4a Cliente ${tag}: sin selector de archivos`, (await c.p.locator("input[type=file]").count()) === 0);
  ok(`4b Cliente ${tag}: sin desbordamiento horizontal`, (await c.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
  await c.ctx.close();
}
await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones correctas`);
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
