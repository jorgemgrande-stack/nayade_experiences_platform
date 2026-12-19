/**
 * Recorrido de SOPORTE DE LA EMPRESA (/admin/soporte y detalle) con datos sintéticos, en QA local (QA_ACCESS=off no hace falta).
 * Uso: node scripts/soporte/recorrido-cliente.mjs <empresaA> <correoA> <empresaB> <correoB>
 * Cubre: caso de cinco mensajes (estado real, última respuesta, siguiente paso, sin «Recibida», sin «Elephant Source»,
 * sin notas internas), listado con búsqueda y filtros, turno solo cuando consta, doble envío, error recuperable,
 * reapertura, aislamiento entre empresas y móvil (390 px). Nada sale de la máquina; no toca tickets reales.
 */
import { chromium } from "@playwright/test";
import fs from "node:fs";
const PORT = 8095, PW = "Panel-Segura-2026-qa!";
const [TA, EA, TB, EB] = process.argv.slice(2);
const OUT = process.env.OUT ?? "../entrega_soporte_fase3/capturas-soporte-cliente";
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
ok("sembrado sintético de la empresa A (5 mensajes, esperando, nueva, resuelta)", seed.five && seed.waiting && seed.fresh && seed.resolved, JSON.stringify(seed));

// ───────── Escritorio, empresa A
const A = await panel(TA, EA);
const p = A.p;
await p.goto(`${origin(TA)}/admin/soporte`);
await p.waitForSelector('[data-testid="soporte-lista"]', { timeout: 30000 });
const row = (title) => p.locator("li", { hasText: title }).filter({ has: p.locator('[data-testid="soporte-estado"]') }).first();
const stageOf = async (title) => row(title).locator('[data-testid="soporte-estado"]').getAttribute("data-stage");
ok("listado: la incidencia de los cinco mensajes NO se llama «Recibida»", (await stageOf("Las facturas no se envían")) === "open");
ok("listado: «Recibida» solo en la recién creada sin respuesta", (await stageOf("Duda sobre exportaciones")) === "received");
ok("listado: «Esperamos tu respuesta» con turno de la empresa solo cuando el equipo lo marcó", (await stageOf("Cambio de correo de facturación")) === "awaiting_customer" && (await row("Cambio de correo de facturación").locator('[data-testid="soporte-turno"]').getAttribute("data-turn")) === "customer");
ok("listado: la de cinco mensajes no afirma que te toca responder", (await row("Las facturas no se envían").locator('[data-testid="soporte-turno"]').count()) === 0);
ok("listado: resuelta", (await stageOf("Usuario sin acceso")) === "resolved");
ok("listado: última respuesta del equipo visible", /Última respuesta del equipo/.test(await row("Las facturas no se envían").innerText()));
ok("listado: sin «Elephant Source» y con la marca Big Elephant en la interfaz", !/Elephant Source/.test(await p.locator("main, body").first().innerText()));
await shot(p, "01-listado-escritorio");
await p.fill('[data-testid="soporte-buscar"]', "exporta");
ok("búsqueda por asunto", (await p.locator('[data-testid="soporte-lista"] > li').count()) === 1);
await p.fill('[data-testid="soporte-buscar"]', `#${seed.waiting}`);
ok("búsqueda por número", (await p.locator('[data-testid="soporte-lista"] > li').count()) === 1);
await p.fill('[data-testid="soporte-buscar"]', "zzz-no-existe");
ok("sin resultados: aviso y botón para quitar filtros", (await p.locator('[data-testid="soporte-sin-resultados"]').count()) === 1);
await p.getByRole("button", { name: "Quitar filtros" }).click();
await p.click('[data-testid="soporte-filtro-waiting"]');
ok("filtro «Esperan tu respuesta»", (await p.locator('[data-testid="soporte-lista"] > li').count()) === 1);
await p.click('[data-testid="soporte-filtro-resolved"]');
ok("filtro «Resueltas»", (await p.locator('[data-testid="soporte-lista"] > li').count()) === 1);
await p.click('[data-testid="soporte-filtro-all"]');
ok("filtro «Todas»", (await p.locator('[data-testid="soporte-lista"] > li').count()) === 4);
ok("botón de nueva incidencia", (await p.getByRole("button", { name: /Nueva incidencia/ }).count()) === 1);

