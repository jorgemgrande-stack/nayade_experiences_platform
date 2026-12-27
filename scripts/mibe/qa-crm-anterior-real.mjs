/**
 * QA local (Playwright, pila demo aislada, Zadarma simulado): (1) respuestas HTTP explícitas del plano de control SIN sesión y
 * (2) un build REAL anterior del CRM (3b70b289, sin el campo de comprobación del enlace) contra el Core nuevo (#1430).
 *   QA_PW_SARA=<contraseña ficticia del arnés> STACK_LOG=<registro de la pila> node scripts/mibe/qa-crm-anterior-real.mjs
 * El CRM debe compilarse con VITE_CP_URL=http://localhost:8085 y servirse con DEMO_CRM_DIST.
 */
import { chromium } from "@playwright/test"; import fs from "node:fs";
const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG,"utf8").split("\n").filter(l=>l.startsWith('{"ready"')).pop());
const out = [];
// 1 · sin sesión: respuesta HTTP explícita del plano de control (no un fallo de red)
const base = ready.crm.replace(/\/$/, "");
for (const [m, p, body] of [["GET", "/cp/v1/telephony/partner-program"], ["PUT", "/cp/v1/telephony/partner-program", { model: "partner_program" }], ["GET", "/cp/v1/telephony/companies"]]) {
  const r = await fetch(base + p, { method: m, headers: { "content-type": "application/json", origin: base }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  out.push(`SIN SESIÓN ${m} ${p} → HTTP ${r.status} ${t.slice(0, 80)} (contiene enlace/campos: ${/referral|zadarma\.com/.test(t)})`);
}
// 2 · CRM anterior REAL (3b70b289) contra el Core nuevo
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
const puts = []; pg.on("request", (r) => { if (r.method() === "PUT" && r.url().includes("partner-program")) puts.push(r.postData() ?? ""); });
pg.on("pageerror", (e) => out.push("EXCEPCION " + e.message));
await pg.goto(ready.crm); await pg.waitForTimeout(1500);
await pg.getByLabel("Usuario o correo electrónico").fill("sara"); await pg.locator("#login-password").fill(process.env.QA_PW_SARA);
await pg.locator("button[type=submit]").click(); await pg.waitForTimeout(2500);
await pg.goto(ready.crm + "#/plataforma/telefonia/socios"); await pg.waitForTimeout(2000);
await pg.getByLabel(/Enlace de socio/).fill("https://my.zadarma.com/registration/?ref=QA-FICTICIO-UNO");
await pg.getByRole("button", { name: "Guardar configuración" }).click();
await pg.getByRole("dialog").getByRole("button", { name: "Guardar", exact: true }).click();
out.push("CRM anterior real guarda sobre Core nuevo: " + await pg.getByText("Configuración guardada.").waitFor({ timeout: 8000 }).then(() => true, () => false));
out.push("el PUT lleva referralVerifiedOn: " + puts.some((x) => x.includes("referralVerifiedOn")));
out.push("campo de comprobación en pantalla: " + await pg.getByLabel(/Enlace comprobado en el panel/).count());
const prep = await pg.getByLabel("Preparación del programa de socios").innerText();
out.push("Preparación: " + prep.replace(/\n+/g, " | ").slice(0, 400));
out.push("entregable: " + (await pg.getByText(/Enlace entregable a empresas:/).first().innerText()).trim());
await b.close(); console.log(out.join("\n"));
