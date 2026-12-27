/**
 * QA local de la revisión de discrepancias del consumo de llamadas, DESDE LA INTERFAZ (Playwright, Chromium), contra la pila
 * aislada de scripts/mibe/demo-stack.mts (Zadarma SIMULADO, MySQL local, dominios *.localhost). Datos ficticios: dos llamadas con
 * lecturas discrepantes insertadas en la base de la empresa de demostración. Ni una llamada, ni proveedor, ni cobro, ni correo.
 *
 *   OUT=<carpeta> VP=1440|768|390 [SOLO_VERIFICAR=1] MYSQL_CONTAINER=<contenedor local> node scripts/mibe/qa-consumo-llamadas.mjs
 */
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CRM = process.env.DEMO_CRM ?? "http://localhost:8085";
const OUT = process.env.OUT ?? "capturas-consumo";
const W = Number(process.env.VP ?? 1440);
const DB = process.env.MYSQL_CONTAINER ?? "reconc_mysql";
const PW = process.env.MYSQL_PW ?? "ci_only";
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const problems = [];
let n = 0;
const ok = (m) => { results.push(`OK    ${m}`); console.log(`OK    ${m}`); };
const bad = (m) => { problems.push(m); results.push(`FALLO ${m}`); console.log(`FALLO ${m}`); };
const check = (cond, m) => (cond ? ok(m) : bad(m));
const sql = (db, q) => execSync(`docker exec -i ${DB} mysql -uroot -p${PW} -N ${db ? db : ""}`, { input: q, encoding: "utf8" }).trim();

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: W <= 390 ? 844 : W <= 768 ? 1024 : 900 }, isMobile: W <= 390, hasTouch: W <= 768, locale: "es-ES" });
const page = await ctx.newPage();
const NOISE = /\/cp\/v1\/(domain-center|tickets|incidents|backups|implementations|finance|auth\/session)|\/api\/ghl\/inbox\/stream/;
page.on("requestfailed", (r) => console.log("REQFAIL", r.method(), r.url().replace(/\?.*$/, "").slice(0, 140), r.failure()?.errorText));
page.on("pageerror", (e) => bad(`excepción: ${e.message.slice(0, 160)}`));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) bad(`consola: ${m.text().replace(/\s+/g, " ").slice(0, 160)}`); });
page.on("response", (r) => { if (r.status() >= 500 && !NOISE.test(r.url())) bad(`HTTP ${r.status()} ${r.url().replace(/\?.*$/, "").slice(0, 120)}`); });
const snap = async (name, p = page) => { n += 1; await p.waitForTimeout(500); await p.screenshot({ path: path.join(OUT, `${String(n).padStart(2, "0")}-${name}-${W}.png`), fullPage: false }); };
const go = async (hash) => { await page.goto(`${CRM}/#/${hash}`); await page.waitForTimeout(1100); };

// Sesión y activación de Elephant Voice (que incluye la telefonía) por la interfaz, como lo haría una persona
await page.goto(CRM + "/");
await page.fill("#login-user", process.env.DEMO_USER ?? "root");
await page.fill("#login-password", process.env.DEMO_PW ?? "Raiz-Segura-Prado-2026!");
await page.getByRole("button", { name: /entrar|acceder|iniciar/i }).first().click();
await page.waitForSelector("#login-user", { state: "detached", timeout: 20000 });
await page.waitForTimeout(1200);
await go("mi-big-elephant/connect");
await page.fill("#mibe-search", "voice");
const card = page.locator('[data-product="connect-voice"]');
if (await card.getByRole("button", { name: /^Activar/ }).count()) {
await card.getByRole("button", { name: /^Activar/ }).click();
await page.waitForSelector("text=Confirmar operación");
await page.getByRole("button", { name: "Activar", exact: true }).last().click();
await page.waitForSelector('[data-product="connect-voice"] >> text=/Licencia activa/', { timeout: 15000 });
await card.getByRole("button", { name: /Marcar configuración completada/ }).click();
await page.waitForSelector('[data-product="connect-voice"] >> text=/Operativo/', { timeout: 15000 });
}
ok("Elephant Voice activado y operativo desde Mi Big Elephant");
await go("mi-big-elephant/modulo/telephony");
await page.getByRole("button", { name: /Abrir Telefonía/ }).click();
await page.waitForURL(/\.localhost:\d+\/admin/, { timeout: 25000 });
await page.waitForSelector("[data-corporate-bar]", { timeout: 25000 });
const base = new URL(page.url()).origin;
const tenant = new URL(base).hostname.replace(".localhost", "");

