/**
 * Recorrido de AISLAMIENTO de adjuntos por empresa, desde la interfaz, con dos empresas ficticias (QA local, QA_ACCESS=on).
 * Uso: node scripts/soporte/recorrido-aislamiento-empresa.mjs <empresaA> <correoA> <empresaB> <correoB>
 * Cliente A y B: sin alta no se ofrece adjuntar. Operadores: administrador y soporte ven el panel «Adjuntos por empresa»
 * SIN controles; el superadmin activa A (confirmación + motivo); solo A adjunta; B sigue sin; el superadmin desactiva A y
 * se corta al instante. Nada sale de la máquina.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const PORT = 8095, PW = "Panel-Segura-2026-qa!";
const OPS = { root: "Raiz-Segura-Prado-2026!", sara: "Monte-Gestion-Roble-7731", marta: "Soporte-Alba-Mar-5521" };
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas-aislamiento";
fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aisl-"));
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

// 1. Sin alta, ninguna empresa puede adjuntar (denegación por defecto)
const A = await panelPage(ids.A, EA);
const B = await panelPage(ids.B, EB);
const TKA = await newTicket(A.p, ids.A, "Aislamiento A");
const TKB = await newTicket(B.p, ids.B, "Aislamiento B");
ok("1a Cliente A: sin alta no se ofrece adjuntar", !(await canAttach(A.p)));
ok("1b Cliente B: sin alta no se ofrece adjuntar", !(await canAttach(B.p)));
await shot(A.p, "01-cliente-A-sin-adjuntos-1440");
const up0 = await A.p.evaluate(async (id) => (await fetch("/api/trpc/support.uploadFile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: { id, filename: "x.txt", contentBase64: "aGlq" } }) })).status, TKA);
ok("1c Subida directa de A rechazada en servidor", up0 === 403 || up0 === 404 || up0 === 400 || up0 === 401, `HTTP ${up0}`);

// 2. Operadores sin permiso restringido: ven el panel pero sin controles
for (const u of ["sara", "marta"]) {
  const o = await crmPage(u);
  const panel = await openAccessPanel(o.p);
  ok(`2 ${u}: ve «Adjuntos por empresa» vacío y sin controles de activar/desactivar`, panel && (await o.p.getByTestId("adjuntos-empresas-vacio").count()) === 1 && (await o.p.getByTestId("adjuntos-activar").count()) === 0 && (await o.p.getByTestId("adjuntos-desactivar").count()) === 0);
  if (u === "sara") await shot(o.p, "02-crm-administrador-solo-lectura-1440");
  await o.ctx.close();
}

// 3. El superadmin activa la empresa A desde la interfaz (confirmación + motivo)
const root = await crmPage("root");
let panel = await openAccessPanel(root.p);
ok("3a Superadmin: ve controles de activar", panel && (await root.p.getByTestId("adjuntos-activar").count()) === 1);
await root.p.getByLabel("Empresa a activar").selectOption({ value: TA });
await root.p.getByTestId("adjuntos-activar").click();
await root.p.waitForSelector('[role="dialog"]');
await shot(root.p, "03-crm-confirmar-activar-1440");
await root.p.getByRole("button", { name: "Cancelar" }).click();
await root.p.waitForTimeout(500);
ok("3b Cancelar la confirmación no activa nada", (await root.p.getByTestId(`adjuntos-empresa-${TA}`).count()) === 0);
await root.p.getByTestId("adjuntos-activar").click();
await root.p.getByRole("button", { name: "Activar", exact: true }).click();
await root.p.waitForSelector('[role="dialog"] input');
await root.p.fill('[role="dialog"] input', "corto");
await root.p.getByRole("button", { name: "Guardar" }).click();
await root.p.waitForTimeout(700);
ok("3c Un motivo corto no se acepta", (await root.p.getByTestId(`adjuntos-empresa-${TA}`).count()) === 0);
await root.p.getByTestId("adjuntos-activar").click();
await root.p.getByRole("button", { name: "Activar", exact: true }).click();
await root.p.waitForSelector('[role="dialog"] input');
await root.p.fill('[role="dialog"] input', "Prueba local con datos ficticios");
await root.p.getByRole("button", { name: "Guardar" }).click();
await root.p.waitForSelector(`[data-testid="adjuntos-empresa-${TA}"]`, { timeout: 10000 });
ok("3d A queda activada con su motivo y autor", /Prueba local con datos ficticios/.test(await root.p.getByTestId(`adjuntos-empresa-${TA}`).innerText()));
await shot(root.p, "04-crm-A-activada-1440");

// 4. Solo A adjunta; B sigue sin; el ticket de A se ve desde el CRM
await A.p.goto(`${ids.A}/admin/soporte/${TKA}`);
await A.p.waitForTimeout(2500);
ok("4a Cliente A: ya se ofrece adjuntar", await canAttach(A.p));
await A.p.setInputFiles('[data-testid="soporte-adjuntar"]', FILE);
await A.p.waitForSelector("text=captura-ficticia.txt");
await A.p.fill("#soporte-respuesta", "Adjunto ficticio de la empresa A.");
await A.p.getByRole("button", { name: /Enviar respuesta/ }).click();
await A.p.waitForTimeout(2500);
await shot(A.p, "05-cliente-A-con-adjunto-1440");
await B.p.goto(`${ids.B}/admin/soporte/${TKB}`);
await B.p.waitForTimeout(2500);
ok("4b Cliente B: sigue sin poder adjuntar", !(await canAttach(B.p)));
const bTrial = await B.p.evaluate(async (id) => (await fetch(`/api/trpc/support.files?input=${encodeURIComponent(JSON.stringify({ json: { id } }))}`)).status, TKA);
ok("4c B no alcanza los archivos del ticket de A", bTrial !== 200, `HTTP ${bTrial}`);
const root2 = root.p;
await root2.goto(`${ids.CRM}/#/soporte`);
await root2.waitForTimeout(2500);
await root2.locator("tr", { hasText: "Aislamiento A" }).first().click();
await root2.waitForSelector(".so-comment-form");
await root2.waitForTimeout(2500);
ok("4d El equipo ve el archivo de A (esperando el análisis o ya limpio)", (await root2.locator(".so-timeline", { hasText: "captura-ficticia.txt" }).count()) >= 1);
await shot(root2, "06-crm-ticket-A-con-adjunto-1440");

// 5. Revocación desde la interfaz: efecto inmediato
panel = await openAccessPanel(root2);
await root2.getByTestId("adjuntos-desactivar").click();
await root2.locator("[role=dialog]").getByRole("button", { name: "Desactivar", exact: true }).click();
await root2.waitForSelector('[role="dialog"] input');
await root2.fill('[role="dialog"] input', "Fin de la prueba local");
await root2.getByRole("button", { name: "Guardar" }).click();
await root2.waitForSelector('[data-testid="adjuntos-empresas-vacio"]', { timeout: 10000 });
ok("5a La empresa A vuelve a la lista vacía", true);
await A.p.goto(`${ids.A}/admin/soporte/${TKA}`);
await A.p.waitForTimeout(2500);
ok("5b Cliente A: tras la baja ya no se ofrece adjuntar", !(await canAttach(A.p)));
await shot(A.p, "07-cliente-A-tras-baja-1440");
const filesAfter = await A.p.evaluate(async (id) => (await fetch(`/api/trpc/support.files?input=${encodeURIComponent(JSON.stringify({ json: { id } }))}`)).status, TKA);
ok("5c La lista de archivos de A responde denegada", filesAfter !== 200, `HTTP ${filesAfter}`);
await root2.goto(`${ids.CRM}/#/soporte`);
await root2.reload();
await root2.waitForTimeout(2500);
await root2.locator("tr", { hasText: "Aislamiento A" }).first().click();
await root2.waitForTimeout(2500);
const chip = root2.locator(".so-timeline .so-file-chip", { hasText: "captura-ficticia.txt" }).first();
let denied = true;
try { const dl = root2.waitForEvent("download", { timeout: 4000 }); await chip.click(); await dl; denied = false; } catch { denied = true; }
ok("5d El equipo ya no descarga el archivo de A", denied);
await shot(root2, "08-crm-descarga-denegada-1440");

await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones`);
process.exit(bad.length ? 1 : 0);
