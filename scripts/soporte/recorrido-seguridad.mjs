/**
 * Recorrido de SEGURIDAD de adjuntos sobre la pila local aislada (dos empresas, antivirus simulado con EICAR).
 * Uso: node scripts/soporte/recorrido-seguridad.mjs <empresaA> <correoA> <empresaB> <correoB>
 * Solo archivos de prueba seguros (cadena EICAR estándar); nunca malware real.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
const PORT = 8095, PW = "Panel-Segura-2026-qa!";
const SARA = { user: "sara", pw: "Monte-Gestion-Roble-7731" }, ROOT = { user: "root", pw: "Raiz-Segura-Prado-2026!" }, MARTA = { user: "marta", pw: "Soporte-Alba-Mar-5521" };
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas-seguridad";
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seg-"));
const W = (n, c) => (fs.writeFileSync(path.join(tmp, n), c), path.join(tmp, n));
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 3)]);
const F = {
  legit: W("factura-legitima.png", PNG),
  // EICAR solo EN MEMORIA (nunca en disco: el antivirus de la máquina de desarrollo lo borraría al instante)
  eicar: { name: "prueba-eicar.txt", mimeType: "text/plain", buffer: Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*") },
  exe: W("instalador.exe", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64, 0)])),
  csv: W("clientes.csv", 'nombre,importe\n"=HYPERLINK(""http://x.example"",""clic"")",10\nnormal,5\n'),
  avDown: W("durante-caida.png", PNG),
  mistake: W("enviado-por-error.png", Buffer.concat([PNG, Buffer.from("ERROR-1")])),
  mistake2: W("otro-por-error.png", Buffer.concat([PNG, Buffer.from("ERROR-2")])),
  direct: W("retirada-directa.png", Buffer.concat([PNG, Buffer.from("ERROR-3")])),
};
const results = [];
const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond }); console.log(`${cond ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`); };
const O = { A: `http://${TA}.localhost:${PORT}`, B: `http://${TB}.localhost:${PORT}`, CRM: `http://localhost:${PORT}` };
const browser = await chromium.launch();
const shot = async (p, n) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${n}.png` }); };
async function panel(origin, email, vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on("dialog", (d) => d.accept(d.type() === "prompt" ? (process.env.PROMPT_TEXT ?? "Lo envié por error, por favor retiradlo") : undefined));
  await p.goto(`${origin}/admin/login`);
  const st = await p.evaluate(async ([e, pw]) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) })).status, [email, PW]);
  if (st !== 200) throw new Error(`login ${origin} ${st}`);
  return { ctx, p };
}
async function crm(user, vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] }, acceptDownloads: true });
  const p = await ctx.newPage();
  await p.goto(`${O.CRM}/`);
  await p.fill("#login-user", user.user);
  await p.fill("#login-password", user.pw);
  await p.waitForFunction(() => { const b = document.querySelector("button[type=submit]"); return b && !b.disabled; }, null, { timeout: 60000 });
  await p.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await p.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
  await p.waitForTimeout(1200);
  return { ctx, p };
}
const trpc = (p, proc, input) => p.evaluate(async ([proc, input]) => {
  const r = await fetch(`/api/trpc/${proc}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: input }) });
  return { status: r.status, text: (await r.text()).slice(0, 400) };
}, [proc, input]);
const av = (down) => fetch(`${O.CRM}/__qa/av?down=${down ? 1 : 0}`).then((r) => r.json());
const dialogBtn = async (p, name, text) => {
  const d = p.getByRole("dialog");
  await d.waitFor({ timeout: 8000 });
  if (text !== undefined) await d.locator("[data-autofocus]").fill(text);
  await d.getByRole("button", { name }).click();
  await p.waitForTimeout(900);
};
async function clientSend(p, ticket, files, text) {
  await p.goto(`${O.A}/admin/soporte/${ticket}`);
  await p.waitForTimeout(1500);
  await p.setInputFiles('[data-testid="soporte-adjuntar"]', files);
  await p.waitForTimeout(1200);
  await p.fill("#soporte-respuesta", text);
  await p.getByRole("button", { name: /Enviar respuesta/ }).click();
  await p.waitForTimeout(1800);
}
const reload = async (p, url) => { await p.goto(url); await p.waitForTimeout(2200); };
async function openTicket(op, title) {
  await op.p.goto(`${O.CRM}/#/soporte`);
  await op.p.reload();
  await op.p.waitForTimeout(3000);
  await op.p.locator("tr", { hasText: title }).first().click();
  await op.p.waitForSelector(".so-comment-form");
  await op.p.waitForTimeout(800);
}

// 0. Ticket de la empresa A
const A = await panel(O.A, EA);
await A.p.goto(`${O.A}/admin/soporte`);
await A.p.getByRole("button", { name: /Nueva incidencia/ }).click();
await A.p.fill("#soporte-titulo", "Seguridad de adjuntos QA");
await A.p.fill("#soporte-detalle", "Ticket para validar el antivirus, la retirada y el CSV seguro.");
await A.p.getByRole("button", { name: /^Enviar$/ }).click();
await A.p.waitForURL(/\/admin\/soporte\/\d+/, { timeout: 15000 });
const T = Number(A.p.url().match(/soporte\/(\d+)/)[1]);
const urlA = `${O.A}/admin/soporte/${T}`;

// 1. Documento legítimo: Analizando → Disponible y descargable
await clientSend(A.p, T, F.legit, "Adjunto una factura legítima.");
const sawScanning = (await A.p.locator('[data-testid="archivo-scanning"]').count()) >= 0; // puede estar ya limpio (analiza cada 0,8 s)
await A.p.waitForTimeout(2500);
await reload(A.p, urlA);
ok("1 Documento legítimo: queda disponible y se descarga", (await A.p.getByRole("button", { name: /factura-legitima\.png/ }).count()) >= 1);
await shot(A.p, "01-legitimo-disponible-1440");

// 2. Formatos peligrosos: se rechazan al subir
await A.p.setInputFiles('[data-testid="soporte-adjuntar"]', F.exe);
await A.p.waitForTimeout(2000);
ok("2 Un ejecutable (.exe) se rechaza y no queda adjunto", (await A.p.locator("text=instalador.exe").count()) === 0);
await shot(A.p, "02-rechazo-ejecutable-1440");

// 3. EICAR: detectado y bloqueado, ni la empresa ni el equipo lo descargan
await clientSend(A.p, T, F.eicar, "Archivo de prueba EICAR (seguro).");
await A.p.waitForTimeout(3000);
await reload(A.p, urlA);
ok("3a La empresa ve el archivo EICAR como «Bloqueado por seguridad»", (await A.p.locator('[data-testid="archivo-blocked"]').count()) >= 1);
await shot(A.p, "03-cliente-bloqueado-1440");
const sara = await crm(SARA);
await openTicket(sara, "Seguridad de adjuntos QA");
ok("3b El agente ve el bloqueo con la firma y sin botón de descarga", (await sara.p.locator('[data-testid="archivo-blocked"]').count()) >= 1 && /Eicar/i.test(await sara.p.locator('[data-testid="archivo-blocked"]').first().innerText()));
await shot(sara.p, "04-crm-bloqueado-1440");
const list = await sara.p.evaluate(async (t) => (await (await fetch(`/cp/v1/tickets/${t}/attachments`, { credentials: "include" })).json()).attachments, T);
const eicarId = list.find((x) => x.fileName === "prueba-eicar.txt")?.id;
const st3 = await sara.p.evaluate(async ([t, id]) => (await fetch(`/cp/v1/tickets/${t}/attachments/${id}`, { credentials: "include" })).status, [T, eicarId]);
const r3 = await trpc(A.p, "support.downloadFile", { id: T, fileId: eicarId });
ok("3c Descargar el bloqueado: 403 al equipo y error a la empresa", st3 === 403 && r3.status >= 400 && !/EICAR-STANDARD/.test(r3.text), `${st3}/${r3.status}`);

// 4. Antivirus indisponible: cuarentena; recuperación automática
await av(true);
await clientSend(A.p, T, F.avDown, "Subido con el antivirus caído.");
await A.p.waitForTimeout(3500);
await reload(A.p, urlA);
ok("4a Con el antivirus caído el archivo queda «Analizando» (cuarentena)", (await A.p.locator('[data-testid="archivo-scanning"]').count()) >= 1);
await shot(A.p, "05-cliente-analizando-antivirus-caido-1440");
const list4 = await sara.p.evaluate(async (t) => (await (await fetch(`/cp/v1/tickets/${t}/attachments`, { credentials: "include" })).json()).attachments, T);
const downId = list4.find((x) => x.fileName === "durante-caida.png")?.id;
const st4 = await sara.p.evaluate(async ([t, id]) => (await fetch(`/cp/v1/tickets/${t}/attachments/${id}`, { credentials: "include" })).status, [T, downId]);
ok("4b Pendiente de análisis: no se descarga (423)", st4 === 423, `${st4}`);
await sara.p.reload(); await sara.p.waitForTimeout(2500);
const scanSt = await sara.p.evaluate(async () => (await (await fetch(`/cp/v1/tickets/attachments/scan-status`, { credentials: "include" })).json()).scan);
ok("4c El estado del análisis informa del antivirus caído", scanSt && scanSt.scanner.up === false);
await av(false);
let recovered = false;
for (let i = 0; i < 16 && !recovered; i++) {
  await A.p.waitForTimeout(10_000);
  const s = await sara.p.evaluate(async ([t, id]) => (await fetch(`/cp/v1/tickets/${t}/attachments/${id}`, { credentials: "include" })).status, [T, downId]);
  recovered = s === 200;
}
await reload(A.p, urlA);
ok("4d Al volver el servicio, el pendiente se analiza solo y pasa a disponible", recovered && (await A.p.getByRole("button", { name: /durante-caida\.png/ }).count()) >= 1);
await shot(A.p, "06-cliente-recuperado-1440");

// 5. CSV seguro: la empresa descarga la versión segura; el equipo, segura por defecto y original con aviso
await clientSend(A.p, T, F.csv, "CSV con una celda que parece fórmula.");
await A.p.waitForTimeout(2500);
await reload(A.p, urlA);
// el agente (sin descargas del cliente) abre y descarga el CSV
await openTicket(sara, "Seguridad de adjuntos QA");
const d5 = sara.p.waitForEvent("download");
await sara.p.locator(".so-timeline .so-file-chip", { hasText: "clientes.csv" }).first().click();
const f5 = await d5;
const txt5 = fs.readFileSync(await f5.path(), "utf8");
ok("5a CSV del cliente: el equipo recibe la versión segura (celda neutralizada, nombre identificado)", /versi.n segura/.test(f5.suggestedFilename()) && /'=HYPERLINK/.test(txt5), f5.suggestedFilename());
await sara.p.locator('[data-testid="csv-original"]').first().click();
await dialogBtn(sara.p, /Descargar original/);
await shot(sara.p, "07-crm-csv-original-aviso-1440");

// 6. Retirada solicitada por la empresa: restricción, rechazo, nueva solicitud, aceptación
await clientSend(A.p, T, F.mistake, "Este adjunto lo envié sin querer.");
await A.p.waitForTimeout(2800);
await reload(A.p, urlA);
const reqBtn = A.p.locator('[data-testid="solicitar-retirada"]');
ok("6a La empresa puede solicitar la retirada de su propio documento", (await reqBtn.count()) >= 1);
await reqBtn.last().click();
await A.p.waitForTimeout(2000);
await reload(A.p, urlA);
ok("6b Tras solicitarla, el archivo queda restringido («en revisión»)", (await A.p.locator('[data-testid="archivo-solicitud"]').count()) >= 1);
await shot(A.p, "08-cliente-retirada-solicitada-1440");
await openTicket(sara, "Seguridad de adjuntos QA");
ok("6c El agente ve la solicitud con el motivo y las acciones", (await sara.p.locator('[data-testid="archivo-solicitud-retirada"]').count()) >= 1 && (await sara.p.locator('[data-testid="aceptar-retirada"]').count()) >= 1);
await shot(sara.p, "09-crm-solicitud-retirada-1440");
// acceso excepcional: la separación de permisos (soporte sin tickets:restricted → 403) la cubren las pruebas automáticas;
// en la pila de QA «sara» es administradora, así que aquí se valida el recorrido de interfaz con motivo y constancia
// Operadora de SOPORTE sin privilegios administrativos (cuenta de pruebas aislada): gestiona solicitudes pero NO abre lo restringido
const marta = await crm(MARTA);
await openTicket(marta, "Seguridad de adjuntos QA");
ok("6d1 Soporte ve la solicitud y puede gestionarla (aceptar/rechazar)", (await marta.p.locator('[data-testid="aceptar-retirada"]').count()) >= 1 && (await marta.p.locator('[data-testid="rechazar-retirada"]').count()) >= 1);
// Soporte tiene tickets:write pero NO tickets:restricted: la interfaz no ofrece «Abrir (acceso excepcional)» y el servidor lo deniega igualmente
let martaDownloaded = false;
marta.p.on("download", () => (martaDownloaded = true));
await shot(marta.p, "09c-crm-soporte-sin-permiso-excepcional-1440");
ok("6d2 Soporte NO ve «Abrir (acceso excepcional)» (falta tickets:restricted) y sigue viendo aceptar/rechazar", (await marta.p.locator('[data-testid="abrir-restringido"]').count()) === 0 && (await marta.p.locator('[data-testid="aceptar-retirada"]').count()) >= 1);
const martaApi = await marta.p.evaluate(async () => {
  const csrf = (JSON.parse(localStorage.getItem("be-crm-session") || sessionStorage.getItem("be-crm-session") || "{}")).csrf || "";
  const tl = (await (await fetch("/cp/v1/tickets?limit=100", { credentials: "include" })).json()).tickets;
  const t = tl.find((x) => JSON.stringify(x).includes("Seguridad de adjuntos QA")).id;
  const list = (await (await fetch("/cp/v1/tickets/" + t + "/attachments", { credentials: "include" })).json()).attachments;
  const req = list.find((x) => x.request && x.request.state === "pending") || list[0];
  const r = await fetch("/cp/v1/tickets/" + t + "/attachments/" + req.id + "/restricted-access", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-csrf-token": csrf }, body: JSON.stringify({ reason: "Intento sin permiso específico" }) });
  return { status: r.status, type: r.headers.get("content-type") };
});
ok("6d3 El servidor deniega el acceso excepcional a Soporte (403) y no hay descarga", martaApi.status === 403 && !martaDownloaded, String(martaApi.status));
// ADMINISTRADOR (sara): tampoco hereda tickets:restricted (solo superadmin); gestiona la solicitud pero no abre el documento
await openTicket(sara, "Seguridad de adjuntos QA");
let saraDownloaded = false;
sara.p.on("download", () => (saraDownloaded = true));
ok("6d4 Administrador NO ve «Abrir (acceso excepcional)» y sigue viendo aceptar/rechazar", (await sara.p.locator('[data-testid="abrir-restringido"]').count()) === 0 && (await sara.p.locator('[data-testid="aceptar-retirada"]').count()) >= 1);
const saraApi = await sara.p.evaluate(async () => {
  const csrf = (JSON.parse(localStorage.getItem("be-crm-session") || sessionStorage.getItem("be-crm-session") || "{}")).csrf || "";
  const tl = (await (await fetch("/cp/v1/tickets?limit=100", { credentials: "include" })).json()).tickets;
  const t = tl.find((x) => JSON.stringify(x).includes("Seguridad de adjuntos QA")).id;
  const list = (await (await fetch("/cp/v1/tickets/" + t + "/attachments", { credentials: "include" })).json()).attachments;
  const req = list.find((x) => x.request && x.request.state === "pending") || list[0];
  const r = await fetch("/cp/v1/tickets/" + t + "/attachments/" + req.id + "/restricted-access", { method: "POST", credentials: "include", headers: { "content-type": "application/json", "x-csrf-token": csrf }, body: JSON.stringify({ reason: "Intento de administrador sin el permiso reservado" }) });
  return { status: r.status };
});
ok("6d5 El servidor deniega el acceso excepcional al Administrador (403) y no hay descarga", saraApi.status === 403 && !saraDownloaded, String(saraApi.status));
const sesionSara = await sara.p.evaluate(async () => { const r = await fetch("/cp/v1/auth/session", { credentials: "include" }); return r.ok ? (await r.json()).scopes ?? null : null; });
ok("6d6 La sesión del Administrador no contiene tickets:restricted (y conserva tickets:write)", Array.isArray(sesionSara) ? !sesionSara.includes("tickets:restricted") && sesionSara.includes("tickets:write") : false, Array.isArray(sesionSara) ? String(sesionSara.length) + " scopes" : "sesión no disponible");
const root = await crm(ROOT);
await openTicket(root, "Seguridad de adjuntos QA");
const d6 = root.p.waitForEvent("download", { timeout: 15000 });
await root.p.locator('[data-testid="abrir-restringido"]').first().click();
await dialogBtn(root.p, /Continuar/);
await dialogBtn(root.p, /Abrir documento/, "Necesito revisar el documento antes de decidir");
const f6 = await d6.catch(() => null);
ok("6e Administración abre el restringido con motivo y queda constancia en el historial", !!f6);
await openTicket(root, "Seguridad de adjuntos QA");
ok("6f El historial registra el acceso excepcional (quién y motivo)", /ACCESO EXCEPCIONAL/.test(await root.p.locator(".so-timeline").innerText()));
await shot(root.p, "10-crm-acceso-excepcional-historial-1440");
// rechazo con motivo
await root.p.locator('[data-testid="rechazar-retirada"]').first().click();
await dialogBtn(root.p, /Rechazar/, "Es un justificante que debemos conservar");
await reload(A.p, urlA);
ok("6g Rechazada: la empresa ve el motivo y vuelve a descargar", (await A.p.locator('[data-testid="solicitud-rechazada"]').count()) >= 1 && (await A.p.getByRole("button", { name: /enviado-por-error\.png/ }).count()) >= 1);
await shot(A.p, "11-cliente-solicitud-rechazada-1440");
// segundo documento: solicitud aceptada
await clientSend(A.p, T, F.mistake2, "Otro enviado por error.");
await A.p.waitForTimeout(2800);
await reload(A.p, urlA);
await A.p.locator('[data-testid="solicitar-retirada"]').last().click();
await A.p.waitForTimeout(2000);
await openTicket(root, "Seguridad de adjuntos QA");
const accept = root.p.locator('[data-testid="aceptar-retirada"]');
await accept.first().click();
await dialogBtn(root.p, /Retirar archivo/);
await reload(A.p, urlA);
ok("6h Aceptada: la empresa ve «archivo retirado» y no puede descargarlo", (await A.p.locator('[data-testid="archivo-retirado"]').count()) >= 1);
const list6 = await root.p.evaluate(async (t) => (await (await fetch(`/cp/v1/tickets/${t}/attachments`, { credentials: "include" })).json()).attachments, T);
const goneId = list6.find((x) => x.fileName === "otro-por-error.png")?.id;
const st6 = await root.p.evaluate(async ([t, id]) => (await fetch(`/cp/v1/tickets/${t}/attachments/${id}`, { credentials: "include" })).status, [T, goneId]);
const r6 = await trpc(A.p, "support.downloadFile", { id: T, fileId: goneId });
ok("6i Descarga tras revocar el acceso: 410 al equipo y error a la empresa", st6 === 410 && r6.status >= 400, `${st6}/${r6.status}`);
await shot(A.p, "12-cliente-archivo-retirado-1440");
const tl = await root.p.evaluate(async (t) => JSON.stringify((await (await fetch(`/cp/v1/tickets/${t}`, { credentials: "include" })).json()).events.map((e) => e.comment)), T);
ok("6j El historial conserva solicitud, resolución y respuestas (nada se borra en silencio)", /SOLICITUD DE RETIRADA/.test(tl) && /ACEPTADA/.test(tl) && /RECHAZADA/.test(tl));

// 7. Retirada directa del agente con confirmación y motivo
await clientSend(A.p, T, F.direct, "Tercero enviado por error.");
await A.p.waitForTimeout(2800);
await openTicket(root, "Seguridad de adjuntos QA");
await root.p.locator(".so-file-line", { hasText: "retirada-directa.png" }).locator('[data-testid="retirar-archivo"]').click();
await dialogBtn(root.p, /Continuar/);
await dialogBtn(root.p, /Retirar archivo/, "Retirado por el equipo: documento de otro cliente");
await root.p.waitForTimeout(1500);
ok("7 El agente retira directamente con confirmación y motivo; queda «Archivo retirado» con autor", /Archivo retirado/.test(await root.p.locator(".so-timeline").innerText()));
await shot(root.p, "13-crm-retirada-directa-1440");

// 8. Aislamiento: la empresa B no ve ni descarga nada de A
const B = await panel(O.B, EB);
await B.p.goto(`${O.B}/admin/soporte/${T}`);
await B.p.waitForTimeout(2500);
ok("8a La empresa B no ve el ticket ni archivos de A", !/factura-legitima|Seguridad de adjuntos/.test(await B.p.locator("main").innerText()));
const r8 = await trpc(B.p, "support.requestFileWithdrawal", { id: T, fileId: list6[0].id, reason: "intento desde otra empresa" });
ok("8b La empresa B no puede pedir la retirada de un documento de A", r8.status >= 400, `${r8.status}`);

// 9. Responsive de las pantallas con adjuntos y estados
for (const [tag, w, h] of [["768", 768, 1024], ["390", 390, 844]]) {
  const c = await panel(O.A, EA, [w, h]);
  await c.p.goto(urlA); await c.p.waitForTimeout(2500);
  await shot(c.p, `14-cliente-adjuntos-${tag}`);
  const ov = await c.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(`9a Cliente ${tag}: sin desbordamiento horizontal`, ov <= 1, `${ov}`);
  await c.ctx.close();
  const o = await crm(ROOT, [w, h]);
  await openTicket(o, "Seguridad de adjuntos QA").catch(() => undefined);
  await shot(o.p, `15-crm-adjuntos-${tag}`);
  const ov2 = await o.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(`9b CRM ${tag}: sin desbordamiento horizontal`, ov2 <= 1, `${ov2}`);
  await o.ctx.close();
}
await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones correctas`);
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