const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString().slice(0, 19).replace("T", " ");
const figuresDb = (db, since) => {
  const w = since ? `WHERE occurred_at >= '${since}'` : "";
  const rows = sql(db, `SELECT direction, COUNT(*), COALESCE(SUM(seconds),0) FROM zadarma_call_usage ${w} GROUP BY direction`).split("\n").filter(Boolean).map((l) => l.split(/\s+/));
  const pick = (d) => { const x = rows.find((q) => q[0] === d); return x ? [Number(x[1]), Number(x[2])] : [0, 0]; };
  return { in: pick("in"), out: pick("out") };
};
const checkRegistered = async (db, when) => {
  const box = page.getByTestId("usage-registered");
  await box.waitFor({ timeout: 15000 });
  for (const [value, since, label] of [["month", monthStart, "este mes"], ["all", null, "todo el registro"]]) {
    await box.locator("select").selectOption(value);
    await page.waitForTimeout(900);
    const split = (await page.getByTestId("usage-split").innerText()).replace(/\s+/g, " ");
    const m = split.match(/Entrantes: (\d+) llamadas · (\d+) s\. Salientes: (\d+) llamadas · (\d+) s/);
    const d = figuresDb(db, since);
    const okk = !!m && +m[1] === d.in[0] && +m[2] === d.in[1] && +m[3] === d.out[0] && +m[4] === d.out[1];
    check(okk, `${when} (${label}): el consumo informado (${m ? `ent. ${m[1]}/${m[2]} s, sal. ${m[3]}/${m[4]} s` : split}) coincide con el registro persistido (ent. ${d.in.join("/")} s, sal. ${d.out.join("/")} s)`);
  }
  await box.locator("select").selectOption("month");
};

// Datos ficticios: dos llamadas con dos lecturas distintas y sin versión del proveedor
const dbName = sql("", "SHOW DATABASES LIKE 'es_bigelephant_%'").split("\n").find(Boolean);
const h = (s) => s.padEnd(40, "0");
sql(dbName, `
DELETE FROM zadarma_call_usage_log WHERE call_key LIKE 'qa-%'; DELETE FROM zadarma_call_usage WHERE call_key LIKE 'qa-%';
INSERT INTO zadarma_call_usage (call_key, direction, occurred_at, seconds, status, conflict_seconds, revision) VALUES
 ('qa-0001','in','2026-12-17 08:15:00.000',60,'conflict',125,1), ('qa-0002','out','2026-12-17 09:40:00.000',30,'conflict',45,1), ('qa-0004','out','2026-12-17 10:05:00.000',100,'conflict',40,1);
INSERT INTO zadarma_call_usage (call_key, direction, occurred_at, seconds, status, revision) VALUES ('qa-0003','in','2026-10-01 11:00:00.000',50,'ok',0);
INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, delta_seconds, delta_calls, source, created_at) VALUES ('qa-0003','${h("b3b3b3b3b3")}','first',50,50,1,'webhook','2026-10-01 11:01:00.000');
INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, delta_seconds, delta_calls, source, created_at) VALUES
 ('qa-0001','${h("a1b2c3d4e5")}','first',60,60,1,'webhook','2026-12-17 08:16:10.000'), ('qa-0001','${h("f6a7b8c9d0")}','conflict',125,0,0,'webhook','2026-12-17 08:17:30.000'),
 ('qa-0002','${h("0a1b2c3d4e")}','first',30,30,1,'webhook','2026-12-17 09:41:00.000'), ('qa-0002','${h("5f6a7b8c9d")}','conflict',45,0,0,'webhook','2026-12-17 09:42:20.000'),
 ('qa-0004','${h("c4c4c4c4c4")}','first',100,100,1,'webhook','2026-12-17 10:06:00.000'), ('qa-0004','${h("d5d5d5d5d5")}','conflict',40,0,0,'webhook','2026-12-17 10:07:10.000');`);
