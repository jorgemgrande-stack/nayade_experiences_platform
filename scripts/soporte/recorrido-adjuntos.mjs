/**
 * Recorrido de ADJUNTOS (fase 3) sobre la pila local aislada, con dos empresas de prueba.
 * Uso: node scripts/soporte/recorrido-adjuntos.mjs <empresaA> <correoA> <empresaB> <correoB>
 * Cliente A abre una incidencia y sube un archivo; el agente adjunta uno PÚBLICO y otro INTERNO; A solo ve y descarga el
 * público (y el suyo); B no ve nada de A. Capturas en OUT.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
const PORT = 8095, PW = "Panel-Segura-2026-qa!", OP = { user: "sara", pw: "Monte-Gestion-Roble-7731" };
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas";
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "adj-"));
const F = { cliente: path.join(tmp, "captura-cliente.txt"), publico: path.join(tmp, "guia-publica.pdf"), interno: path.join(tmp, "analisis-interno.csv") };
fs.writeFileSync(F.cliente, "Pantalla en blanco al abrir el calendario\n");
fs.writeFileSync(F.publico, "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\nCONTENIDO-PUBLICO");
fs.writeFileSync(F.interno, "campo,valor\nculpable,proveedor\nCONTENIDO-INTERNO,1\n");
const results = [];
const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond }); console.log(`${cond ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`); };
const ids = { A: `http://${TA}.localhost:${PORT}`, B: `http://${TB}.localhost:${PORT}`, CRM: `http://localhost:${PORT}` };
const browser = await chromium.launch();
const shot = async (p, name) => { await p.waitForTimeout(600); await p.screenshot({ path: `${OUT}/${name}.png` }); };
async function panelPage(origin, email, vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] }, acceptDownloads: true });
  const p = await ctx.newPage();
  await p.goto(`${origin}/admin/login`);
  const st = await p.evaluate(async ([e, pw]) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) })).status, [email, PW]);
  if (st !== 200) throw new Error(`login ${origin} ${st}`);
  return { ctx, p };
}
async function crmPage(vp = [1440, 900]) {
  const ctx = await browser.newContext({ viewport: { width: vp[0], height: vp[1] }, acceptDownloads: true });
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
const trpc = (p, proc, input) => p.evaluate(async ([proc, input]) => {
  const r = await fetch(`/api/trpc/${proc}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: input }) });
  return { status: r.status, text: (await r.text()).slice(0, 300) };
}, [proc, input]);

// 1. El cliente A abre la incidencia y sube un archivo con su primer mensaje
const A = await panelPage(ids.A, EA);
await A.p.goto(`${ids.A}/admin/soporte`);
await A.p.getByRole("button", { name: /Nueva incidencia/ }).click();
await A.p.fill("#soporte-titulo", "Calendario en blanco con adjuntos");
await A.p.fill("#soporte-detalle", "Se queda en blanco; adjunto una captura en el siguiente mensaje.");
await A.p.getByRole("button", { name: /^Enviar$/ }).click();
await A.p.waitForURL(/\/admin\/soporte\/\d+/, { timeout: 15000 });
const TICKET = Number(A.p.url().match(/soporte\/(\d+)/)[1]);
await A.p.setInputFiles('[data-testid="soporte-adjuntar"]', F.cliente);
await A.p.waitForSelector("text=captura-cliente.txt");
await shot(A.p, "01-cliente-archivo-pendiente-1440");
await A.p.fill("#soporte-respuesta", "Aquí va la captura que mencioné.");
await A.p.getByRole("button", { name: /Enviar respuesta/ }).click();
await A.p.waitForTimeout(2000);
ok("1 El cliente sube un archivo y lo envía con su mensaje", (await A.p.getByRole("button", { name: /captura-cliente\.txt/ }).count()) >= 1);
await shot(A.p, "02-cliente-archivo-enviado-1440");

// 2-3. El agente (CRM) ve el archivo del cliente y adjunta uno público y otro interno
const op = await crmPage();
await op.p.goto(`${ids.CRM}/#/soporte`);
await op.p.waitForTimeout(2500);
await op.p.locator("tr", { hasText: "Calendario en blanco con adjuntos" }).first().click();
await op.p.waitForSelector(".so-comment-form");
ok("2 El agente ve el archivo del cliente con su etiqueta Público", (await op.p.locator(".so-timeline .so-file-chip", { hasText: "captura-cliente.txt" }).count()) === 1);
const noteP = await op.p.getByTestId("adjuntar-visibilidad").innerText();
ok("3a Al adjuntar en modo público se dice «PÚBLICOS»", /PÚBLICOS/.test(noteP) && /la empresa podrá verlos/.test(noteP), noteP);
await op.p.setInputFiles('[data-testid="adjuntar"]', F.publico);
await op.p.waitForSelector(".so-attach-list >> text=guia-publica.pdf");
await op.p.fill(".so-comment-form textarea", "Le dejo una guía con los pasos.");
await shot(op.p, "03-crm-adjuntar-publico-1440");
await op.p.getByRole("button", { name: "Responder al cliente", exact: true }).click();
await op.p.waitForTimeout(2000);
await op.p.getByRole("radio", { name: "Añadir nota interna" }).click();
const noteI = await op.p.getByTestId("adjuntar-visibilidad").innerText();
ok("3b En modo interno se dice «INTERNOS» y que el cliente no los verá", /INTERNOS/.test(noteI) && /el cliente no podrá verlos/.test(noteI), noteI);
await op.p.setInputFiles('[data-testid="adjuntar"]', F.interno);
await op.p.waitForSelector(".so-attach-list >> text=analisis-interno.csv");
await op.p.fill(".so-comment-form textarea", "Análisis privado del fallo.");
await shot(op.p, "04-crm-adjuntar-interno-1440");
await op.p.getByRole("button", { name: "Guardar nota interna" }).click();
await op.p.waitForTimeout(2000);
const tl = op.p.locator(".so-timeline");
ok("3c La cronología muestra el público como Público y el interno como Interno",
  (await tl.locator(".so-file-chip", { hasText: "guia-publica.pdf" }).innerText()).includes("Público") && (await tl.locator(".so-file-chip", { hasText: "analisis-interno.csv" }).innerText()).includes("Interno"));
await shot(op.p, "05-crm-cronologia-adjuntos-1440");
const dl = op.p.waitForEvent("download");
await tl.locator(".so-file-chip", { hasText: "analisis-interno.csv" }).click();
const dlf = await dl;
ok("3d El agente descarga el interno y el contenido coincide", fs.readFileSync(await dlf.path(), "utf8").includes("CONTENIDO-INTERNO"), dlf.suggestedFilename());

// 4. El cliente A solo ve y descarga los públicos
await A.p.goto(`${ids.A}/admin/soporte/${TICKET}`);
await A.p.waitForTimeout(2500);
const main = await A.p.locator("main").innerText();
ok("4a El cliente ve el archivo público y el suyo", /guia-publica\.pdf/.test(main) && /captura-cliente\.txt/.test(main));
ok("4b El cliente NO ve el archivo interno ni su nota", !/analisis-interno/.test(main) && !/Análisis privado/.test(main));
await shot(A.p, "06-cliente-solo-publicos-1440");
const d2 = A.p.waitForEvent("download");
await A.p.getByRole("button", { name: /guia-publica\.pdf/ }).click();
const f2 = await d2;
ok("4c El cliente descarga el público con su contenido", fs.readFileSync(await f2.path(), "utf8").includes("CONTENIDO-PUBLICO"), f2.suggestedFilename());
// ids reales de los adjuntos (lista del equipo)
const list = await op.p.evaluate(async (t) => (await (await fetch(`/cp/v1/tickets/${t}/attachments`, { credentials: "include" })).json()).attachments, TICKET);
const internalId = list.find((x) => x.fileName === "analisis-interno.csv")?.id;
const r1 = await trpc(A.p, "support.downloadFile", { id: TICKET, fileId: internalId });
ok("4d El cliente no puede descargar el interno ni conociendo su id", r1.status >= 400 && !/CONTENIDO-INTERNO/.test(r1.text), `${r1.status}`);

// 5. La otra empresa (B) no ve nada de A
const B = await panelPage(ids.B, EB);
await B.p.goto(`${ids.B}/admin/soporte/${TICKET}`);
await B.p.waitForTimeout(2500);
const bMain = await B.p.locator("main").innerText();
ok("5a La empresa B no ve el ticket ni los archivos de A", !/guia-publica|captura-cliente|Calendario en blanco/.test(bMain));
const publicId = list.find((x) => x.fileName === "guia-publica.pdf")?.id;
const r2 = await trpc(B.p, "support.downloadFile", { id: TICKET, fileId: publicId });
ok("5b La empresa B no descarga el público de A", r2.status >= 400 && !/CONTENIDO-PUBLICO/.test(r2.text), `${r2.status}`);
await shot(B.p, "07-empresa-b-sin-acceso-1440");

// 5c. Word y Excel: se admiten los normales y se rechaza el que lleva macros
const CTX = (main, t) => `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="${main}" ContentType="${t}"/></Types>`;
const office = async (kind, extra = {}) => {
  const z = new JSZip();
  const doc = kind === "docx";
  z.file("[Content_Types].xml", CTX(doc ? "/word/document.xml" : "/xl/workbook.xml", doc ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"));
  z.file(doc ? "word/document.xml" : "xl/workbook.xml", "<doc>CONTENIDO-OFFICE</doc>");
  for (const [k, v] of Object.entries(extra)) z.file(k, v);
  return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
};
fs.writeFileSync(path.join(tmp, "informe.docx"), await office("docx"));
fs.writeFileSync(path.join(tmp, "cuentas.xlsx"), await office("xlsx"));
fs.writeFileSync(path.join(tmp, "macro.docx"), await office("docx", { "word/vbaProject.bin": Buffer.alloc(32, 9) }));
await A.p.goto(`${ids.A}/admin/soporte/${TICKET}`);
await A.p.waitForTimeout(2000);
await A.p.setInputFiles('[data-testid="soporte-adjuntar"]', [path.join(tmp, "informe.docx"), path.join(tmp, "cuentas.xlsx")]);
await A.p.waitForSelector("text=informe.docx");
await A.p.waitForSelector("text=cuentas.xlsx");
ok("5c Word y Excel normales se adjuntan desde el panel del cliente", true);
await A.p.setInputFiles('[data-testid="soporte-adjuntar"]', path.join(tmp, "macro.docx"));
await A.p.waitForTimeout(2500);
ok("5d Un Word con macros se rechaza y no queda adjunto", (await A.p.locator("text=macro.docx").count()) === 0);
await shot(A.p, "10-cliente-office-y-macro-rechazado-1440");
await A.p.fill("#soporte-respuesta", "Informe y cuentas adjuntos.");
await A.p.getByRole("button", { name: /Enviar respuesta/ }).click();
await A.p.waitForTimeout(2000);
const d3 = A.p.waitForEvent("download");
await A.p.getByRole("button", { name: /cuentas\.xlsx/ }).click();
const f3 = await d3;
ok("5e El XLSX se descarga con su extensión y contenido", f3.suggestedFilename() === "cuentas.xlsx" && fs.statSync(await f3.path()).size > 100, f3.suggestedFilename());

// 6. Capturas responsive del cliente y del CRM
for (const [tag, w, h] of [["768", 768, 1024], ["390", 390, 844]]) {
  const c = await panelPage(ids.A, EA, [w, h]);
  await c.p.goto(`${ids.A}/admin/soporte/${TICKET}`); await c.p.waitForTimeout(2500);
  await shot(c.p, `08-cliente-adjuntos-${tag}`);
  const ov = await c.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(`6 Cliente ${tag}: sin desbordamiento horizontal`, ov <= 1, `${ov}`);
  await c.ctx.close();
  const o = await crmPage([w, h]);
  await o.p.goto(`${ids.CRM}/#/soporte`); await o.p.waitForTimeout(2500);
  await o.p.locator("tr, .so-card, a", { hasText: "Calendario en blanco con adjuntos" }).first().click().catch(() => {});
  await o.p.waitForTimeout(1500);
  await shot(o.p, `09-crm-adjuntos-${tag}`);
  await o.ctx.close();
}
await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones correctas`);
fs.writeFileSync(`${OUT}/resultado.json`, JSON.stringify(results, null, 1));
process.exit(bad.length ? 1 : 0);
