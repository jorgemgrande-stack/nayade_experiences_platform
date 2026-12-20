/**
 * Recorrido de CONFIRMAR LA RESOLUCIÓN y VALORAR el servicio (solo lo nuevo), con dos empresas ficticias en QA local.
 * Uso: node scripts/soporte/recorrido-cierre.mjs <empresaA> <correoA> <empresaB> <correoB>
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
const PORT = 8095, PW = "Panel-Segura-2026-qa!";
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas-soporte-cierre";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (name, cond, detail = "") => { results.push({ name, ok: !!cond }); console.log(`${cond ? "PASS" : "FAIL"} · ${name}${detail ? " · " + detail : ""}`); };
const origin = (t) => `http://${t}.localhost:${PORT}`;
const browser = await chromium.launch();
async function panel(t, email, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const p = await ctx.newPage();
  await p.goto(`${origin(t)}/admin/login`);
  const st = await p.evaluate(async ([e, pw]) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: e, password: pw }) })).status, [email, PW]);
  if (st !== 200) throw new Error(`login ${t} ${st}`);
  return { ctx, p };
}
const shot = async (p, name) => { await p.waitForTimeout(500); await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }); };
const seed = await (await fetch(`http://localhost:${PORT}/__qa/seed-cliente?tenant=${TA}&email=${encodeURIComponent(EA)}`)).json();
const A = await panel(TA, EA); const p = A.p;
await p.goto(`${origin(TA)}/admin/soporte/${seed.resolved}`);
await p.waitForSelector('[data-testid="soporte-cierre"]', { timeout: 30000 });
ok("resuelta: se ofrece confirmar y valorar", (await p.locator('[data-testid="soporte-confirmar"]').count()) === 1 && (await p.locator('[data-testid="soporte-valorar"]').count()) === 1);
ok("valorar exige elegir estrellas", await p.locator('[data-testid="soporte-valorar"]').isDisabled());
ok("resumen: sin confirmar y sin valorar", /Sin confirmar/.test(await p.locator('[data-testid="soporte-resumen-confirmacion"]').innerText()) && /Sin valorar/.test(await p.locator('[data-testid="soporte-resumen-valoracion"]').innerText()));
await shot(p, "01-resuelta-sin-confirmar");
await p.click('[data-testid="soporte-confirmar"]');
await p.waitForTimeout(600);
ok("advierte que cierra definitivamente", /se cerrará y ya no podrá reabrirse/.test(await p.locator("body").innerText()));
await shot(p, "00-aviso-de-cierre");
await p.getByRole("button", { name: "Sí, está resuelto" }).click();
await p.waitForSelector('[data-testid="soporte-confirmada"]', { timeout: 15000 });
ok("confirmación visible con fecha", /Has confirmado la resolución/.test(await p.locator('[data-testid="soporte-confirmada"]').innerText()));
await p.click('[data-testid="soporte-estrella-4"]');
ok("estrella elegida (accesible)", (await p.locator('[data-testid="soporte-estrella-4"]').getAttribute("aria-checked")) === "true");
await p.fill('textarea[aria-label="Comentario (opcional)"]', "Buena atención, gracias");
await p.locator('[data-testid="soporte-valorar"]').dblclick();
await p.waitForSelector('[data-testid="soporte-valoracion-hecha"]', { timeout: 15000 });
ok("valoración guardada y visible", /4 de 5/.test(await p.locator('[data-testid="soporte-valoracion-hecha"]').innerText()) && /Buena atención/.test(await p.locator('[data-testid="soporte-valoracion-hecha"]').innerText()));
ok("sin segundo formulario de valoración", (await p.locator('[data-testid="soporte-valorar"]').count()) === 0);
await shot(p, "02-confirmada-y-valorada");
await p.reload();
await p.waitForSelector('[data-testid="soporte-cierre"]', { timeout: 30000 });
ok("persistencia tras recargar (confirmación y valoración)", (await p.locator('[data-testid="soporte-confirmada"]').count()) === 1 && /4 de 5/.test(await p.locator('[data-testid="soporte-valoracion-hecha"]').innerText()));
ok("resumen: confirmada y valorada", /Confirmada/.test(await p.locator('[data-testid="soporte-resumen-confirmacion"]').innerText()) && /4 de 5/.test(await p.locator('[data-testid="soporte-resumen-valoracion"]').innerText()));
ok("la marca interna no sale en la conversación", !/Valoración 4\/5|Resolución confirmada por la empresa/.test(await p.locator('[data-testid="soporte-conversacion"]').innerText()));
// confirmada = cerrada: ya no se reabre ni se vuelve a confirmar
ok("cerrada tras confirmar: sin botón de confirmar ni formulario de reabrir", (await p.locator('[data-testid="soporte-confirmar"]').count()) === 0 && (await p.locator('textarea[aria-label="Motivo para reabrir"]').count()) === 0);
ok("el detalle muestra el estado cerrada", /Cerrada/.test(await p.locator("body").innerText()));
await shot(p, "03-cerrada");
// aislamiento
const B = await panel(TB, EB);
await B.p.goto(`${origin(TB)}/admin/soporte/${seed.resolved}`);
await B.p.waitForTimeout(3500);
ok("aislamiento: B no ve la incidencia ni su cierre", (await B.p.locator('[data-testid="soporte-cierre"]').count()) === 0 && !/Usuario sin acceso|Buena atención/.test(await B.p.locator("body").innerText()));
// móvil
const M = await panel(TA, EA, { width: 390, height: 844 });
await M.p.goto(`${origin(TA)}/admin/soporte/${seed.five}`);
await M.p.waitForTimeout(2500);
ok("móvil: sin desbordamiento horizontal", await M.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones correctas`);
process.exit(bad.length ? 1 : 0);