ok(`datos ficticios sembrados en la empresa ${tenant}`);

// 1 · Acceso desde el panel de telefonía
await page.goto(base + "/admin/atencion-comercial/telefonia");
await page.waitForSelector("text=/Revisar discrepancias/", { timeout: 20000 });
check(await page.getByText(/3 pendientes/).count() > 0, "el panel de telefonía avisa de 3 discrepancias pendientes");
await snap("panel-con-enlace");
await page.getByRole("link", { name: "Revisar discrepancias" }).click();
await page.waitForSelector('article[aria-label*="qa-0001"]');
await checkRegistered(dbName, "antes de resolver");

// 2 · La pantalla muestra las dos lecturas con su procedencia
const a1 = page.locator('article[aria-label*="qa-0001"]');
const t1 = (await a1.innerText()).replace(/\s+/g, " ");
check(/60 s/.test(t1) && /125 s/.test(t1), "se ven las dos lecturas (60 s y 125 s)");
check(/aviso de Zadarma/.test(t1) && /ref\. [0-9a-f]{10}/.test(t1), "se ve la procedencia (aviso de Zadarma y referencia)");
check(/Sin versión del proveedor/.test(t1), "se indica que no hay versión del proveedor");
check(/No factura nada/i.test(await page.getByRole("note").filter({ hasText: /Solo consumo informativo/ }).innerText()), "aviso de consumo informativo sin facturación");
await snap("conflictos-abiertos");

// 3 · El motivo es obligatorio
const resolve1 = a1.getByRole("button", { name: "Registrar decisión" });
check(await resolve1.isDisabled(), "sin motivo el botón de resolver está desactivado");
await a1.getByRole("textbox").fill("corto");
check(await resolve1.isDisabled(), "un motivo demasiado corto tampoco permite resolver");

// 4 · Doble resolución concurrente: otra persona (otra pestaña) abre la misma lista antes
const page2 = await ctx.newPage();
await page2.goto(base + "/admin/atencion-comercial/telefonia/consumo");
await page2.waitForSelector('article[aria-label*="qa-0001"]');

// 5 · Resolver con la primera pestaña: adoptar la lectura discrepante
await a1.getByRole("radio", { name: /Adoptar la lectura discrepante/ }).check();
await a1.getByRole("textbox").fill("El extracto del proveedor confirma 125 segundos (prueba QA)");
await resolve1.click();
await page.waitForSelector("text=Decisión registrada");
await page.waitForSelector('article[aria-label*="qa-0001"]', { state: "detached", timeout: 10000 });
ok("la decisión se guarda y la discrepancia sale de la lista");
await checkRegistered(dbName, "tras resolver");
await snap("tras-resolver");

// 6 · La segunda pestaña, con la vista antigua, intenta resolver lo mismo: se rechaza sin escribir nada
const b1 = page2.locator('article[aria-label*="qa-0001"]');
await b1.getByRole("radio", { name: /Mantener la cifra actual/ }).check();
await b1.getByRole("textbox").fill("Otra persona resolviendo lo mismo a la vez (QA)");
await b1.getByRole("button", { name: "Registrar decisión" }).click();
await page2.waitForSelector("text=/ya está resuelto|cambió/i", { timeout: 10000 });
ok("la segunda resolución concurrente se rechaza con un aviso claro");
await snap("segunda-pestana-rechazada", page2);
await page2.waitForSelector('article[aria-label*="qa-0001"]', { state: "detached", timeout: 10000 });
ok("la segunda pestaña se refresca y ya no muestra la discrepancia");
const reviewCount = Number(sql(dbName, "SELECT COUNT(*) FROM zadarma_call_usage_log WHERE call_key='qa-0001' AND source='review'"));
check(reviewCount === 1, `solo queda UNA resolución en el rastro (hay ${reviewCount})`);
await page2.close();

