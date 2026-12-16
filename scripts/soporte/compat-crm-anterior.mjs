/** CRM ANTERIOR (sin esta PR) contra el Core NUEVO. Uso: node compat-crm-anterior.mjs <empresaA> <correoA> */
import { chromium } from "@playwright/test";
import fs from "node:fs";
const PORT = 8095, PW = "Panel-Segura-2026-qa!", OP = { user: "sara", pw: "Monte-Gestion-Roble-7731" };
const [TA, EA] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase1/capturas";
const A = `http://${TA}.localhost:${PORT}`, CRM = `http://localhost:${PORT}`;
const res = []; const ok = (n, c, d = "") => { res.push({ n, ok: !!c, d }); console.log(`${c ? "PASS" : "FAIL"} · ${n}${d ? " · " + d : ""}`); };
const b = await chromium.launch();
const cc = await b.newContext({ viewport: { width: 1440, height: 900 } }); const cp = await cc.newPage();
await cp.goto(`${A}/admin/login`);
await cp.evaluate(async ([e, pw]) => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) }), [EA, PW]);
await cp.goto(`${A}/admin/soporte`); await cp.getByRole("button", { name: /Nueva incidencia/ }).click();
await cp.fill("#soporte-titulo", "Compat: CRM anterior"); await cp.fill("#soporte-detalle", "Prueba de compatibilidad con el CRM anterior.");
await cp.getByRole("button", { name: /^Enviar$/ }).click(); await cp.waitForURL(/\/admin\/soporte\/\d+/);
const id = Number(cp.url().match(/soporte\/(\d+)/)[1]);
const oc = await b.newContext({ viewport: { width: 1440, height: 900 } }); const op = await oc.newPage();
const errs = []; op.on("pageerror", (e) => errs.push(String(e)));
await op.goto(`${CRM}/`); await op.fill("#login-user", OP.user); await op.fill("#login-password", OP.pw);
await op.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click(); await op.waitForSelector("#login-user", { state: "detached" });
await op.goto(`${CRM}/#/soporte`); await op.waitForTimeout(2500);
ok("lista del CRM anterior carga con el Core nuevo", (await op.locator("tr", { hasText: "Compat: CRM anterior" }).count()) >= 1);
await op.screenshot({ path: `${OUT}/compat-crm-anterior-bandeja-1440.png` });
await op.locator("tr", { hasText: "Compat: CRM anterior" }).first().click(); await op.waitForTimeout(1500);
const nota = op.locator("input[type=checkbox]").first();
await op.fill("textarea", "Respuesta pública desde el CRM anterior.");
if (await nota.isChecked().catch(() => false)) await nota.uncheck();
await op.getByRole("button", { name: /Enviar|Responder|Comentar/ }).last().click(); await op.waitForTimeout(2000);
// el cliente la ve
await cp.goto(`${A}/admin/soporte/${id}`); await cp.waitForTimeout(2500);
ok("el cliente ve la respuesta enviada desde el CRM anterior", /Respuesta pública desde el CRM anterior/.test(await cp.locator("main").innerText()));
// nota interna oculta
await op.fill("textarea", "NOTA PRIVADA compat"); if (!(await nota.isChecked())) await nota.check();
await op.getByRole("button", { name: /Enviar|Responder|Comentar|Guardar/ }).last().click(); await op.waitForTimeout(1500);
await cp.reload(); await cp.waitForTimeout(2500);
ok("la nota interna sigue oculta al cliente", !/NOTA PRIVADA compat/.test(await cp.locator("main").innerText()));
// el cliente abre → acuse; el CRM anterior sigue renderizando
await op.reload(); await op.waitForTimeout(2500); await op.goto(`${CRM}/#/soporte`); await op.waitForTimeout(1500); await op.locator("tr", { hasText: "Compat: CRM anterior" }).first().click(); await op.waitForTimeout(1500);
const tl = await op.locator("main").innerText();
ok("el CRM anterior sigue mostrando el ticket tras el acuse de lectura", /Compat: CRM anterior/.test(tl) && errs.length === 0, errs.join("|").slice(0, 120));
ok("limitación conocida: línea «Nota interna» vacía por el acuse", (tl.match(/Nota interna/g) ?? []).length >= 2);
await op.screenshot({ path: `${OUT}/compat-crm-anterior-detalle-1440.png` });
fs.writeFileSync(`${OUT}/compat-crm-anterior.json`, JSON.stringify(res, null, 1));
console.log(`${res.filter((r) => r.ok).length}/${res.length}`); await b.close();
