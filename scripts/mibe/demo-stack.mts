/**
 * Pila local AISLADA para la demostración visual de Mi Big Elephant (nada de producción, dominios `*.localhost`).
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:<clave>@127.0.0.1:<puerto>/ pnpm exec tsx scripts/mibe/demo-stack.mts
 *
 * Arranca el plano de control y el Core reales con el arnés de pruebas (MySQL local), da de alta una empresa propia
 * SIN plan ni prueba, la designa como corporativa interna con la sesión de un superadministrador y publica un único
 * origen para el navegador:
 *   http://localhost:<puerto>                → CRM central (compilado) y /cp/v1 → plano de control
 *   http://<empresa>.localhost:<puerto>      → panel de la empresa (cliente compilado del Core) y su API
 * Sin correos, sin cobros y sin servicios externos. Se detiene con Ctrl+C (borra las BD de la demostración).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
// Telefonía SIMULADA (sin red, sin compras, sin llamadas): el mismo interruptor que el servidor real
process.env.ZADARMA_MODE = "simulated";
// El arnés de pruebas usa __dirname (CommonJS/vitest); en ESM se declara antes de cargarlo
(globalThis as any).__dirname = path.resolve("server");
const { startElephantStack, PLATFORM } = await import("../../server/elephantStack.testkit");

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
if (!URL_) throw new Error("Falta REGISTRY_TEST_DATABASE_URL");
const PORT = Number(process.env.DEMO_PORT ?? 8085);
const CRM_DIST = path.resolve(process.env.DEMO_CRM_DIST ?? "../wt-validacion-crm/dist");
const CORE_DIST = path.resolve("dist/public");
const CRM_HOST = "localhost";

// Opcional: permite SOLO una dirección local (p. ej. un catálogo de pruebas en 127.0.0.1) saliendo del bloqueo de red del arnés
const realFetch = globalThis.fetch;
const s = await startElephantStack(URL_, {
  label: "mibedemo",
  humanOperators: true,
  usage: true,
  telephony: true,
  // Con el QA de permisos de telefonía: canal del plano de control para contrastar las capacidades de la sesión abierta (#1415)
  ...(process.env.DEMO_QA_TELEFONIA === "1" ? { support: true } : {}),
  corporateSecret: crypto.randomBytes(24).toString("hex"),
  // Canal del plano de control con el Core para leer el estado real de las integraciones (DEMO_OPS_ACCESS=1)
  ...(process.env.DEMO_OPS_ACCESS === "1" ? { opsAccessSecret: crypto.randomBytes(24).toString("hex") } : {}),
  humanOrigin: `http://${CRM_HOST}:${PORT}`,
  corporateOrigin: (domain) => `http://${domain.replace(new RegExp(`\\.${PLATFORM.replace(/\./g, "\\.")}$`), ".localhost")}:${PORT}`,
});

const allow = process.env.DEMO_ALLOW_FETCH_PREFIX;
if (allow && /^http:\/\/127\.0\.0\.1:\d+/.test(allow)) {
  const blocked = globalThis.fetch;
  globalThis.fetch = ((input: any, init?: any) => (String(input instanceof URL ? input.href : typeof input === "string" ? input : input.url).startsWith(allow) ? realFetch(input, init) : blocked(input, init))) as typeof fetch;
}

const json = (r: { status: number; json: any; raw: string }, want: number) => {
  if (r.status !== want) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 300)}`);
  return r.json;
};
const companyId = json(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name: "Big Elephant (empresa propia)" } }), 201).company.id;
const contactId = json(await s.cp("POST", `/crm/companies/${companyId}/contacts`, { token: s.adminToken, body: { name: "Administración", email: "administracion@bigelephant.example" } }), 201).contact.id;
const tenantId = `bigelephant-${s.run}`;
json(await s.cp("POST", `/crm/companies/${companyId}/onboard`, { token: s.adminToken, body: { tenantId, adminContactId: contactId } }), 201);
s.tenants.push(tenantId);
const root = await s.operatorSession("root");
json(await s.cp("PUT", `/internal-tenants/${tenantId}`, { headers: root.headers, body: { reason: "Uso propio de la compañía", companyId } }), 200);

// Consumo de ejemplo de los últimos 14 días (solo en este entorno aislado) y un presupuesto, para ver «Mis recursos» con datos
const h0 = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const seed: Array<[string, string, Date, number]> = [];
for (let d = 0; d < 14; d++) {
  const at = new Date(h0 - d * 86_400_000);
  seed.push([tenantId, "llm.tokens.input", at, 400_000 + d * 35_000], [tenantId, "llm.tokens.output", at, 90_000 + d * 4_000], [tenantId, "email.sent", at, 40 + d], [tenantId, "http.response.bytes", at, 60_000_000 + d * 1_000_000]);
  if (d % 3 === 0) seed.push([tenantId, "ext.vapi.cost.measured_microusd", at, 250_000]);
}
await s.regPool.query("INSERT INTO usage_hourly (tenant_id, metric, hour_start, quantity) VALUES ?", [seed]);
json(await s.cp("PUT", `/internal-tenants/${tenantId}/budgets`, { headers: root.headers, body: { scope: "total", monthlyCents: 150, warnPct: 80 } }), 200);

// ── QA de telefonía: permiso corporativo (solo con DEMO_QA_TELEFONIA=1; solo arnés) ─────────────────────────────
// Empresa cliente ficticia + control LOCAL (127.0.0.1:PORT+1) para licenciar, conceder permisos por la interfaz del CRM (misma ruta
// que una persona) y obtener enlaces de entrada desde Mi Big Elephant. Zadarma SIMULADO: ni llamadas, ni SMS, ni proveedor, ni cobro.
let qa: Record<string, unknown> | null = null;
if (process.env.DEMO_QA_TELEFONIA === "1") {
  const bcrypt = (await import("bcryptjs")).default;
  // Studio interno activo: la entrada desde Mi Big Elephant exige una pantalla de un módulo activo
  json(await s.cp("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/activate`, { token: s.operatorTokens.admin, body: {} }), 200);
  const clientId = `qacliente-${s.run}`;
  const cCompany = json(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name: "Cliente QA telefonía" } }), 201).company.id;
  const cContact = json(await s.cp("POST", `/crm/companies/${cCompany}/contacts`, { token: s.adminToken, body: { name: "Administración", email: `admin-${clientId}@prueba.example` } }), 201).contact.id;
  json(await s.cp("POST", `/crm/companies/${cCompany}/onboard`, { token: s.adminToken, body: { tenantId: clientId, adminContactId: cContact } }), 201);
  s.tenants.push(clientId);
  const pw = `Qa-${crypto.randomBytes(8).toString("hex")}!`;
  for (const [t, email] of [[tenantId, "administracion@bigelephant.example"], [clientId, `admin-${clientId}@prueba.example`]] as const) {
    const c = await s.tenantConn(t);
    await c.query("UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(pw, 10), email]);
    await c.end();
  }
  const { MysqlCapabilityStore } = await import("../../server/_core/capabilities/store");
  const caps = new MysqlCapabilityStore(s.regPool);
  let seq = 0;
  const sessions = new Map<string, Awaited<ReturnType<typeof s.operatorSession>>>();
  const sess = async (w: "root" | "sara" | "ana") => { if (!sessions.has(w)) sessions.set(w, await s.operatorSession(w)); return sessions.get(w)!; };
  const ctl = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const b = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const out = (code: number, o: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    try {
      if (req.url === "/qa/license") {
        await caps.apply(b.tenant === "client" ? clientId : tenantId, [{ capabilityId: b.capability, siteId: "", status: b.status, validUntil: null, source: "operator" }], { actor: "operator:qa", reason: "prueba", now: Date.now() + ++seq });
        return out(200, { ok: true });
      }
      if (req.url === "/qa/grant") {
        const list = await s.cp("GET", `/internal-tenants/${tenantId}/permissions`, { headers: (await sess("root")).headers });
        const target = (list.json.operators as Array<{ id: number; email: string }>).find((o) => String(o.email).startsWith(b.who));
        const r = await s.cp("PUT", `/internal-tenants/${tenantId}/permissions/${target!.id}`, { headers: (await sess("root")).headers, body: { capability: b.capability ?? "telephony.manage", allowed: b.allowed } });
        return out(r.status, { status: r.status });
      }
      if (req.url === "/qa/enter") {
        const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: (await sess(b.who)).headers, body: { path: b.path ?? "/admin/studio" } });
        return out(r.status, { enterUrl: r.json?.enterUrl });
      }
      out(404, {});
    } catch (e) { out(500, { error: String(e) }); }
  });
  await new Promise<void>((r) => ctl.listen(PORT + 1, "127.0.0.1", r));
  qa = { control: `http://127.0.0.1:${PORT + 1}`, client: { tenantId: clientId, panel: `http://${clientId}.localhost:${PORT}/`, email: `admin-${clientId}@prueba.example`, password: pw }, internal: { email: "administracion@bigelephant.example", password: pw } };
}

// ── QA de telefonía con DOS empresas ficticias (DEMO_QA_EMPRESAS=1) ───────────────────────────────────────────────────
// Solo para el arnés de QA local: empresas «qauno» y «qados» con identificadores fijos (para repetir el arranque), telefonía
// licenciada, acceso con una contraseña de PRUEBA y el agregador de medición real volcando cada segundo a usage_hourly.
const QA_PASSWORD = "Qa-Telefonia-Prueba-2026!";
const qaEmpresas: Array<{ tenantId: string; email: string; db: string }> = [];
if (process.env.DEMO_QA_EMPRESAS === "1") {
  const { default: bcrypt } = await import("bcryptjs");
  const { default: mysql } = await import("mysql2/promise");
  const { setMeterSink } = await import("../../server/_core/metering");
  const { UsageAggregator, MysqlUsageStore } = await import("../../server/_core/erm/usage");
  const { MysqlCapabilityStore } = await import("../../server/_core/capabilities/store");
  const agg = new UsageAggregator(new MysqlUsageStore(s.regPool), { flushMs: 1000 });
  agg.start();
  setMeterSink(agg);
  const caps = new MysqlCapabilityStore(s.regPool);
  const root2 = new URL(URL_);
  const admin = await mysql.createConnection({ uri: URL_, multipleStatements: false });
  let tick = 0;
  for (const [slug, name] of [["qauno", "Empresa QA Uno"], ["qados", "Empresa QA Dos"]] as const) {
    const cid = json(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name } }), 201).company.id;
    const email = `admin@${slug}.example`;
    const ct = json(await s.cp("POST", `/crm/companies/${cid}/contacts`, { token: s.adminToken, body: { name: "Administración QA", email } }), 201).contact.id;
    json(await s.cp("POST", `/crm/companies/${cid}/onboard`, { token: s.adminToken, body: { tenantId: slug, adminContactId: ct } }), 201);
    s.tenants.push(slug);
    for (const cap of ["phone", "voice-ai"]) await caps.apply(slug, [{ capabilityId: cap, siteId: "", status: "active" as never, validUntil: null, source: "operator" }], { actor: "operator:qa", reason: "QA local aislada", now: Date.now() + ++tick });
    const [dbs] = (await admin.query("SHOW DATABASES LIKE ?", [`es\\_${slug}%`])) as any;
    const db = String(Object.values(dbs[0])[0]);
    const c = await mysql.createConnection({ uri: URL_, database: db });
    await c.query("UPDATE users SET passwordHash = ? WHERE email = ?", [await bcrypt.hash(QA_PASSWORD, 4), email]);
    await c.end();
    qaEmpresas.push({ tenantId: slug, email, db });
  }
  await admin.end();
  void root2;
}

// ── Origen único para el navegador ─────────────────────────────────────────────
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff", ".webp": "image/webp" };
function serveFrom(dir: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const p = decodeURIComponent((req.url ?? "/").split("?")[0]);
  let f = path.join(dir, path.normalize(p));
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
}
function forward(port: number, host: string | null, req: http.IncomingMessage, res: http.ServerResponse) {
  // Como la pasarela real: el Core ve el host técnico y el host público llega en X-Forwarded-Host (defensa CSRF por origen)
  const headers = { ...req.headers, ...(host ? { host, "x-forwarded-host": String(req.headers.host ?? "") } : {}) };
  const up = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => void res.writeHead(502).end());
  req.pipe(up);
}
const server = http.createServer((req, res) => {
  const host = String(req.headers.host ?? "").split(":")[0];
  const url = req.url ?? "/";
  if (host === CRM_HOST) return url.startsWith("/cp/v1") ? forward(s.cpPort, null, req, res) : serveFrom(CRM_DIST, req, res);
  const tenant = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : null;
  if (!tenant) return void res.writeHead(404).end();
  if (/^\/(api|_corp|_support|uploads|trpc)\b/.test(url)) return forward(s.appPort, `${tenant}.${PLATFORM}`, req, res);
  serveFrom(CORE_DIST, req, res);
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
console.log(JSON.stringify({ ready: true, crm: `http://${CRM_HOST}:${PORT}/`, panel: `http://${tenantId}.localhost:${PORT}/`, tenantId, companyId, operator: "root", ...(qa ? { qaPermiso: qa } : {}), regDb: `mibedemo_reg_${s.run}`, qa: qaEmpresas.map((q) => ({ ...q, panel: `http://${q.tenantId}.localhost:${PORT}/`, password: QA_PASSWORD })) }));

const stop = async () => {
  server.close();
  await s.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
