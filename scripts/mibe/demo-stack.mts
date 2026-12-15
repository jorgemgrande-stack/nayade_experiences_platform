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

const s = await startElephantStack(URL_, {
  label: "mibedemo",
  humanOperators: true,
  usage: true,
  telephony: true,
  corporateSecret: crypto.randomBytes(24).toString("hex"),
  humanOrigin: `http://${CRM_HOST}:${PORT}`,
  corporateOrigin: (domain) => `http://${domain.replace(new RegExp(`\\.${PLATFORM.replace(/\./g, "\\.")}$`), ".localhost")}:${PORT}`,
});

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

// Plantilla ficticia para la documentación visual: personas con roles distintos y un ajuste individual (publicar contenidos)
const extra: Array<[string, string, string, string, string]> = [
  ["pablo", "Pablo Publicador", "sales", "Cobre-Faro-Nube-5512", "pablo"],
  ["luis", "Luis Soporte", "support", "Verde-Mesa-Rio-3307", "luis"],
  ["marta", "Marta Consulta", "readonly", "Lila-Torre-Mar-9902", "marta"],
];
const opIds: Record<string, number> = {};
for (const [username, displayName, role, password, slug] of extra) {
  const r = json(await s.cp("POST", "/operators", { headers: root.headers, body: { username, email: `${slug}-${s.run}@big.example`, displayName, role, password } }), 201);
  opIds[username] = r.operator.id;
}
json(await s.cp("PUT", `/internal-tenants/${tenantId}/permissions/${opIds.pablo}`, { headers: root.headers, body: { capability: "content.publish", allowed: true } }), 200);
json(await s.cp("PUT", `/internal-tenants/${tenantId}/permissions/${opIds.marta}`, { headers: root.headers, body: { capability: "usage.view", allowed: false } }), 200);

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
console.log(JSON.stringify({ ready: true, crm: `http://${CRM_HOST}:${PORT}/`, panel: `http://${tenantId}.localhost:${PORT}/`, tenantId, companyId, operator: "root" }));

const stop = async () => {
  server.close();
  await s.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