// 7 · Guardar y reabrir: recargar la página y comprobar el resultado y el rastro
await page.reload();
await page.waitForSelector("text=Resoluciones recientes");
await page.waitForTimeout(1200);
const body = (await page.locator("main").innerText().catch(() => page.locator("body").innerText())).replace(/\s+/g, " ");
check(!/qa-0001.*Mantener/.test(body) && !(await page.locator('article[aria-label*="qa-0001"]').count()), "tras recargar, qa-0001 ya no está pendiente");
check(/qa-0001/.test(body) && /Se adoptó 125 s \(\+65 s\)/.test(body), "el rastro muestra qué se decidió y su efecto (+65 s)");
check(/El extracto del proveedor confirma 125 segundos/.test(body), "el rastro conserva el motivo");
check(!/Persona no identificada/.test(body), "el rastro conserva quién lo decidió");
const finalSeconds = sql(dbName, "SELECT seconds, status FROM zadarma_call_usage WHERE call_key='qa-0001'");
check(/^125\s+ok$/.test(finalSeconds), `el consumo guardado de qa-0001 es 125 s y sin conflicto (${finalSeconds})`);
await checkRegistered(dbName, "tras recargar");
await snap("reabierta");

// 8 · Conservar la cifra actual en la otra discrepancia
const a2 = page.locator('article[aria-label*="qa-0002"]');
await a2.getByRole("radio", { name: /Mantener la cifra actual/ }).check();
await a2.getByRole("textbox").fill("La segunda lectura era un reintento erróneo (QA)");
await a2.getByRole("button", { name: "Registrar decisión" }).click();
await page.waitForSelector('article[aria-label*="qa-0002"]', { state: "detached", timeout: 10000 });
const a4 = page.locator('article[aria-label*="qa-0004"]');
await a4.getByRole("radio", { name: /Adoptar la lectura discrepante/ }).check();
await a4.getByRole("textbox").fill("El extracto confirma que fueron 40 segundos (reducción, QA)");
await a4.getByRole("button", { name: "Registrar decisión" }).click();
await page.waitForSelector('article[aria-label*="qa-0004"]', { state: "detached", timeout: 10000 });
await page.reload();
await page.waitForSelector("text=No hay discrepancias pendientes", { timeout: 15000 });
const s4 = sql(dbName, "SELECT seconds, status FROM zadarma_call_usage WHERE call_key='qa-0004'");
check(/^40\s+ok$/.test(s4), `la reducción se guarda: qa-0004 pasa de 100 s a 40 s (${s4})`);
check(/Se adoptó 40 s \(-60 s\)/.test((await page.locator("body").innerText()).replace(/\s+/g, " ")), "el rastro muestra la reducción (−60 s)");
const s2 = sql(dbName, "SELECT seconds, status FROM zadarma_call_usage WHERE call_key='qa-0002'");
check(/^30\s+ok$/.test(s2), `qa-0002 conserva 30 s (${s2})`);
const rev = Number(sql(dbName, "SELECT COUNT(*) FROM zadarma_call_usage_log WHERE source='review'"));
check(rev === 3, `tres resoluciones en el rastro (hay ${rev})`);
await checkRegistered(dbName, "al final");
await snap("sin-pendientes");

fs.writeFileSync(path.join(OUT, `resultado-${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `PROBLEMAS: ${problems.length}` : "SIN PROBLEMAS");
await browser.close();
process.exit(problems.length ? 1 : 0);
