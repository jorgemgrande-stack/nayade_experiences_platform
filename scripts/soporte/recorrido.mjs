/**
 * Recorrido de soporte de principio a fin sobre la pila local aislada (scripts/soporte/qa-stack.mts), con capturas en
 * escritorio (1440), tableta (768) y móvil (390). Uso: node scripts/soporte/recorrido.mjs <empresaA> <correoA> <empresaB> <correoB>
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
const PORT = 8095, PW = "Panel-Segura-2026-qa!", OP = { user: "sara", pw: "Monte-Gestion-Roble-7731" };
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase1/capturas";
fs.mkdirSync(OUT, { recursive: true });
const VPS = [["1440", 1440, 900], ["768", 768, 1024], ["390", 390, 844]];
const results = [];
const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond, detail }); console.log(`${cond ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`); };
const mail = async () => (await fetch(`http://localhost:${PORT}/__qa/mail`)).json();
const failMail = (on) => fetch(`http://localhost:${PORT}/__qa/fail?on=${on ? 1 : 0}`);
const ids = { A: `http://${TA}.localhost:${PORT}`, B: `http://${TB}.localhost:${PORT}`, CRM: `http://localhost:${PORT}` };

const browser = await chromium.launch();
async function panelPage(origin, email, vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] } });
  const p = await ctx.newPage();
  await p.goto(`${origin}/admin/login`);
  const st = await p.evaluate(async ([e, pw]) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) })).status, [email, PW]);
  if (st !== 200) throw new Error(`login ${origin} ${st}`);
  return { ctx, p };
}
async function crmPage(user, pw, vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] } });
  const p = await ctx.newPage();
  await p.goto(`${ids.CRM}/`);
  await p.fill("#login-user", user);
  await p.fill("#login-password", pw);
  await p.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await p.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
  await p.waitForTimeout(1200);
  return { ctx, p };
}
const shot = async (p, name) => { await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/${name}.png` }); };
const shots = async (mk, nameFn, nav) => { // captura la misma pantalla en 3 anchos con un contexto propio
  for (const [tag, w, h] of VPS) { const { ctx, p } = await mk([w, h]); await nav(p); await shot(p, `${nameFn}-${tag}`); await ctx.close(); }
};

// ── 1. El cliente (empresa A) abre una incidencia desde su panel ─────────────────────────────────────────────
const cust = await panelPage(ids.A, EA);
await cust.p.goto(`${ids.A}/admin/soporte`);
await cust.p.getByRole("button", { name: /Nueva incidencia/ }).click();
await cust.p.fill("#soporte-titulo", "No carga la reserva online");
await cust.p.fill("#soporte-detalle", "Desde esta mañana el calendario de reservas se queda en blanco.");
await shot(cust.p, "01-cliente-nueva-incidencia-1440");
await cust.p.getByRole("button", { name: /^Enviar$/ }).click();
await cust.p.waitForURL(/\/admin\/soporte\/\d+/, { timeout: 15000 });
const TICKET = Number(cust.p.url().match(/soporte\/(\d+)/)[1]);
ok("1 El cliente abre una incidencia", TICKET > 0, `#${TICKET}`);
await shot(cust.p, "02-cliente-incidencia-abierta-1440");

// ── 2. El CRM la recibe (operador sara) ──────────────────────────────────────────────────────────────────────
const op = await crmPage(OP.user, OP.pw);
await op.p.goto(`${ids.CRM}/#/soporte`);
await op.p.waitForTimeout(2500);
const rowText = await op.p.locator("tr", { hasText: "No carga la reserva online" }).first().innerText();
ok("2 El CRM recibe la incidencia", /No carga la reserva online/.test(rowText));
ok("2b La bandeja marca «Cliente esperando»", /Cliente esperando/.test(rowText), rowText.replace(/\s+/g, " ").slice(0, 120));
await shot(op.p, "03-crm-bandeja-cliente-esperando-1440");
await op.p.locator("tr", { hasText: "No carga la reserva online" }).first().click();
await op.p.waitForSelector(".so-comment-form");
ok("2c Por defecto se responde al cliente", (await op.p.getByRole("radio", { name: "Responder al cliente" }).getAttribute("aria-checked")) === "true");
await shot(op.p, "04-crm-detalle-modo-publico-1440");

// ── 3-4. Nota interna: el cliente no la ve ───────────────────────────────────────────────────────────────────
await op.p.getByRole("radio", { name: "Añadir nota interna" }).click();
const warn = await op.p.locator(".so-mode-note").innerText();
ok("3 Advertencia clara en nota interna", /NO la verá/.test(warn), warn);
await shot(op.p, "05-crm-modo-nota-interna-advertencia-1440");
await op.p.fill(".so-comment-form textarea", "NOTA PRIVADA: revisar el calendario con el proveedor");
await op.p.getByRole("button", { name: "Guardar nota interna" }).click();
await op.p.waitForTimeout(1500);
const tl1 = await op.p.locator(".so-timeline").innerText();
ok("3b La nota queda como interna en la cronología", /Nota interna/.test(tl1) && /Privado · solo el equipo/.test(tl1));
await shot(op.p, "06-crm-cronologia-nota-interna-1440");
await cust.p.goto(`${ids.A}/admin/soporte/${TICKET}`); await cust.p.waitForTimeout(2500);
const custText1 = await cust.p.locator("main").innerText();
ok("4 El cliente no ve la nota interna", !/NOTA PRIVADA/.test(custText1));
const mailBefore = (await mail()).rows.length;
// pestaña del cliente que se queda ABIERTA durante la respuesta
// ── 5. Respuesta pública ─────────────────────────────────────────────────────────────────────────────────────
await op.p.getByRole("radio", { name: "Responder al cliente" }).click();
await op.p.fill(".so-comment-form textarea", "Hola, ya estamos revisando el calendario. Le avisamos en cuanto esté.");
await op.p.getByRole("button", { name: "Responder al cliente", exact: true }).click();
await op.p.waitForTimeout(2000);
const tl2 = await op.p.locator(".so-timeline").innerText();
ok("5 Respuesta pública con su etiqueta y estado del aviso", /Público · lo ve el cliente/.test(tl2) && /Aviso/.test(tl2), tl2.replace(/\s+/g, " ").slice(-260));
await shot(op.p, "07-crm-respuesta-publica-aviso-1440");
const m1 = await mail();
const replied = m1.rows.filter((r) => r.key.includes(`ticket:${TICKET}:replied:`));
ok("5b Un solo aviso por la respuesta (sin duplicados)", replied.length === 1 && m1.rows.length === mailBefore + 1, JSON.stringify(replied.map((r) => r.status)));

// ── 6. El cliente la recibe: pestaña abierta (se actualiza sola) y tras recargar ─────────────────────────────
const listPage = await cust.ctx.newPage();
await listPage.goto(`${ids.A}/admin/soporte`); await listPage.waitForTimeout(3000);
ok("6 «Respuesta nueva» en Mis incidencias", (await listPage.getByTestId("respuesta-nueva").count()) === 1);
await shot(listPage, "08-cliente-mis-incidencias-respuesta-nueva-1440");
const navBadge = await listPage.locator("nav, aside").getByText(/respuestas del equipo de soporte sin leer/).count();
ok("6b Contador en el menú lateral", navBadge >= 1, `${navBadge}`);
await shot(listPage, "09-cliente-menu-contador-1440");
await cust.p.bringToFront();
await cust.p.waitForTimeout(100);
await cust.p.waitForTimeout(19000); // sin recargar: el hilo abierto se refresca solo (cada 15 s)
const custText2 = await cust.p.locator("main").innerText();
ok("6c La pestaña abierta se actualiza sin recargar y marca como leída", /Ya estamos revisando|ya estamos revisando/i.test(custText2), custText2.slice(0, 80).replace(/\s+/g, " "));
await shot(cust.p, "10-cliente-respuesta-visible-1440");
await listPage.reload(); await listPage.waitForTimeout(3000);
ok("6d Tras leer, desaparece «Respuesta nueva» y el contador", (await listPage.getByTestId("respuesta-nueva").count()) === 0 && (await listPage.locator("nav, aside").getByText(/respuestas del equipo de soporte sin leer/).count()) === 0);
await op.p.reload(); await op.p.waitForTimeout(2500);
await op.p.locator("tr", { hasText: "No carga la reserva online" }).first().click().catch(() => {});
await op.p.waitForSelector(".so-timeline");
ok("6e El CRM registra que el cliente abrió la respuesta", /El cliente abrió las respuestas/.test(await op.p.locator(".so-timeline").innerText()));
await shot(op.p, "11-crm-cliente-abrio-respuesta-1440");

// ── 7-8. El cliente responde; el CRM lo identifica ───────────────────────────────────────────────────────────
await cust.p.fill("#soporte-respuesta", "Gracias, adjunto que sigue igual en Chrome y Safari.");
await cust.p.getByRole("button", { name: /Enviar respuesta/ }).click();
await cust.p.waitForTimeout(2000);
ok("7 El cliente responde desde su incidencia", /sigue igual en Chrome/.test(await cust.p.locator("main").innerText()));
const mailAfterCustomer = (await mail()).rows.length;
ok("7b La respuesta del cliente no genera aviso a sí mismo", mailAfterCustomer === m1.rows.length, `${m1.rows.length}→${mailAfterCustomer}`);
await op.p.goto(`${ids.CRM}/#/soporte`); await op.p.waitForTimeout(500); await op.p.reload(); await op.p.waitForTimeout(3000);
const row2 = await op.p.locator("tr", { hasText: "No carga la reserva online" }).first().innerText();
ok("8 El CRM identifica la respuesta pendiente", /Cliente esperando/.test(row2));
await shot(op.p, "12-crm-bandeja-respuesta-pendiente-1440");

// ── 9. Resolver ──────────────────────────────────────────────────────────────────────────────────────────────
await op.p.locator("tr", { hasText: "No carga la reserva online" }).first().click();
await op.p.waitForSelector(".so-comment-form");
const estado = op.p.locator("select").filter({ has: op.p.locator("option", { hasText: "Resuelto" }) }).first();
await estado.selectOption({ label: "Resuelto" });
await op.p.waitForTimeout(2000);
await shot(op.p, "13-crm-resuelto-1440");
await cust.p.goto(`${ids.A}/admin/soporte/${TICKET}`); await cust.p.waitForTimeout(2500);
const resolvedText = await cust.p.locator("main").innerText();
ok("9 El cliente ve la incidencia resuelta y puede reabrirla", /Reabrir/.test(resolvedText));
await shot(cust.p, "14-cliente-resuelta-1440");

// ── 10. Reapertura ───────────────────────────────────────────────────────────────────────────────────────────
await cust.p.getByLabel(/Motivo para reabrir/).fill("Sigue fallando en el móvil");
await cust.p.getByRole("button", { name: /^Reabrir$/ }).click();
await cust.p.waitForTimeout(2000);
const reopenedText = await cust.p.locator("main").innerText();
ok("10 Reapertura: historial conservado y estado abierto", /Sigue fallando en el móvil/.test(reopenedText) && /Ya estamos revisando/i.test(reopenedText) && /sigue igual en Chrome/.test(reopenedText));
await shot(cust.p, "15-cliente-reabierta-1440");

// ── Aislamiento: la empresa B ───────────────────────────────────────────────────────────────────────────────
const other = await panelPage(ids.B, EB);
await other.p.goto(`${ids.B}/admin/soporte`); await other.p.waitForTimeout(3000);
const otherList = await other.p.locator("main").innerText();
ok("A1 Otra empresa no ve la incidencia ni respuestas nuevas", !/No carga la reserva/.test(otherList) && (await other.p.getByTestId("respuesta-nueva").count()) === 0);
await other.p.goto(`${ids.B}/admin/soporte/${TICKET}`); await other.p.waitForTimeout(3000);
const otherDetail = await other.p.locator("main").innerText();
ok("A2 Acceso cruzado a la incidencia denegado", !/No carga la reserva|Ya estamos revisando|sigue igual/.test(otherDetail), otherDetail.replace(/\s+/g, " ").slice(0, 100));
await shot(other.p, "16-aislamiento-otra-empresa-1440");
const cross = await other.p.evaluate(async (id) => (await fetch("/api/trpc/support.markRead", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: { id } }) })).status, TICKET);
ok("A3 Marcar como leído una incidencia ajena es rechazado", cross === 404 || cross === 403, `HTTP ${cross}`);

// ── Fallo de correo sin pérdida y reintento sin duplicados ───────────────────────────────────────────────────
await op.p.reload(); await op.p.waitForTimeout(2500);
await op.p.locator("tr", { hasText: "No carga la reserva online" }).first().click();
await op.p.waitForSelector(".so-comment-form");
await failMail(true);
const sentBefore = (await mail()).sent;
await op.p.fill(".so-comment-form textarea", "Respuesta durante una caída del correo.");
await op.p.getByRole("button", { name: "Responder al cliente", exact: true }).click();
await op.p.waitForTimeout(2200);
const tl3 = await op.p.locator(".so-timeline").innerText();
ok("F1 Si el correo falla, la respuesta se conserva y se dice que el aviso falló", /Respuesta durante una caída del correo/.test(tl3) && /El aviso falló/.test(tl3));
await shot(op.p, "17-crm-aviso-fallido-1440");
await cust.p.goto(`${ids.A}/admin/soporte/${TICKET}`); await cust.p.waitForTimeout(2500);
ok("F2 El cliente ve la respuesta publicada aunque el correo falló", /caída del correo/.test(await cust.p.locator("main").innerText()));
await failMail(false);
const retryBtn = op.p.getByRole("button", { name: "Reintentar aviso" });
await retryBtn.first().click();
await op.p.waitForTimeout(2200);
const m3 = await mail();
const retried = m3.rows.filter((r) => /:replied:/.test(r.key) && r.status !== "failed" && r.status !== "skipped");
ok("F3 El reintento envía el aviso una vez", m3.sent === sentBefore + 1, `enviados ${sentBefore}→${m3.sent}`);
ok("F4 Sin duplicados tras el reintento", (await op.p.getByRole("button", { name: "Reintentar aviso" }).count()) === 0);
await shot(op.p, "18-crm-aviso-reintentado-1440");
const comments = (await op.p.locator(".so-timeline").innerText()).split("Respuesta durante una caída del correo").length - 1;
ok("F5 La respuesta no se duplica", comments === 1, `${comments}`);

// ── Capturas de las pantallas clave en tableta y móvil ───────────────────────────────────────────────────────
await shots((vp) => panelPage(ids.A, EA, vp), "cliente-mis-incidencias", (p) => p.goto(`${ids.A}/admin/soporte`));
await shots((vp) => panelPage(ids.A, EA, vp), "cliente-incidencia", (p) => p.goto(`${ids.A}/admin/soporte/${TICKET}`));
await shots((vp) => crmPage(OP.user, OP.pw, vp), "crm-bandeja", (p) => p.goto(`${ids.CRM}/#/soporte`));
await shots((vp) => crmPage(OP.user, OP.pw, vp), "crm-incidencia", async (p) => { await p.goto(`${ids.CRM}/#/soporte`); await p.waitForTimeout(2500); await p.locator("tr", { hasText: "No carga la reserva online" }).first().click(); await p.waitForSelector(".so-comment-form"); });

fs.writeFileSync(`${OUT}/resultados.json`, JSON.stringify({ ticket: TICKET, results }, null, 2));
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} comprobaciones correctas`);
await browser.close();
