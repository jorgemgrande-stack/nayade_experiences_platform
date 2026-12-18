/**
 * Recorrido de ALCANCE «todas las empresas» y modo «sin analizar», desde la interfaz, con dos empresas ficticias
 * (QA local: QA_ACCESS=on QA_AV=unconfigured; sin servicio antivirus). Sin altas individuales de ninguna empresa.
 * Uso: node scripts/soporte/recorrido-alcance-todas.mjs <empresaA> <correoA> <empresaB> <correoB>
 * Cubre: puerta cerrada por defecto; operadores sin permiso sin controles; superadmin habilita el modo sin análisis (cancelar,
 * motivo corto, confirmar) y luego «todas»; ambas empresas adjuntan; archivo «Sin analizar» con aviso en cliente y CRM;
 * acceso directo cruzado denegado; exclusión expresa de B; revocación inmediata. Nada sale de la máquina.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const PORT = 8095, PW = "Panel-Segura-2026-qa!";
const OPS = { root: "Raiz-Segura-Prado-2026!", sara: "Monte-Gestion-Roble-7731", marta: "Soporte-Alba-Mar-5521" };
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas-alcance-todas";
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "alcance-"));
const FILE = path.join(tmp, "captura-ficticia.txt");
fs.writeFileSync(FILE, "Contenido ficticio de prueba\n");
const results = [];
const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond }); console.log(`${cond ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`); };
const ids = { A: `http://${TA}.localhost:${PORT}`, B: `http://${TB}.localhost:${PORT}`, CRM: `http://localhost:${PORT}` };
const browser = await chromium.launch();
const shot = async (p, name) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${name}.png` }); };
async function panelPage(origin, email) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  await p.goto(`${origin}/admin/login`);
  const st = await p.evaluate(async ([e, pw]) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) })).status, [email, PW]);
  if (st !== 200) throw new Error(`login ${origin} ${st}`);
  return { ctx, p };
}
async function crmPage(user) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(`${ids.CRM}/`);
  await p.fill("#login-user", user);
  await p.fill("#login-password", OPS[user]);
  try { await p.waitForFunction(() => { const b = document.querySelector("button[type=submit]"); return b && !b.disabled; }, null, { timeout: 60000 }); } catch (e) { await p.screenshot({ path: `${OUT}/error-login-${user}.png` }); console.log("BODY", (await p.locator("body").innerText()).slice(0, 400)); throw e; }
  await p.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
  await p.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
  await p.waitForTimeout(1200);
  return { ctx, p };
}
const openAccessPanel = async (p) => {
  await p.goto(`${ids.CRM}/#/soporte`);
  await p.reload();
  await p.waitForTimeout(2500);
  const box = p.locator("details.so-teams-box", { hasText: "Adjuntos por empresa" });
  if ((await box.count()) === 0) return null;
  if (!(await box.evaluate((d) => d.open))) await box.locator("summary").click();
  await p.waitForSelector('[data-testid="adjuntos-empresas"]');
  return p.getByTestId("adjuntos-empresas");
};
async function newTicket(p, origin, title) {
  await p.goto(`${origin}/admin/soporte`);
  await p.getByRole("button", { name: /Nueva incidencia/ }).click();
  await p.fill("#soporte-titulo", title);
  await p.fill("#soporte-detalle", "Incidencia ficticia para la prueba de aislamiento.");
  await p.getByRole("button", { name: /^Enviar$/ }).click();
  await p.waitForURL(/\/admin\/soporte\/\d+/, { timeout: 15000 });
  await p.waitForTimeout(2500);
  return Number(p.url().match(/soporte\/(\d+)/)[1]);
}
const canAttach = async (p) => (await p.locator('[data-testid="soporte-adjuntar"]').count()) > 0;


const dialogReason = async (p, reason) => {
  await p.waitForSelector('[role="dialog"] input');
  await p.fill('[role="dialog"] input', reason);
  await p.getByRole("button", { name: "Guardar" }).click();
};
const confirmDialog = async (p, label) => {
  await p.waitForSelector('[role="dialog"]');
  await p.locator("[role=dialog]").getByRole("button", { name: label, exact: true }).last().click();
};
const openDetails = async (p, text, testid) => {
  await p.goto(`${ids.CRM}/#/soporte`);
  await p.reload();
  await p.waitForTimeout(2500);
  const box = p.locator("details.so-teams-box", { hasText: text });
  if ((await box.count()) === 0) return false;
  if (!(await box.evaluate((d) => d.open))) await box.locator("summary").click();
  await p.waitForSelector(`[data-testid="${testid}"]`);
  return true;
};
const openBoth = async (p) => {
  await p.goto(`${ids.CRM}/#/soporte`);
  await p.reload();
  await p.waitForTimeout(2500);
  for (const [text, tid] of [["Antivirus de adjuntos", "adjuntos-antivirus"], ["Adjuntos por empresa", "adjuntos-alcance"]]) {
    const box = p.locator("details.so-teams-box", { hasText: text });
    if (!(await box.evaluate((d) => d.open))) await box.locator("summary").click();
    await p.waitForSelector(`[data-testid="${tid}"]`);
  }
};
const effective = async (p) => (await p.getByTestId("alcance-efectivo").innerText()).trim();
const tAfter = async (p) => p.waitForTimeout(900);
const filesStatus = (p, id) => p.evaluate(async (i) => (await fetch(`/api/trpc/support.files?input=${encodeURIComponent(JSON.stringify({ json: { id: i } }))}`)).status, id);

// 1. Por defecto: puerta cerrada, sin altas; ninguna empresa adjunta
const A = await panelPage(ids.A, EA);
const B = await panelPage(ids.B, EB);
const TKA = await newTicket(A.p, ids.A, "Alcance A");
const TKB = await newTicket(B.p, ids.B, "Alcance B");
ok("1a A: puerta cerrada, no se ofrece adjuntar", !(await canAttach(A.p)));
ok("1b B: puerta cerrada, no se ofrece adjuntar", !(await canAttach(B.p)));

// 2. Operadores sin permiso restringido: ven el estado sin controles
for (const u of ["sara", "marta"]) {
  const o = await crmPage(u);
  await openBoth(o.p);
  const eff = await effective(o.p);
  ok(`2 ${u}: ve «Cerrado» y ningún control de alcance ni de modo`, /Cerrado/.test(eff) && (await o.p.getByTestId("alcance-habilitar-todas").count()) === 0 && (await o.p.getByTestId("alcance-excluir").count()) === 0 && (await o.p.getByTestId("sin-analizar-habilitar").count()) === 0 && (await o.p.getByTestId("antivirus-activar").count()) === 0);
  if (u === "sara") await shot(o.p, "01-crm-administrador-solo-lectura-1440");
  await o.ctx.close();
}

// 3. Superadmin: modo sin análisis (cancelar, motivo corto, confirmar)
const root = await crmPage("root");
await openBoth(root.p);
await shot(root.p, "02-crm-superadmin-puerta-cerrada-1440");
ok("3a Superadmin: antivirus no se puede activar (sin servicio) y se explica", (await root.p.getByTestId("antivirus-activar").isDisabled()) && (await root.p.getByTestId("antivirus-bloqueo").count()) === 1);
await root.p.getByTestId("sin-analizar-habilitar").click();
await root.p.waitForSelector('[role="dialog"]');
await shot(root.p, "03-crm-confirmar-sin-analizar-1440");
await root.p.getByRole("button", { name: "Cancelar" }).click();
await tAfter(root.p);
ok("3b Cancelar no habilita nada", /Cerrado/.test(await effective(root.p)));
await root.p.getByTestId("sin-analizar-habilitar").click();
await confirmDialog(root.p, "Habilitar");
await dialogReason(root.p, "corto");
await tAfter(root.p);
ok("3c Un motivo corto no se acepta", (await root.p.getByTestId("sin-analizar-cerrar").count()) === 0);
await root.p.getByTestId("sin-analizar-habilitar").click();
await confirmDialog(root.p, "Habilitar");
await dialogReason(root.p, "Prueba local con datos ficticios");
await root.p.waitForSelector('[data-testid="sin-analizar-cerrar"]', { timeout: 10000 });
await openBoth(root.p);
ok("3d Modo sin análisis habilitado; el alcance sigue en «solo dadas de alta» (decisiones separadas)", /solo para las empresas dadas de alta/.test(await effective(root.p)));
await shot(root.p, "04-crm-modo-sin-analisis-solo-altas-1440");
await A.p.goto(`${ids.A}/admin/soporte/${TKA}`); await A.p.waitForTimeout(2500);
await B.p.goto(`${ids.B}/admin/soporte/${TKB}`); await B.p.waitForTimeout(2500);
ok("3e Sin altas ni «todas», ni A ni B adjuntan aunque el modo esté habilitado", !(await canAttach(A.p)) && !(await canAttach(B.p)));

// 4. «Todas las empresas»: cancelar, confirmar
await root.p.getByTestId("alcance-habilitar-todas").click();
await root.p.waitForSelector('[role="dialog"]');
await shot(root.p, "05-crm-confirmar-todas-1440");
await root.p.getByRole("button", { name: "Cancelar" }).click();
await tAfter(root.p);
ok("4a Cancelar no abre «todas»", (await root.p.getByTestId("alcance-habilitar-todas").count()) === 1);
await root.p.getByTestId("alcance-habilitar-todas").click();
await confirmDialog(root.p, "Habilitar");
await dialogReason(root.p, "Habilitación general temporal de Dirección");
await root.p.waitForSelector('[data-testid="alcance-cerrar-todas"]', { timeout: 10000 });
ok("4b Resultado: abierto para todas las empresas con caducidad visible", /Abierto para todas/.test(await effective(root.p)) && /hasta el/.test(await root.p.getByTestId("alcance-todas").innerText()));
await shot(root.p, "06-crm-todas-habilitadas-1440");

// 5. Ambas empresas adjuntan sin alta; archivo «Sin analizar» con aviso en cliente
const sendFrom = async (X, tk) => {
  await X.p.goto(`${X.origin}/admin/soporte/${tk}`);
  await X.p.waitForTimeout(2500);
  if (!(await canAttach(X.p))) return false;
  await X.p.setInputFiles('[data-testid="soporte-adjuntar"]', FILE);
  await X.p.waitForSelector("text=captura-ficticia.txt");
  await X.p.fill("#soporte-respuesta", "Adjunto ficticio.");
  await X.p.getByRole("button", { name: /Enviar respuesta/ }).click();
  await X.p.waitForTimeout(2500);
  return true;
};
A.origin = ids.A; B.origin = ids.B;
ok("5a A adjunta sin alta individual", await sendFrom(A, TKA));
ok("5b B adjunta sin alta individual", await sendFrom(B, TKB));
await shot(A.p, "07-cliente-A-sin-analizar-1440");
ok("5c El archivo de A se identifica «Sin analizar» (nunca limpio)", (await A.p.getByTestId("archivo-sin-analizar").count()) >= 1 && /Sin analizar/.test(await A.p.getByTestId("archivo-sin-analizar").first().innerText()));
await A.p.getByTestId("archivo-sin-analizar").first().click();
await A.p.waitForSelector('[role="alertdialog"]');
ok("5d Descargar muestra el aviso antes de descargar", /no ha sido analizado/.test(await A.p.locator("[role=alertdialog]").innerText()));
await shot(A.p, "08-cliente-A-aviso-descarga-1440");
let dlCancel = false;
try { const d = A.p.waitForEvent("download", { timeout: 2500 }); await A.p.locator("[role=alertdialog]").getByRole("button", { name: "Cancelar" }).click(); await d; dlCancel = true; } catch { dlCancel = false; }
ok("5e Cancelar el aviso no descarga nada", !dlCancel);
await A.p.getByTestId("archivo-sin-analizar").first().click();
await A.p.waitForSelector('[role="alertdialog"]');
const dl = A.p.waitForEvent("download", { timeout: 15000 });
await A.p.locator("[role=alertdialog]").getByRole("button", { name: "Descargar sin analizar", exact: true }).click();
let got = null; try { got = await dl; } catch { got = null; }
ok("5f Aceptando el aviso se descarga el archivo", !!got, got ? got.suggestedFilename() : "");
// CRM: el equipo lo ve «Sin analizar» y descarga con aviso
await root.p.goto(`${ids.CRM}/#/soporte`);
await root.p.waitForTimeout(2500);
await root.p.locator("tr", { hasText: "Alcance A" }).first().click();
await root.p.waitForSelector(".so-comment-form");
await root.p.waitForTimeout(2500);
ok("5g CRM: el archivo de A figura «Sin analizar»", (await root.p.getByTestId("archivo-sin-analizar").count()) >= 1);
await shot(root.p, "09-crm-ticket-A-sin-analizar-1440");
await root.p.getByTestId("archivo-sin-analizar").first().click();
await root.p.waitForSelector('[role="dialog"]');
ok("5h CRM: aviso antes de descargar", /NO ha sido analizado/i.test(await root.p.locator("[role=dialog]").innerText()));
await shot(root.p, "10-crm-aviso-descarga-1440");
await root.p.getByRole("button", { name: "Cancelar" }).click();

// 6. Acceso directo cruzado: B no alcanza los archivos del ticket de A
ok("6a B no alcanza la lista de archivos del ticket de A", (await filesStatus(B.p, TKA)) !== 200);
ok("6b A no alcanza la lista de archivos del ticket de B", (await filesStatus(A.p, TKB)) !== 200);
ok("6c A sí alcanza la de su ticket", (await filesStatus(A.p, TKA)) === 200);

// 7. Exclusión expresa de B: A sigue, B se corta al instante
await openBoth(root.p);
await root.p.getByLabel("Empresa a excluir").selectOption({ value: TB });
await root.p.getByTestId("alcance-excluir").click();
await confirmDialog(root.p, "Excluir");
await dialogReason(root.p, "Exclusión de prueba local de B");
await root.p.waitForSelector(`[data-testid="alcance-excluida-${TB}"]`, { timeout: 10000 });
await shot(root.p, "11-crm-B-excluida-1440");
await B.p.goto(`${ids.B}/admin/soporte/${TKB}`); await B.p.waitForTimeout(2500);
await A.p.goto(`${ids.A}/admin/soporte/${TKA}`); await A.p.waitForTimeout(2500);
ok("7a B excluida: ya no se ofrece adjuntar", !(await canAttach(B.p)));
ok("7b B excluida: su lista de archivos responde denegada", (await filesStatus(B.p, TKB)) !== 200);
ok("7c A sigue pudiendo adjuntar", await canAttach(A.p));
await shot(B.p, "12-cliente-B-excluida-1440");
await root.p.getByTestId("alcance-quitar-exclusion").click();
await confirmDialog(root.p, "Quitar");
await dialogReason(root.p, "Fin de la exclusión de prueba");
await root.p.waitForSelector(`[data-testid="alcance-excluida-${TB}"]`, { state: "detached", timeout: 10000 });
await B.p.goto(`${ids.B}/admin/soporte/${TKB}`); await B.p.waitForTimeout(2500);
ok("7d Quitar la exclusión restituye a B", await canAttach(B.p));

// 8. Revocación: cerrar «todas» corta a ambas; cerrar el modo corta todo
await root.p.getByTestId("alcance-cerrar-todas").click();
await confirmDialog(root.p, "Cerrar");
await dialogReason(root.p, "Fin de la prueba de alcance");
await root.p.waitForSelector('[data-testid="alcance-habilitar-todas"]', { timeout: 10000 });
await A.p.goto(`${ids.A}/admin/soporte/${TKA}`); await A.p.waitForTimeout(2500);
await B.p.goto(`${ids.B}/admin/soporte/${TKB}`); await B.p.waitForTimeout(2500);
ok("8a Cerrar «todas»: ni A ni B adjuntan", !(await canAttach(A.p)) && !(await canAttach(B.p)));
ok("8b Lo ya subido no es accesible tras cerrar", (await filesStatus(A.p, TKA)) !== 200);
await shot(A.p, "13-cliente-A-tras-cierre-1440");
await root.p.getByTestId("sin-analizar-cerrar").click();
await confirmDialog(root.p, "Cerrar");
await dialogReason(root.p, "Fin del modo sin análisis de prueba");
await root.p.waitForSelector('[data-testid="sin-analizar-habilitar"]', { timeout: 10000 });
await openBoth(root.p);
ok("8c Cerrado el modo: resultado «Cerrado»", /Cerrado/.test(await effective(root.p)));
await shot(root.p, "14-crm-todo-cerrado-1440");

await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones`);
process.exit(bad.length ? 1 : 0);