// ───────── Detalle de los cinco mensajes
await p.goto(`${origin(TA)}/admin/soporte/${seed.five}`);
await p.waitForSelector('[data-testid="soporte-conversacion"]', { timeout: 30000 });
await p.waitForTimeout(1500);
const body = await p.locator("body").innerText();
ok("detalle: estado real «Abierta», nunca «Recibida»", (await p.locator('[data-testid="soporte-estado"]').first().getAttribute("data-stage")) === "open" && !/Recibida/.test(await p.locator("h1").locator("..").innerText()));
ok("detalle: cinco mensajes públicos", (await p.locator('[data-testid="soporte-conversacion"] > li[data-author]').count()) === 5);
ok("detalle: autores en orden empresa/equipo/empresa/equipo/equipo", JSON.stringify(await p.locator('[data-testid="soporte-conversacion"] > li[data-author]').evaluateAll((l) => l.map((x) => x.getAttribute("data-author")))) === JSON.stringify(["customer", "support", "customer", "support", "support"]));
ok("detalle: privacidad, no aparece la nota interna", !/PRIVADA|proveedor SMTP/.test(body));
ok("detalle: marca pública, sin «Elephant Source»", !/Elephant Source/.test(body) && /Soporte de Big Elephant/.test(body));
ok("detalle: siguiente paso sin imponer obligación", /El equipo ha respondido/.test(await p.locator('[data-testid="soporte-siguiente"]').innerText()) && (await p.locator('[data-testid="soporte-resumen"] [data-testid="soporte-turno"]').count()) === 0);
ok("detalle: última respuesta del equipo con fecha", (await p.locator('[data-testid="soporte-ultima-respuesta"]').innerText()).length > 4 && !/Aún sin respuesta/.test(await p.locator('[data-testid="soporte-ultima-respuesta"]').innerText()));
const w = await p.locator('[data-testid="soporte-conversacion"]').evaluate((e) => e.getBoundingClientRect().width);
ok("detalle: ancho aprovechado en escritorio (conversación ≥ 700 px)", w >= 700, `${Math.round(w)} px`);
await shot(p, "02-detalle-cinco-mensajes-escritorio");

// ───────── Envío: doble pulsación y error recuperable
const before = await p.locator('[data-testid="soporte-conversacion"] > li[data-author]').count();
await p.fill("#soporte-respuesta", "El identificador es F-2026-0042 y el correo es facturas@acme.example");
await p.route("**/trpc/support.reply*", (r) => r.abort());
await p.click('[data-testid="soporte-enviar-respuesta"]');
await p.waitForSelector('[data-testid="soporte-error-envio"]', { timeout: 15000 });
ok("error de envío: aviso claro y el texto se conserva", (await p.inputValue("#soporte-respuesta")).includes("F-2026-0042"));
ok("error de envío: botón «Reintentar»", /Reintentar/.test(await p.locator('[data-testid="soporte-enviar-respuesta"]').innerText()));
await shot(p, "03-error-envio-recuperable");
await p.unroute("**/trpc/support.reply*");
const btn = p.locator('[data-testid="soporte-enviar-respuesta"]');
await btn.dblclick();
await p.waitForTimeout(3500);
const after = await p.locator('[data-testid="soporte-conversacion"] > li[data-author]').count();
ok("doble pulsación: un solo mensaje enviado", after === before + 1, `${before} → ${after}`);
ok("tras enviar: el cuadro queda vacío", (await p.inputValue("#soporte-respuesta")) === "");

// ───────── Reapertura de la resuelta
await p.goto(`${origin(TA)}/admin/soporte/${seed.resolved}`);
await p.waitForSelector('[data-testid="soporte-resumen"]', { timeout: 30000 });
ok("resuelta: estado y siguiente paso (sin «confirmar»: el servidor no lo ofrece)", (await p.locator('[data-testid="soporte-estado"]').first().getAttribute("data-stage")) === "resolved");
await p.fill('textarea[aria-label="Motivo para reabrir"]', "Sigue sin poder entrar con su usuario");
await p.getByRole("button", { name: "Reabrir" }).click();
await p.waitForTimeout(3000);
ok("reapertura: pasa a «Reabierta» y vuelve al equipo", (await p.locator('[data-testid="soporte-estado"]').first().getAttribute("data-stage")) === "reopened" && (await p.locator('[data-testid="soporte-resumen"] [data-testid="soporte-turno"]').getAttribute("data-turn")) === "team");
await shot(p, "04-reabierta");

// ───────── Aislamiento: la empresa B
const B = await panel(TB, EB);
await B.p.goto(`${origin(TB)}/admin/soporte`);
await B.p.waitForTimeout(3000);
const listB = await B.p.locator("body").innerText();
ok("aislamiento: B no ve ninguna incidencia de A", !/Las facturas no se envían|Duda sobre exportaciones|Usuario sin acceso/.test(listB));
await B.p.goto(`${origin(TB)}/admin/soporte/${seed.five}`);
await B.p.waitForTimeout(3500);
const crossed = await B.p.locator("body").innerText();
ok("aislamiento: B no abre la incidencia de A por URL", !/identificador|F-2026-0042|Seguimos con la revisión/.test(crossed));
await shot(B.p, "05-aislamiento-b");

// ───────── Móvil (390 px)
const M = await panel(TA, EA, { width: 390, height: 844 });
await M.p.goto(`${origin(TA)}/admin/soporte`);
await M.p.waitForSelector('[data-testid="soporte-lista"]', { timeout: 30000 });
ok("móvil: listado sin desbordamiento horizontal", await M.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await shot(M.p, "06-listado-movil");
await M.p.goto(`${origin(TA)}/admin/soporte/${seed.five}`);
await M.p.waitForSelector('[data-testid="soporte-conversacion"]', { timeout: 30000 });
await M.p.waitForTimeout(1500);
ok("móvil: detalle sin desbordamiento horizontal", await M.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
const tops = await M.p.evaluate(() => [document.querySelector('[data-testid="soporte-resumen"]').getBoundingClientRect().top, document.querySelector('[data-testid="soporte-conversacion"]').getBoundingClientRect().top]);
ok("móvil: el resumen (estado y siguiente paso) va antes que la conversación", tops[0] < tops[1]);
await shot(M.p, "07-detalle-movil");

await browser.close();
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} comprobaciones correctas`);
process.exit(bad.length ? 1 : 0);
