/**
 * QA local (Playwright, pila demo aislada, Zadarma simulado): el enlace de asociado con el formato oficial
 * (https://zadarma.com/es/?ref= + 32 hex, valor FICTICIO) se acepta tal cual en el CRM, no se abre ni se solicita al proveedor
 * y NO se marca como comprobado. Sin credenciales ni enlaces reales.
 *   QA_PW_SARA=<contraseña ficticia del arnés> STACK_LOG=<registro de la pila> node scripts/mibe/qa-crm-enlace-formato-oficial.mjs
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";

const ready = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").filter((l) => l.startsWith('{"ready"')).pop());
if (!process.env.QA_PW_SARA) throw new Error("Falta QA_PW_SARA (contraseña ficticia del arnés; ver HUMAN_PW en server/elephantStack.testkit.ts).");
const FICTICIO = "https://zadarma.com/es/?ref=a1b2c3d4e5f60718293a4b5c6d7e8f90";
const problems = [];
const check = (c, m) => { console.log(`${c ? "OK   " : "FALLO"} ${m}`); if (!c) problems.push(m); };

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, locale: "es-ES" });
const pg = await ctx.newPage();
const pages = []; ctx.on("page", (p) => pages.push(p.url()));
const hosts = new Set(); const puts = []; const bodies = [];
pg.on("request", (r) => { try { hosts.add(new URL(r.url()).hostname); } catch { /* ignorar */ } if (r.method() === "PUT" && r.url().includes("partner-program")) puts.push(JSON.parse(r.postData() ?? "{}")); });
pg.on("response", async (r) => { if (r.url().includes("partner-program")) bodies.push(await r.text().catch(() => "")); });
pg.on("pageerror", (e) => check(false, `excepción: ${e.message.slice(0, 120)}`));

await pg.goto(ready.crm); await pg.waitForTimeout(1500);
await pg.getByLabel("Usuario o correo electrónico").fill("sara"); await pg.locator("#login-password").fill(process.env.QA_PW_SARA);
await pg.locator("button[type=submit]").click(); await pg.waitForTimeout(2500);
await pg.goto(`${ready.crm}#/plataforma/telefonia/socios`); await pg.waitForTimeout(2000);
const urlAntes = pg.url();
await pg.getByLabel(/Enlace de socio/).fill(FICTICIO);
check((await pg.getByLabel(/Enlace de socio/).inputValue()) === FICTICIO, "el campo acepta el enlace sin modificarlo");
await pg.getByRole("button", { name: "Guardar configuración" }).click();
await pg.getByRole("dialog").getByRole("button", { name: "Guardar", exact: true }).click();
check(await pg.getByText("Configuración guardada.").waitFor({ timeout: 15000 }).then(() => true, () => false), "se guarda sin error de validación");
check(puts.at(-1)?.referralUrl === FICTICIO, "el PUT lleva el enlace exacto, sin cambios");
check(!("referralVerifiedOn" in (puts.at(-1) ?? {})) || puts.at(-1).referralVerifiedOn === null, "no se envía ninguna fecha de comprobación");
check(pages.length === 0, "no se abre ninguna pestaña ni ventana");
check(pg.url() === urlAntes, "la página no navega a ningún sitio");
check(![...hosts].some((h) => /zadarma/.test(h)), "no se hace ninguna petición al proveedor");
check(await pg.getByTestId("referral-unverified").isVisible().catch(() => false), "queda «sin comprobar» (aviso visible)");
check((await pg.getByLabel(/Enlace comprobado en el panel/).inputValue()) === "", "el día de comprobación sigue vacío (no se marca la verificación)");
check(!(await pg.getByText(/Enlace entregable a empresas:/).first().innerText()).includes("sí"), "no es entregable");
const dom = await pg.content();
check(!dom.includes("a1b2c3d4e5f60718293a4b5c6d7e8f90"), "el código completo no aparece en la pantalla tras guardar");
check(dom.includes("zadarma.com/…8f90"), "se muestra solo el dominio y los 4 últimos caracteres");
check(bodies.every((t) => !t.includes("a1b2c3d4e5f60718293a4b5c6d7e8f90")), "ninguna respuesta del servidor contiene el código completo");
check(!(await pg.locator("a[href*='zadarma']").count()), "no hay ningún enlace clicable al proveedor");
await b.close();
console.log(problems.length ? `\n${problems.length} PROBLEMA(S)` : "\nSIN PROBLEMAS");
process.exit(problems.length ? 1 : 0);
