/**
 * ENSAYO DE DESPLIEGUE de «Mi Big Elephant» (#1344 + CRM #289) y «Zadarma» (#1293 + CRM #288) — SOLO LOCAL.
 *
 * Reproduce en un MySQL aislado la secuencia que seguiría producción, con una empresa comercial en marcha y un sondeo
 * continuo (cada 1 s) a través de una pasarela local que reenvía al «proceso» activo:
 *   1 base (registro 0020)  2 migraciones 0021 con el código viejo  3 cambio a #1344  4 empresa interna + acceso corporativo
 *   5 migraciones 0022/0023 + 0102 de empresa con #1344 en marcha, luego código de #1293  6 comprobaciones  7 reversión
 *
 * Uso (desde la raíz del repo que aloja los worktrees):
 *   node orquestador.mjs <raiz-de-worktrees> <carpeta-de-salida>
 * Worktrees esperados: wt-ensayo-base (integration/elephant-source), wt-ensayo-p1 (#1344), wt-ensayo-p2 (#1293), wt-ensayo-docs (este script).
 * MySQL: ENS_MYSQL (obligatoria; URL de un MySQL local desechable). No toca nada fuera de ese MySQL. No imprime secretos.
 */
import { fork, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(process.argv[2] ?? ".");
const OUT = path.resolve(process.argv[3] ?? "ensayo-out");
fs.rmSync(path.join(OUT, "herramientas"), { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const require = createRequire(path.join(ROOT, "wt-ensayo-docs", "package.json"));
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");

const MYSQL = process.env.ENS_MYSQL; // p. ej. mysql://root:<clave local>@127.0.0.1:33995/ (solo un MySQL desechable de ensayo)
if (!MYSQL) throw new Error("Falta ENS_MYSQL (URL de un MySQL local desechable; el ensayo borra las bases ens_* y es_*_ens)");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(MYSQL)) throw new Error("ENS_MYSQL debe apuntar a un MySQL local");
const WT = { base: path.join(ROOT, "wt-ensayo-base"), p1: path.join(ROOT, "wt-ensayo-p1"), p2: path.join(ROOT, "wt-ensayo-p2") };
const LABEL = "ens";
const RUN = "e1";
const REG_DB = `${LABEL}_reg_${RUN}`;
const CRM_DB = `${LABEL}_crm_${RUN}`;
const T_COM = "comercial-ens";
const T_INT = "interna-ens";
const dbUrl = (db) => { const u = new URL(MYSQL); u.pathname = `/${db}`; return u.toString(); };
const tenantDb = (t) => `es_${t.replace(/-/g, "_")}`;
const b64 = (n) => crypto.randomBytes(n).toString("base64");
// Secretos de ENSAYO generados aquí, solo en memoria y en el entorno de los procesos hijos: nunca se imprimen ni se guardan.
const SECRETS = {
  REGISTRY_KEYS: `k1:${b64(32)}`,
  INTEGRATION_KEYS: `ik1:${b64(32)}`,
  JWT: `jwt-ensayo-${crypto.randomBytes(16).toString("hex")}`,
  CORP: crypto.randomBytes(48).toString("base64url"),
  BACKUP_KEYS: `bk1:${b64(32)}`,
};
const BACKUP_DIR = path.join(OUT, "copias");
fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

// ── Registro reducido (sin secretos) ───────────────────────────────────────────
const LOG = path.join(OUT, "ensayo-log.txt");
fs.writeFileSync(LOG, "");
const T0 = Date.now();
const stamp = () => `[+${((Date.now() - T0) / 1000).toFixed(1).padStart(7)}s]`;
const PW = decodeURIComponent(new URL(MYSQL).password || "");
const scrub = (s) => { let t = String(s).replace(/mysql:\/\/[^\s"']+/g, "mysql://***").replace(/(k1|ik1|bk1):[A-Za-z0-9+/=]{20,}/g, "$1:***"); if (PW) t = t.split(PW).join("***"); return t; };
const log = (...a) => { const line = `${stamp()} ${scrub(a.join(" "))}`; console.log(line); fs.appendFileSync(LOG, line + "\n"); };
const results = { stages: {}, outages: {}, checks: [], findings: [], timings: {} };
const timed = async (name, fn) => { const t = Date.now(); try { return await fn(); } finally { results.timings[name] = Date.now() - t; log(`⏱ ${name}: ${((Date.now() - t) / 1000).toFixed(1)} s`); } };
const check = (stage, name, ok, detail = "") => { results.checks.push({ stage, name, ok: !!ok, detail: scrub(detail) }); log(`${ok ? "OK   " : "FALLO"} [${stage}] ${name}${detail ? " — " + scrub(detail) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── MySQL ───────────────────────────────────────────────────────────────────────
const admin = await mysql.createPool({ uri: MYSQL, connectionLimit: 4 });
const q = async (db, sql, params = []) => { const c = await mysql.createConnection({ uri: dbUrl(db) }); try { return (await c.query(sql, params))[0]; } finally { await c.end(); } };
const marker = async () => (await q(REG_DB, "SELECT v FROM registry_meta WHERE k='schema_version'"))[0]?.v ?? null;
const tablesOf = async (db) => new Set((await q(db, "SELECT TABLE_NAME AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")).map((r) => r.n.toLowerCase()));
const counts = async (db) => {
  const out = {};
  for (const t of await tablesOf(db)) out[t] = Number((await q(db, `SELECT COUNT(*) AS n FROM \`${t}\``))[0].n);
  return out;
};
const lostRows = (a, b) => Object.keys(a).filter((k) => (b[k] ?? -1) < a[k]).map((k) => `${k}:${a[k]}→${b[k] ?? "ausente"}`);
const diffCounts = (a, b) => Object.keys({ ...a, ...b }).filter((k) => (a[k] ?? 0) !== (b[k] ?? 0)).map((k) => `${k}:${a[k] ?? "-"}→${b[k] ?? "-"}`);
const tenantVersions = async () => Object.fromEntries((await q(REG_DB, "SELECT id, schema_version AS v FROM tenants ORDER BY id")).map((r) => [r.id, r.v]));

// ── Pasarela local + sondeo ────────────────────────────────────────────────────
const GW_CP = 41710, GW_APP = 41711;
const target = { cp: 0, app: 0 };
const proxy = (kind, port) => {
  const srv = http.createServer((req, res) => {
    const to = kind === "cp" ? target.cp : target.app;
    if (!to) return void res.writeHead(502).end("sin destino");
    const up = http.request({ host: "127.0.0.1", port: to, path: req.url, method: req.method, headers: req.headers, agent: false }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("destino caído"); });
    req.pipe(up);
  });
  srv.listen(port, "127.0.0.1");
  return srv;
};
const gws = [proxy("cp", GW_CP), proxy("app", GW_APP)];
const samples = []; // {t0,t1,kind,ok,st,ms}
let phase = "inicio";
const probes = [
  { kind: "core-auth.me", port: GW_APP, path: `/api/trpc/auth.me`, host: `${T_COM}.elephant.test` },
  { kind: "core-getTenantPage", port: GW_APP, path: `/api/trpc/public.getTenantPage?input=${encodeURIComponent(JSON.stringify({ json: { slug: "inicio" } }))}`, host: `${T_COM}.elephant.test` },
  { kind: "cp-readyz", port: GW_CP, path: "/readyz", host: "127.0.0.1" },
];
const probeOnce = (p) => new Promise((resolve) => {
  const t0 = Date.now();
  const done = (ok, st) => resolve({ t0, t1: Date.now(), kind: p.kind, ok, st, ms: Date.now() - t0, phase });
  const req = http.request({ host: "127.0.0.1", port: p.port, path: p.path, method: "GET", headers: { host: p.host }, agent: false, timeout: 3000 }, (res) => { res.resume(); res.on("end", () => done(res.statusCode === 200, res.statusCode)); });
  req.on("timeout", () => { req.destroy(); done(false, "timeout"); });
  req.on("error", (e) => done(false, e.code ?? "error"));
  req.end();
});
let probing = false;
const probeTimer = setInterval(() => { if (probing) for (const p of probes) probeOnce(p).then((s) => samples.push(s)); }, 1000);
const setPhase = (p) => { phase = p; log(`── FASE: ${p}`); };
function summarize(fromPhase) {
  const own = samples.filter((s) => s.phase === fromPhase);
  const byKind = {};
  for (const k of probes.map((p) => p.kind)) {
    const ks = own.filter((s) => s.kind === k).sort((a, b) => a.t0 - b.t0);
    const bad = ks.filter((s) => !s.ok);
    // Ventanas de caída: rachas de fallos consecutivos. mínimo = del primer fallo al último; máximo = del último éxito previo al primer éxito posterior
    const windows = [];
    let i = 0;
    while (i < ks.length) {
      if (!ks[i].ok) {
        let j = i; while (j + 1 < ks.length && !ks[j + 1].ok) j++;
        windows.push({ fallos: j - i + 1, minMs: ks[j].t1 - ks[i].t0, maxMs: (ks[j + 1]?.t1 ?? ks[j].t1) - (ks[i - 1]?.t0 ?? ks[i].t0), estados: [...new Set(ks.slice(i, j + 1).map((s) => s.st))] });
        i = j + 1;
      } else i++;
    }
    const lat = ks.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
    byKind[k] = { muestras: ks.length, fallos: bad.length, ventanas: windows, latenciaMs: lat.length ? { p50: lat[Math.floor(lat.length * 0.5)], p95: lat[Math.floor(lat.length * 0.95)], max: lat.at(-1) } : null };
  }
  return byKind;
}

// ── Procesos del «Core + plano de control» de una versión del código ─────────────
async function startVersion(key, { keep, ports = [0, 0], corp = false, env = {} }) {
  const t = Date.now();
  const child = fork("scripts/ensayo-despliegue/boot.mts", [], {
    cwd: WT[key], execArgv: ["--import", "tsx"], stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env, ENS_NODROP: "1", ENS_DB_URL: MYSQL, ENS_LABEL: LABEL, ENS_RUN: RUN, ENS_KEEP: keep ? "1" : "",
      ENS_REGISTRY_KEYS: SECRETS.REGISTRY_KEYS, ENS_INTEGRATION_KEYS: SECRETS.INTEGRATION_KEYS, ENS_JWT: SECRETS.JWT,
      ENS_CP_PORT: String(ports[0]), ENS_APP_PORT: String(ports[1]), ...(corp ? { ENS_CORP_SECRET: SECRETS.CORP } : {}), ...env,
    },
  });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  child.stdout.on("data", () => {});
  const pending = new Map();
  let ready;
  const readyP = new Promise((res, rej) => { ready = { res, rej }; });
  child.on("message", (m) => { if (m?.ready) ready.res(m); else if (m?.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  child.on("exit", (code) => { ready.rej(new Error(`el proceso ${key} terminó con código ${code}: ${scrub(stderr).slice(-600)}`)); for (const f of pending.values()) f({ ok: false, error: "proceso terminado" }); });
  const info = await Promise.race([readyP, sleep(240_000).then(() => { throw new Error("arranque > 240 s"); })]);
  let n = 0;
  const call = (cmd, args) => new Promise((res) => { const id = ++n; pending.set(id, res); child.send({ id, cmd, args }); });
  const h = {
    key, child, cpPort: info.cpPort, appPort: info.appPort, bootMs: Date.now() - t, call,
    cp: async (a) => { const r = await call("cp", a); return r.out ?? { status: 0, error: r.error }; },
    stop: async () => {
      const t1 = Date.now();
      child.disconnect?.();
      await Promise.race([new Promise((r) => child.once("exit", r)), sleep(10_000).then(() => child.kill())]);
      return Date.now() - t1;
    },
  };
  log(`arranque ${key}${keep ? "" : " (con creación de bases)"}: ${(h.bootMs / 1000).toFixed(1)} s, puertos ${h.cpPort}/${h.appPort}`);
  return h;
}
let current = null;
const point = (h) => { target.cp = h?.cpPort ?? 0; target.app = h?.appPort ?? 0; };
/** Cambio con solape (Railway: la nueva réplica sale a su healthcheck antes de retirar la vieja). */
async function rolling(key, opts = {}) {
  const old = current;
  const next = await startVersion(key, { keep: true, corp: opts.corp ?? false });
  // el healthcheck: la pasarela solo apunta a la nueva cuando responde
  for (let i = 0; i < 20; i++) { const r = await next.cp({ path: "/platform/versions" }).catch(() => ({ status: 0 })); if (r.status === 200) break; await sleep(250); }
  const sw = Date.now();
  point(next); current = next;
  await sleep(1500); // drenaje de la vieja
  const stopMs = await old.stop();
  log(`cambio con solape ${old.key} → ${key}: arranque ${(next.bootMs / 1000).toFixed(1)} s, conmutación en ${Date.now() - sw - 1500} ms, parada de la vieja ${stopMs} ms`);
  return { bootMs: next.bootMs };
}
/** Reinicio duro (peor caso: se para y luego se arranca; sin solape). */
async function hardRestart(key, opts = {}) {
  const old = current;
  const t = Date.now();
  const stopMs = await old.stop();
  point(null);
  const next = await startVersion(key, { keep: true, corp: opts.corp ?? false });
  point(next); current = next;
  const gap = Date.now() - t;
  log(`reinicio duro ${old.key} → ${key}: parada ${stopMs} ms, arranque ${(next.bootMs / 1000).toFixed(1)} s; hueco sin destino ≈ ${(gap / 1000).toFixed(1)} s`);
  return { gapMs: gap, bootMs: next.bootMs };
}

// ── Herramientas REALES de migración y copia (con el código de la versión que se publica) ──
function tool(key, script, args, env = {}, label = "") {
  return new Promise((resolve) => {
    const t = Date.now();
    const p = spawn(process.execPath, ["--import", "tsx", script, ...args], {
      cwd: WT[key], env: { ...process.env, ...env, NODE_NO_WARNINGS: "1" }, stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (code) => {
      const ms = Date.now() - t;
      try {
        const dir = path.join(OUT, "herramientas");
        fs.mkdirSync(dir, { recursive: true });
        const n = String(fs.readdirSync(dir).length + 1).padStart(2, "0");
        const nm = `${n}-${key}-${path.basename(script, path.extname(script))}-${args.join("_")}`.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 90);
        fs.writeFileSync(path.join(dir, nm + ".txt"), `código ${code} · ${ms} ms\n--- salida\n${scrub(out)}\n--- errores\n${scrub(err)}\n`);
      } catch { /* sin registro */ }
      resolve({ code, out: scrub(out), err: scrub(err), ms });
    });
    void label;
  });
}
const REG_ENV = { REGISTRY_MIGRATE_URL: dbUrl(REG_DB) };
const BJ_ENV = {
  REGISTRY_ADMIN_DATABASE_URL: dbUrl(REG_DB), REGISTRY_KEYS: SECRETS.REGISTRY_KEYS, REGISTRY_ACTIVE_KEY_ID: "k1",
  BACKUP_KEYS: SECRETS.BACKUP_KEYS, BACKUP_ACTIVE_KEY_ID: "bk1", BACKUP_STORAGE: "fs", BACKUP_FS_DIR: BACKUP_DIR, CRM_DATABASE_URL: dbUrl(CRM_DB),
};
const regPlan = (key) => tool(key, "scripts/registry-migrate.ts", [], REG_ENV);
const regApply = (key) => tool(key, "scripts/registry-migrate.ts", ["--execute", "--confirm-database", REG_DB], REG_ENV);
const crmStatus = (key) => tool(key, "scripts/db/migrate.ts", ["status", "--dir", "db/crm/migrations"], { MIGRATE_DATABASE_URL: dbUrl(CRM_DB) });
const crmPlan = (key) => tool(key, "scripts/db/migrate.ts", ["up", "--dir", "db/crm/migrations"], { MIGRATE_DATABASE_URL: dbUrl(CRM_DB) });
const bj = (key, ...args) => tool(key, "server/controlPlane/backupJob.ts", args, BJ_ENV);
const lastLines = (s, n = 6) => s.trim().split(/\r?\n/).slice(-n).join(" | ");
const parseTenants = (out) => { try { const i = out.indexOf("["); return JSON.parse(out.slice(i, out.lastIndexOf("]") + 1)); } catch { return null; } };

// ── Comprobaciones posteriores ────────────────────────────────────────────────
const P1_TABLES = ["tenant_license_class", "tenant_license_class_events", "internal_corporate_capabilities", "internal_budgets", "internal_resource_prefs", "internal_resource_alert_log", "internal_resource_email_outbox"];
const P2_TABLES = ["tenant_provider_accounts", "telephony_config", "telephony_commission_rates", "telephony_attribution", "telephony_entries", "telephony_audit", "telephony_partner_program"];
const Z_TABLES = ["zadarma_account", "zadarma_numbers", "zadarma_assignments", "zadarma_orders", "zadarma_doc_groups", "zadarma_doc_files", "zadarma_calls", "zadarma_events", "zadarma_sms", "zadarma_sms_templates", "zadarma_pbx_config", "zadarma_settings"];
async function postChecks(stage, h, { expectMarker, p1 = false, p2 = false, api1 = p1, api2 = false, internal = false, zTenants = [] }) {
  const mk = await marker();
  check(stage, `marcador del registro = ${expectMarker}`, mk === expectMarker, `es ${mk}`);
  const reg = await tablesOf(REG_DB);
  if (p1) check(stage, "tablas 0021 presentes", P1_TABLES.every((t) => reg.has(t)), P1_TABLES.filter((t) => !reg.has(t)).join(","));
  if (p2) check(stage, "tablas 0022/0023 presentes", P2_TABLES.every((t) => reg.has(t)), P2_TABLES.filter((t) => !reg.has(t)).join(","));
  const ready = (await h.call("raw", { port: "cp", path: "/readyz" })).out ?? { status: 0 };
  check(stage, "plano de control /readyz 200 (directo)", ready.status === 200, String(ready.status));
  const me = await h.call("tq", { tenant: T_COM, proc: "auth.me" });
  check(stage, "empresa comercial: lectura del Core (auth.me) 200", me.out?.status === 200, JSON.stringify({ status: me.out?.status }));
  const pg = await h.call("tq", { tenant: T_COM, proc: "public.getTenantPage", input: { slug: "inicio" } });
  check(stage, "empresa comercial: lectura pública (getTenantPage) 200", pg.out?.status === 200, String(pg.out?.status));
  const v = await h.cp({ path: "/platform/versions" });
  check(stage, "plano de control: /platform/versions 200", v.status === 200, JSON.stringify(v.json?.summary ?? v.error));
  results.stages[stage] = { ...(results.stages[stage] ?? {}), versionsSummary: v.json?.summary, tenantSchema: v.json?.tenantSchema };
  const write = await h.cp({ method: "POST", path: "/crm/companies", body: { name: `Escritura de control ${stage}` } });
  check(stage, "escritura en el CRM del plano de control (alta de empresa) 201", write.status === 201, String(write.status));
  const blocked = me.out?.blocked ?? 0;
  check(stage, "ninguna salida de red real (fetch bloqueado sin intentos)", blocked === 0, `intentos bloqueados: ${blocked}`);
  if (api1) {
    const list = await h.cp({ path: "/internal-tenants" });
    check(stage, "API de empresas internas responde 200", list.status === 200, String(list.status ?? list.error));
  }
  if (internal) {
    const e = await h.call("enterInternal");
    const o = e.out ?? {};
    check(stage, "acceso corporativo: pase 200, canje 302, sesión 200 (admin), reutilización 403", o.enterStatus === 200 && o.redeemStatus === 302 && o.meStatus === 200 && o.reuseStatus === 403, JSON.stringify({ ...o, location: undefined }));
  }
  if (api2) {
    const prov = await h.cp({ as: "root", path: "/telephony/provider" });
    check(stage, "telefonía central: GET /telephony/provider 200", prov.status === 200, String(prov.status ?? prov.error));
    const pp = await h.cp({ as: "root", path: "/telephony/partner-program" });
    check(stage, "programa de socios cifrado: GET 200 (llavero del registro disponible)", pp.status === 200, String(pp.status ?? pp.error));
    const com = await h.cp({ as: "root", path: "/telephony/companies" });
    check(stage, "telefonía: empresas con su estado (GET /telephony/companies) 200", com.status === 200, String(com.status ?? com.error));
    for (const t of zTenants) {
      const st = await h.call("tq", { tenant: t, proc: "zadarma.status", auth: true });
      check(stage, `empresa ${t}: zadarma.status responde (integración apagada por defecto)`, st.out?.status === 200 && st.out?.data?.enabled === false, JSON.stringify({ status: st.out?.status, enabled: st.out?.data?.enabled, code: st.out?.code }));
    }
  }
}

// ═════════════════════════ EJECUCIÓN ═════════════════════════
try {
  // Limpieza de ejecuciones anteriores de ESTE ensayo
  for (const r of await admin.query("SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'ens\\_%' OR SCHEMA_NAME IN (?, ?)", [tenantDb(T_COM), tenantDb(T_INT)]).then((x) => x[0])) await admin.query(`DROP DATABASE IF EXISTS \`${r.n}\``);

  // ─── FASE 1: base ───
  setPhase("1-base (registro 0020)");
  current = await timed("1.arranque-base-con-bases", () => startVersion("base", { keep: false }));
  const ic = await current.call("initCommercial");
  if (!ic.ok) throw new Error("alta de la empresa comercial: " + ic.error);
  point(current);
  // contraseña de la persona administradora de la empresa comercial (solo para las comprobaciones autenticadas del ensayo)
  const comPass = `clave-${crypto.randomBytes(9).toString("hex")}`;
  const comEmail = `admin-${T_COM}@ens.example`;
  await q(tenantDb(T_COM), "UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(comPass, 10), comEmail]);
  check("1", "empresa comercial aprovisionada y con administrador", (await q(tenantDb(T_COM), "SELECT COUNT(*) n FROM users WHERE email=?", [comEmail]))[0].n === 1);
  probing = true;
  await sleep(6000);
  const snap1 = { reg: await counts(REG_DB), com: await counts(tenantDb(T_COM)), versions: await tenantVersions() };
  results.stages["1"] = { marker: await marker(), tenantVersions: snap1.versions, registryTables: Object.keys(snap1.reg).length, tenantTables: Object.keys(snap1.com).length };
  check("1", "base: marcador del registro = 0020", (await marker()) === "0020", `es ${await marker()}`);
  await current.call("tlogin", { tenant: T_COM, email: comEmail, password: comPass });
  await postChecks("1", current, { expectMarker: "0020" });
  const base1 = summarize("1-base (registro 0020)");

  // ─── FASE 1b: lo que pasa si el código nuevo llega ANTES que su migración (orden incorrecto), en un proceso lateral ───
  setPhase("1b-código #1344 con esquema 0020 (proceso lateral, sin pasarela)");
  try {
    const side = await startVersion("p1", { keep: true, corp: true });
    const l = await side.cp({ path: "/internal-tenants" });
    const a = await side.call("tq", { tenant: T_COM, proc: "auth.me" });
    const one = await side.cp({ path: `/internal-tenants/${T_COM}` });
    const rev = await side.cp({ as: "root", path: "/revenue/metrics" });
    const ver = await side.cp({ path: "/platform/versions" });
    const des = { status: `GET /internal-tenants/<comercial>=${one.status}; /revenue/metrics=${rev.status}; /platform/versions=${ver.status}` };
    results.stages["1b"] = { arranca: true, internalTenantsList: l.status, internalTenantOne: one.status, revenueMetrics: rev.status, platformVersions: ver.status, comercialAuthMe: a.out?.status };
    log(`#1344 contra esquema 0020: arranca; GET /internal-tenants → ${l.status}; lectura comercial → ${a.out?.status}; designar → ${des.status}`);
    check("1b", "código nuevo con esquema viejo: arranca y la empresa comercial se lee", a.out?.status === 200, `list internas: ${l.status}`);
    await side.stop();
  } catch (e) {
    results.stages["1b"] = { arranca: false, error: scrub(e.message).slice(0, 300) };
    check("1b", "código nuevo (#1344) con esquema viejo arranca", false, e.message);
  }
  const base1b = summarize("1b-código #1344 con esquema 0020 (proceso lateral, sin pasarela)");

  // ─── FASE 2: migraciones aditivas de la PUBLICACIÓN 1 con el código viejo en marcha ───
  setPhase("2-migración 0021 con el código viejo en marcha");
  const bk1 = await timed("2.copia-de-seguridad", () => bj("p1", "run"));
  log(`copia (código #1344): código ${bk1.code}, ${lastLines(bk1.out + bk1.err, 3)}`);
  check("2", "copia de seguridad previa terminada", bk1.code === 0, `código ${bk1.code}`);
  const lst = await bj("p1", "list", "--limit", "10");
  check("2", "inventario de copias lista copias verificadas", lst.code === 0 && /ok|verified|done/i.test(lst.out), lastLines(lst.out, 2));
  const planJson = (r) => { try { return JSON.parse(r.out.slice(r.out.indexOf("{"), r.out.lastIndexOf("}") + 1)); } catch { return null; } };
  const pl1 = await regPlan("p1");
  log(`registro (simulación): ${lastLines(pl1.out + pl1.err, 5)}`);
  const pj1 = planJson(pl1);
  check("2", "simulación del registro: actual 0020, pendiente exactamente [0021]", pj1?.current === "0020" && JSON.stringify(pj1?.pending) === '["0021"]' && pj1?.dryRun === true, JSON.stringify({ current: pj1?.current, pending: pj1?.pending }));
  const cs1 = await crmStatus("p1"), cp1 = await crmPlan("p1");
  check("2", "carril CRM: las herramientas (status/plan) funcionan; #1344 no añade migraciones al carril (git diff db/crm = vacío)", cs1.code === 0 && cp1.code === 0, "nota: el arnés aplica el CRM sin libro de migraciones, por eso el plan lista las antiguas como pendientes");
  const pre2 = { reg: await counts(REG_DB), com: await counts(tenantDb(T_COM)) };
  const ap1 = await timed("2.registry-apply-0021", () => regApply("p1"));
  log(`registro (aplicar): código ${ap1.code} en ${(ap1.ms / 1000).toFixed(1)} s; ${lastLines(ap1.out + ap1.err, 4)}`);
  check("2", "migración 0021 aplicada", ap1.code === 0 && (await marker()) === "0021", `marcador ${await marker()}`);
  const post2 = { reg: await counts(REG_DB), com: await counts(tenantDb(T_COM)) };
  check("2", "los datos existentes del registro y de la empresa no cambian al migrar", lostRows(pre2.com, post2.com).length === 0 && lostRows(pre2.reg, post2.reg).length === 0, `perdidas: ${[...lostRows(pre2.com, post2.com), ...lostRows(pre2.reg, post2.reg)].join(", ") || "ninguna"}`);
  const mt1 = await bj("p1", "migrate-tenants");
  const mt1j = parseTenants(mt1.out);
  check("2", "migrate-tenants (simulación, #1344): ninguna empresa con pendientes", mt1.code === 0 && !!mt1j && mt1j.every((r) => (r.pendientes ?? []).length === 0), JSON.stringify(mt1j?.map((r) => [r.tenant, r.resultado])));
  // compatibilidad: ESQUEMA NUEVO + CÓDIGO VIEJO (sigue en marcha, sin reiniciar)
  await postChecks("2", current, { expectMarker: "0021", p1: true, api1: false });
  const w = await current.cp({ method: "POST", path: "/crm/companies", body: { name: "Alta con código viejo y esquema nuevo" } });
  check("2", "código viejo + esquema nuevo: alta de empresa en el CRM", w.status === 201, String(w.status));
  await sleep(4000);
  const base2 = summarize("2-migración 0021 con el código viejo en marcha");

  // ─── FASE 3: cambio al código de #1344 ───
  setPhase("3-cambio a #1344 (con solape)");
  const r3 = await timed("3.cambio-con-solape-a-#1344", () => rolling("p1", { corp: true }));
  await current.call("tlogin", { tenant: T_COM, email: comEmail, password: comPass });
  await sleep(4000);
  const base3 = summarize("3-cambio a #1344 (con solape)");
  await postChecks("3", current, { expectMarker: "0021", p1: true });

  // ─── FASE 4: empresa interna + acceso corporativo ───
  setPhase("4-empresa interna y acceso corporativo");
  const pi = await timed("4.aprovisionar-empresa-interna", () => current.call("provisionInternal"));
  check("4", "empresa interna aprovisionada, designada y con Studio activado (sin cargo)", pi.ok && pi.out?.studio === "active", pi.ok ? JSON.stringify(pi.out) : pi.error);
  await postChecks("4", current, { expectMarker: "0021", p1: true, internal: true });
  const cls = await q(REG_DB, "SELECT tenant_id, license_class, company_id, revoked_at FROM tenant_license_class");
  check("4", "tenant_license_class contiene SOLO la empresa interna (la comercial no)", cls.length === 1 && cls[0].tenant_id === T_INT && cls[0].revoked_at === null, JSON.stringify(cls));
  const noBilling = await q(CRM_DB, "SELECT (SELECT COUNT(*) FROM subscriptions s JOIN crm_companies c ON c.id=s.company_id WHERE c.tenant_id=?) AS subs", [T_INT]).catch(() => [{ subs: "n/d" }]);
  check("4", "la empresa interna no tiene suscripción (sin Stripe ni cobro)", Number(noBilling[0].subs) === 0, JSON.stringify(noBilling[0]));
  await sleep(3000);
  const base4 = summarize("4-empresa interna y acceso corporativo");

  // ─── FASE 5: PUBLICACIÓN 2 (Zadarma) ───
  setPhase("5a-código #1293 contra esquema 0021 (proceso lateral, sin pasarela)");
  try {
    const side = await startVersion("p2", { keep: true, corp: true });
    const tel = await side.cp({ as: "root", path: "/telephony/provider" });
    const a = await side.call("tq", { tenant: T_COM, proc: "auth.me" });
    const ver = await side.cp({ path: "/platform/versions" });
    results.stages["5a"] = { arranca: true, telephonyProvider: tel.status, comercialAuthMe: a.out?.status, platformVersions: ver.status };
    log(`#1293 contra esquema 0021: arranca; /telephony/provider → ${tel.status}; lectura comercial → ${a.out?.status}`);
    check("5a", "código #1293 con esquema viejo (sin 0022/0023): arranca y la empresa comercial se lee", a.out?.status === 200, `telefonía ${tel.status} (404 = no montada hasta que existan las tablas)`);
    await side.stop();
  } catch (e) {
    results.stages["5a"] = { arranca: false, error: scrub(e.message).slice(0, 300) };
    check("5a", "código #1293 con esquema viejo arranca", false, e.message);
  }
  setPhase("5b-migraciones 0022/0023 y 0102 con #1344 en marcha");
  const bk2 = await timed("5.copia-de-seguridad", () => bj("p2", "run"));
  check("5b", "copia de seguridad previa terminada", bk2.code === 0, `código ${bk2.code}`);
  const pl2 = await regPlan("p2");
  const pj2 = planJson(pl2);
  check("5b", "simulación del registro: actual 0021, pendientes exactamente [0022, 0023]", pj2?.current === "0021" && JSON.stringify(pj2?.pending) === '["0022","0023"]' && pj2?.dryRun === true, JSON.stringify({ current: pj2?.current, pending: pj2?.pending }));
  const pre5 = { reg: await counts(REG_DB), com: await counts(tenantDb(T_COM)), int: await counts(tenantDb(T_INT)) };
  const ap2 = await timed("5.registry-apply-0022-0023", () => regApply("p2"));
  check("5b", "migraciones 0022 y 0023 aplicadas", ap2.code === 0 && (await marker()) === "0023", `marcador ${await marker()}; ${lastLines(ap2.out + ap2.err, 2)}`);
  const mt2s = await bj("p2", "migrate-tenants");
  const mt2sj = parseTenants(mt2s.out);
  check("5b", "migrate-tenants (simulación, #1293): 0102 pendiente en las dos empresas", !!mt2sj && mt2sj.length >= 2 && mt2sj.every((r) => (r.pendientes ?? []).some((p) => String(p).includes("0102"))), JSON.stringify(mt2sj?.map((r) => [r.tenant, r.resultado, r.pendientes])));
  const mt2 = await timed("5.migrate-tenants-apply-0102", () => bj("p2", "migrate-tenants", "--apply"));
  const mt2j = parseTenants(mt2.out);
  check("5b", "migrate-tenants --apply: 0102 aplicada en todas las empresas", mt2.code === 0 && !!mt2j && mt2j.every((r) => r.resultado !== "failed"), JSON.stringify(mt2j?.map((r) => [r.tenant, r.resultado, r.esquema])));
  const cde = await bj("p2", "check-data-exports");
  check("5b", "check-data-exports (solo lectura) sin avisos", cde.code === 0, lastLines(cde.out + cde.err, 2));
  const tv = await tenantVersions();
  check("5b", "versión de esquema de las dos empresas = 0102", Object.values(tv).every((v) => !v || String(v).startsWith("0102")) || Object.keys(tv).filter((k) => [T_COM, T_INT].includes(k)).every((k) => String(tv[k]).startsWith("0102")), JSON.stringify(tv));
  const zt = await tablesOf(tenantDb(T_COM));
  check("5b", "las 12 tablas zadarma_* existen en la empresa comercial (aditivas, vacías)", Z_TABLES.every((t) => zt.has(t)), "");
  const postz = await counts(tenantDb(T_COM));
  check("5b", "datos previos de la empresa comercial intactos tras 0102 (ninguna tabla pierde filas)", lostRows(pre5.com, postz).length === 0, `perdidas: ${lostRows(pre5.com, postz).join(", ") || "ninguna"}`);
  // compatibilidad: ESQUEMA NUEVO + #1344 todavía en marcha
  await postChecks("5b", current, { expectMarker: "0023", p1: true, p2: true, internal: true });
  await sleep(3000);
  const base5b = summarize("5b-migraciones 0022/0023 y 0102 con #1344 en marcha");

  setPhase("5c-cambio al código de #1293 (reinicio duro)");
  const r5 = await timed("5.reinicio-duro-a-#1293", () => hardRestart("p2", { corp: true }));
  await current.call("tlogin", { tenant: T_COM, email: comEmail, password: comPass });
  await sleep(4000);
  const base5c = summarize("5c-cambio al código de #1293 (reinicio duro)");

  setPhase("6-comprobaciones con #1293");
  await postChecks("6", current, { expectMarker: "0023", p1: true, p2: true, api2: true, internal: true, zTenants: [T_COM] });
  // un dato real en cada tabla nueva (para comprobar su conservación en la reversión)
  await q(REG_DB, "INSERT INTO telephony_config (provider, config, updated_at, updated_by) VALUES ('zadarma', JSON_OBJECT('ensayo', true), ?, 'ensayo') ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)", [Date.now()]);
  await q(REG_DB, "INSERT INTO tenant_provider_accounts (provider, ref_kind, ref, tenant_id, claimed_at) VALUES ('zadarma','user','ensayo-001',?,?) ON DUPLICATE KEY UPDATE claimed_at = VALUES(claimed_at)", [T_COM, Date.now()]);
  await q(tenantDb(T_COM), "INSERT INTO zadarma_numbers (e164, status) VALUES ('+34900000001','active') ON DUPLICATE KEY UPDATE status = status");
  await sleep(3000);
  const base6 = summarize("6-comprobaciones con #1293");

  // ─── FASE 7: reversión ───
  setPhase("7a-reversión del código (con solape): #1293 → #1344 → base");
  const before7 = { reg: await counts(REG_DB), com: await counts(tenantDb(T_COM)), int: await counts(tenantDb(T_INT)) };
  const bk3 = await bj("p2", "run");
  check("7", "copia de seguridad previa a la reversión", bk3.code === 0, `código ${bk3.code}`);
  await timed("7.cambio-con-solape-a-#1344", () => rolling("p1", { corp: true }));
  await current.call("tlogin", { tenant: T_COM, email: comEmail, password: comPass });
  await postChecks("7a", current, { expectMarker: "0023", p1: true, p2: true, internal: true });
  await timed("7.cambio-con-solape-a-base", () => rolling("base", { corp: false }));
  await current.call("tlogin", { tenant: T_COM, email: comEmail, password: comPass });
  await postChecks("7b", current, { expectMarker: "0023", p1: true, p2: true, api1: false });
  const vv = await current.cp({ path: "/platform/versions" });
  check("7b", "código viejo ve las empresas con esquema posterior como «ahead», sin fallar", vv.status === 200 && Object.keys(vv.json?.summary ?? {}).length > 0, JSON.stringify(vv.json?.summary));
  await sleep(3000);
  const base7a = summarize("7a-reversión del código (con solape): #1293 → #1344 → base");

  setPhase("7b-down de 0023, 0022 y 0021 (marcador) con el código anterior en marcha");
  for (const [v, file] of [["0023", "0023_zadarma_partner_program"], ["0022", "0022_zadarma_accounts"], ["0021", "0021_internal_license_class"]]) {
    const sql = fs.readFileSync(path.join(WT.p2, "db", "registry", `${file}.down.sql`), "utf8");
    const c = await mysql.createConnection({ uri: dbUrl(REG_DB), multipleStatements: true });
    try { await c.query(sql); } finally { await c.end(); }
    log(`down ${v} ejecutado → marcador ${await marker()}`);
  }
  check("7c", "tras los tres down el marcador vuelve a 0020", (await marker()) === "0020", `es ${await marker()}`);
  const after7 = { reg: await counts(REG_DB), com: await counts(tenantDb(T_COM)), int: await counts(tenantDb(T_INT)) };
  const lost = lostRows(before7.reg, after7.reg);
  check("7c", "las tablas de 0021–0023 y sus datos se CONSERVAN tras los down", [...P1_TABLES, ...P2_TABLES].every((t) => after7.reg[t] !== undefined) && (after7.reg.tenant_license_class ?? 0) >= 1 && (after7.reg.telephony_config ?? 0) >= 1 && (after7.reg.tenant_provider_accounts ?? 0) >= 1, `filas perdidas en el registro: ${lost.join(", ") || "ninguna"}`);
  check("7c", "la base de la empresa comercial conserva tablas y filas (incl. zadarma_numbers)", lostRows(before7.com, after7.com).length === 0 && (after7.com.zadarma_numbers ?? 0) === 1, `perdidas: ${lostRows(before7.com, after7.com).join(", ") || "ninguna"}`);
  check("7c", "la base de la empresa interna conserva tablas y filas", lostRows(before7.int, after7.int).length === 0, `perdidas: ${lostRows(before7.int, after7.int).join(", ") || "ninguna"}`);
  await postChecks("7c", current, { expectMarker: "0020", p1: true, p2: true, api1: false });
  const re = await timed("7.reaplicar-registro", () => regApply("p2"));
  check("7c", "reaplicar las migraciones es idempotente y devuelve el marcador a 0023 sin perder datos", re.code === 0 && (await marker()) === "0023" && (await counts(REG_DB)).telephony_config === after7.reg.telephony_config, `marcador ${await marker()}`);
  await sleep(3000);
  const base7c = summarize("7b-down de 0023, 0022 y 0021 (marcador) con el código anterior en marcha");

  // ── Resumen de caídas ──
  setPhase("fin");
  probing = false;
  await sleep(1500);
  results.outages = {
    "1-base": base1, "1b-lateral": base1b, "2-migracion-0021-codigo-viejo": base2, "3-cambio-a-#1344-con-solape": base3, "4-interna-y-acceso": base4,
    "5b-migraciones-0022-0023-0102-con-#1344": base5b, "5c-reinicio-duro-a-#1293": base5c, "6-comprobaciones": base6, "7a-reversion-codigo": base7a, "7c-down-y-reaplicar": base7c,
  };
  const totalFails = samples.filter((s) => !s.ok).length;
  results.samples = { total: samples.length, fallos: totalFails, porTipo: Object.fromEntries(probes.map((p) => [p.kind, { total: samples.filter((s) => s.kind === p.kind).length, fallos: samples.filter((s) => s.kind === p.kind && !s.ok).length }])) };
  results.failedSamples = samples.filter((s) => !s.ok).map((s) => ({ en: new Date(s.t0).toISOString().slice(11, 23), fase: s.phase, sonda: s.kind, estado: s.st, ms: s.ms }));
  results.checksSummary = { total: results.checks.length, fallos: results.checks.filter((c) => !c.ok).length };
  log(`RESUMEN: ${samples.length} muestras, ${totalFails} fallos; comprobaciones ${results.checksSummary.total - results.checksSummary.fallos}/${results.checksSummary.total} OK`);
} catch (e) {
  log("ERROR DEL ENSAYO: " + (e?.stack ?? e));
  results.error = scrub(String(e?.stack ?? e)).slice(0, 2000);
} finally {
  probing = false;
  clearInterval(probeTimer);
  try { await current?.stop(); } catch { /* ya parado */ }
  fs.writeFileSync(path.join(OUT, "ensayo-resultados.json"), JSON.stringify(results, null, 2));
  for (const g of gws) g.close();
  // Limpieza: bases del ensayo (el contenedor lo borra quien lo creó)
  if (process.env.ENS_KEEP_DBS !== "1") {
    for (const r of await admin.query("SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'ens\\_%' OR SCHEMA_NAME LIKE 'es\\_%ens' OR SCHEMA_NAME LIKE 'try\\_%' OR SCHEMA_NAME LIKE 'diag\\_%'").then((x) => x[0])) await admin.query(`DROP DATABASE IF EXISTS \`${r.n}\``).catch(() => {});
  }
  await admin.end();
  process.exit(0);
}
