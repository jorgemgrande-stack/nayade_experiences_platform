/**
 * QA local AISLADA del consumo de llamadas con DOS empresas ficticias (qauno, qados) y almacenamiento reutilizable entre arranques.
 * Pila: DEMO_QA_EMPRESAS=1 pnpm exec tsx scripts/mibe/demo-stack.mts (Zadarma SIMULADO, MySQL local, dominios *.localhost).
 * Nada de servicios externos, llamadas, números ni datos reales.
 *
 *   FASE=A  siembra las dos empresas con IDENTIFICADORES DE LLAMADA COINCIDENTES, comprueba el aislamiento, resuelve en la interfaz
 *           (una al alza, otra a la baja), espera el volcado de la medición y GUARDA el estado (volcados SQL + cifras esperadas).
 *   FASE=B  tras reiniciar la pila (empresas nuevas y vacías), RESTAURA ese almacenamiento y comprueba por navegador que lo mostrado
 *           (este mes, últimos 30 días y todo el registro) y lo medido coinciden con lo guardado y con la base.
 *
 *   STACK_LOG=<registro de la pila> STATE=<carpeta de estado> OUT=<capturas> VP=1440|768|390 FASE=A|B node scripts/mibe/qa-consumo-dos-empresas.mjs
 */
import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const FASE = process.env.FASE ?? "A";
const W = Number(process.env.VP ?? 1440);
const STATE = process.env.STATE ?? "estado-qa";
const OUT = process.env.OUT ?? "capturas-dos-empresas";
const DB = process.env.MYSQL_CONTAINER ?? "reconc_mysql";
const PW = process.env.MYSQL_PW ?? "ci_only";
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(STATE, { recursive: true });
const stack = JSON.parse(fs.readFileSync(process.env.STACK_LOG, "utf8").split("\n").filter((l) => l.startsWith('{"ready"')).pop());
const cos = stack.qa; // [{tenantId,email,db,panel,password}]
const results = [], problems = [];
let n = 0;
const ok = (m) => { results.push(`OK    ${m}`); console.log(`OK    ${m}`); };
const bad = (m) => { problems.push(m); results.push(`FALLO ${m}`); console.log(`FALLO ${m}`); };
const check = (c, m) => (c ? ok(m) : bad(m));
const sh = (cmd, input) => execSync(`docker exec -i ${DB} ${cmd}`, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const sql = (db, q) => sh(`mysql -uroot -p${PW} -N ${db ?? ""}`, q).trim();
const dump = (db, tables, where) => sh(`mysqldump -uroot -p${PW} --no-create-info --replace --skip-comments --skip-triggers ${where ? `--where="${where}"` : ""} ${db} ${tables}`);

const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString().slice(0, 19).replace("T", " ");
const PERIODS = [["month", "este mes"], ["last30", "últimos 30 días"], ["all", "todo el registro"]];
const sinceOf = (v) => (v === "month" ? `occurred_at >= '${monthStart}'` : v === "last30" ? "occurred_at >= UTC_TIMESTAMP(3) - INTERVAL 30 DAY" : "1=1");
function dbFigures(db, v) {
  const rows = sql(db, `SELECT direction, COUNT(*), COALESCE(SUM(seconds),0) FROM zadarma_call_usage WHERE ${sinceOf(v)} GROUP BY direction`).split("\n").filter(Boolean).map((l) => l.split(/\s+/));
  const pick = (d) => { const x = rows.find((q) => q[0] === d); return x ? [Number(x[1]), Number(x[2])] : [0, 0]; };
  return { in: pick("in"), out: pick("out") };
}
const metricsDb = (tenant) => Object.fromEntries(["telephony.minutes.in", "telephony.minutes.out"].map((m) => [m, Number(sql(stack.regDb, `SELECT COALESCE(SUM(quantity),0) FROM usage_hourly WHERE tenant_id='${tenant}' AND metric='${m}'`))]));

const browser = await chromium.launch();
const snap = async (p, name) => { n += 1; await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, `${FASE}${String(n).padStart(2, "0")}-${name}-${W}.png`) }); };
async function open(co) {
  const ctx = await browser.newContext({ viewport: { width: W, height: W <= 390 ? 844 : W <= 768 ? 1024 : 900 }, isMobile: W <= 390, hasTouch: W <= 768, locale: "es-ES" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => bad(`${co.tenantId}: excepción: ${e.message.slice(0, 140)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) bad(`${co.tenantId}: consola: ${m.text().replace(/\s+/g, " ").slice(0, 140)}`); });
  await page.goto(`${co.panel}login?returnTo=${encodeURIComponent("/admin/atencion-comercial/telefonia/consumo")}`);
  await page.fill('input[type="email"]', co.email);
  await page.fill('input[type="password"]', co.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 25000 });
  await page.goto(`${co.panel}admin/atencion-comercial/telefonia/consumo`);
  await page.getByTestId("usage-registered").waitFor({ timeout: 25000 });
  return page;
}
async function uiFigures(page, v) {
  const box = page.getByTestId("usage-registered");
  await box.waitFor({ timeout: 15000 });
  await box.locator("select").selectOption(v);
  await page.waitForTimeout(900);
  const split = (await page.getByTestId("usage-split").innerText()).replace(/\s+/g, " ");
  const m = split.match(/Entrantes: (\d+) llamadas · (\d+) s\. Salientes: (\d+) llamadas · (\d+) s/);
  return m ? { in: [+m[1], +m[2]], out: [+m[3], +m[4]] } : null;
}
async function checkFigures(page, co, when) {
  const seen = {};
  for (const [v, label] of PERIODS) {
    const ui = await uiFigures(page, v);
    const d = dbFigures(co.db, v);
    seen[v] = d;
    check(!!ui && JSON.stringify(ui) === JSON.stringify(d), `${co.tenantId} · ${when} (${label}): pantalla ent. ${ui?.in.join("/")} s, sal. ${ui?.out.join("/")} s = registro ent. ${d.in.join("/")} s, sal. ${d.out.join("/")} s`);
  }
  await page.getByTestId("usage-registered").locator("select").selectOption("month");
  return seen;
}
const h = (...p) => require_crypto(p.join("-"));
import crypto from "node:crypto";
function require_crypto(s) { return crypto.createHash("sha1").update(s).digest("hex"); }

// Datos ficticios con LOS MISMOS identificadores de llamada en las dos empresas y cifras distintas
const SEED = {
  qauno: [["dup-1", "in", "2 HOUR", 60, 125], ["dup-2", "out", "3 HOUR", 30, null], ["mid-1", "in", "20 DAY", 90, null], ["old-1", "in", "45 DAY", 50, null]],
  qados: [["dup-1", "in", "2 HOUR", 300, 200], ["dup-2", "out", "3 HOUR", 80, null], ["mid-1", "in", "21 DAY", 110, null], ["old-1", "in", "40 DAY", 70, null]],
};
function seed(co) {
  const stm = ["DELETE FROM zadarma_call_usage_log;", "DELETE FROM zadarma_call_usage;"];
  for (const [key, dir, ago, secs, cand] of SEED[co.tenantId]) {
    const at = `UTC_TIMESTAMP(3) - INTERVAL ${ago}`;
    stm.push(`INSERT INTO zadarma_call_usage (call_key, direction, occurred_at, seconds, status, conflict_seconds, revision) VALUES ('${key}','${dir}',${at},${secs},'${cand ? "conflict" : "ok"}',${cand ?? "NULL"},${cand ? 1 : 0});`);
    stm.push(`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, delta_seconds, delta_calls, source, created_at) VALUES ('${key}','${h(co.tenantId, key, "a")}','first',${secs},${secs},1,'webhook',${at});`);
    if (cand) stm.push(`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, delta_seconds, delta_calls, source, created_at) VALUES ('${key}','${h(co.tenantId, key, "b")}','conflict',${cand},0,0,'webhook',${at} + INTERVAL 1 MINUTE);`);
  }
  sql(co.db, stm.join("\n"));
}
const article = (p, key) => p.locator(`article[aria-label*="${key}"]`);

if (FASE === "A") {
  for (const co of cos) seed(co);
  ok("datos ficticios sembrados: mismos identificadores (dup-1, dup-2, mid-1, old-1) en las dos empresas, con cifras distintas");
  const pages = [];
  for (const co of cos) pages.push(await open(co));
  const [pu, pd] = pages;
  // 1 · Aislamiento: cada empresa ve SOLO su conflicto dup-1
  const tu = (await article(pu, "dup-1").innerText()).replace(/\s+/g, " ");
  const td = (await article(pd, "dup-1").innerText()).replace(/\s+/g, " ");
  check(/60 s/.test(tu) && /125 s/.test(tu) && !/300 s|200 s/.test(tu), "qauno ve solo sus lecturas de dup-1 (60 s y 125 s)");
  check(/300 s/.test(td) && /200 s/.test(td) && !/125 s/.test(td), "qados ve solo sus lecturas de dup-1 (300 s y 200 s)");
  check((await pu.locator("article").count()) === 1 && (await pd.locator("article").count()) === 1, "cada empresa tiene una única discrepancia pendiente");
  await snap(pu, "qauno-conflicto"); await snap(pd, "qados-conflicto");
  // 2 · Cifras por periodo antes de resolver (y los tres periodos son distintos)
  const before = {};
  for (const [i, co] of cos.entries()) before[co.tenantId] = await checkFigures(pages[i], co, "antes de resolver");
  check(new Set(PERIODS.map(([v]) => JSON.stringify(before.qauno[v]))).size === 3, "los tres periodos dan cifras distintas (este mes, últimos 30 días y todo)");
  // 3 · Resolver a la vez, desde navegadores distintos: qauno al alza (+65 s) y qados a la baja (−100 s), con la MISMA llamada dup-1
  const m0 = Object.fromEntries(cos.map((c) => [c.tenantId, metricsDb(c.tenantId)]));
  const resolve = async (p, reason) => {
    const a = article(p, "dup-1");
    await a.getByRole("radio", { name: /Adoptar la lectura discrepante/ }).check();
    await a.getByRole("textbox").fill(reason);
    await a.getByRole("button", { name: "Registrar decisión" }).click();
    await p.waitForSelector('article[aria-label*="dup-1"]', { state: "detached", timeout: 12000 });
  };
  await Promise.all([resolve(pu, "El extracto confirma 125 segundos (QA, qauno)"), resolve(pd, "El extracto confirma 200 segundos (QA, qados)")]);
  ok("las dos resoluciones simultáneas con el mismo identificador de llamada se guardan");
  check(sql(cos[0].db, "SELECT seconds FROM zadarma_call_usage WHERE call_key='dup-1'") === "125", "qauno: dup-1 pasa de 60 s a 125 s");
  check(sql(cos[1].db, "SELECT seconds FROM zadarma_call_usage WHERE call_key='dup-1'") === "200", "qados: dup-1 pasa de 300 s a 200 s (reducción)");
  check(sql(cos[0].db, "SELECT COUNT(*) FROM zadarma_call_usage_log WHERE source='review'") === "1" && sql(cos[1].db, "SELECT COUNT(*) FROM zadarma_call_usage_log WHERE source='review'") === "1", "cada empresa tiene exactamente una resolución en su rastro");
  const after = {};
  for (const [i, co] of cos.entries()) after[co.tenantId] = await checkFigures(pages[i], co, "tras resolver");
  // 4 · Medición volcada: los ajustes por empresa coinciden con el cambio del registro y no se cruzan
  await pu.waitForTimeout(3500);
  const expected = {};
  for (const co of cos) {
    const m1 = metricsDb(co.tenantId);
    const dIn = (after[co.tenantId].all.in[1] - before[co.tenantId].all.in[1]) / 60;
    const dOut = (after[co.tenantId].all.out[1] - before[co.tenantId].all.out[1]) / 60;
    check(Math.abs(m1["telephony.minutes.in"] - m0[co.tenantId]["telephony.minutes.in"] - dIn) < 1e-6 && Math.abs(m1["telephony.minutes.out"] - m0[co.tenantId]["telephony.minutes.out"] - dOut) < 1e-6, `${co.tenantId}: los minutos medidos y volcados (ent. ${m1["telephony.minutes.in"].toFixed(4)} min) siguen al registro (${dIn.toFixed(4)} min de ajuste)`);
    expected[co.tenantId] = { metrics: m1, figures: after[co.tenantId] };
  }
  check(metricsDb("qados")["telephony.minutes.in"] < 0, "la reducción de qados queda como ajuste NEGATIVO en la medición");
  await snap(pu, "qauno-resuelto"); await snap(pd, "qados-resuelto");
  // 5 · Guardar el almacenamiento reutilizable (volcados SQL + cifras esperadas)
  for (const co of cos) fs.writeFileSync(path.join(STATE, `${co.tenantId}-registro.sql`), dump(co.db, "zadarma_call_usage zadarma_call_usage_log"));
  fs.writeFileSync(path.join(STATE, "medicion.sql"), dump(stack.regDb, "usage_hourly", "tenant_id IN ('qauno','qados')"));
  fs.writeFileSync(path.join(STATE, "esperado.json"), JSON.stringify(expected, null, 2));
  ok(`estado guardado en ${STATE} (registro de cada empresa, medición volcada y cifras esperadas)`);
} else {
  // FASE B: pila reiniciada = empresas nuevas y vacías
  const expected = JSON.parse(fs.readFileSync(path.join(STATE, "esperado.json"), "utf8"));
  const empty = [];
  // SIN_VACIO=1: repetición sobre la misma pila ya restaurada (otro tamaño de pantalla); la restauración es idempotente
  if (!process.env.SIN_VACIO) for (const co of cos) { const p = await open(co); empty.push(p); const t = await uiFigures(p, "all"); check(!!t && t.in[0] === 0 && t.out[0] === 0, `${co.tenantId}: tras reiniciar la empresa está vacía (0 llamadas) antes de restaurar`); p.removeAllListeners("console"); await p.waitForTimeout(1200); await p.context().close(); }
  for (const co of cos) sh(`mysql -uroot -p${PW} ${co.db}`, fs.readFileSync(path.join(STATE, `${co.tenantId}-registro.sql`), "utf8"));
  sh(`mysql -uroot -p${PW} ${stack.regDb}`, fs.readFileSync(path.join(STATE, "medicion.sql"), "utf8"));
  ok("almacenamiento restaurado en las empresas del nuevo arranque");
  const pages = [];
  for (const co of cos) pages.push(await open(co));
  for (const [i, co] of cos.entries()) {
    const p = pages[i];
    const seen = await checkFigures(p, co, "tras reiniciar");
    for (const [v, label] of PERIODS) check(JSON.stringify(seen[v]) === JSON.stringify(expected[co.tenantId].figures[v]), `${co.tenantId}: «${label}» es igual a lo que se mostraba antes de reiniciar`);
    const body = (await p.locator("body").innerText()).replace(/\s+/g, " ");
    check(/No hay discrepancias pendientes/.test(body), `${co.tenantId}: sin discrepancias pendientes tras reiniciar`);
    const mine = co.tenantId === "qauno" ? { adopt: /Se adoptó 125 s \(\+65 s\)/, other: /200 s/ } : { adopt: /Se adoptó 200 s \(-100 s\)/, other: /125 s/ };
    check(mine.adopt.test(body), `${co.tenantId}: el rastro conserva la resolución (${co.tenantId === "qauno" ? "+65 s" : "−100 s"})`);
    check(new RegExp(`El extracto confirma ${co.tenantId === "qauno" ? 125 : 200} segundos \\(QA, ${co.tenantId}\\)`).test(body), `${co.tenantId}: el rastro conserva el motivo`);
    check(!/\(QA, qauno\)/.test(body) === (co.tenantId === "qados") && !/\(QA, qados\)/.test(body) === (co.tenantId === "qauno"), `${co.tenantId}: el rastro no contiene nada de la otra empresa`);
    const m = metricsDb(co.tenantId);
    check(Math.abs(m["telephony.minutes.in"] - expected[co.tenantId].metrics["telephony.minutes.in"]) < 1e-9 && Math.abs(m["telephony.minutes.out"] - expected[co.tenantId].metrics["telephony.minutes.out"]) < 1e-9, `${co.tenantId}: la medición volcada persiste tras reiniciar (ent. ${m["telephony.minutes.in"].toFixed(4)} min)`);
    await snap(p, `${co.tenantId}-tras-reiniciar`);
  }
}
fs.writeFileSync(path.join(OUT, `resultado-${FASE}-${W}.txt`), results.join("\n") + "\n");
console.log(problems.length ? `PROBLEMAS: ${problems.length}` : "SIN PROBLEMAS");
await browser.close();
process.exit(problems.length ? 1 : 0);
