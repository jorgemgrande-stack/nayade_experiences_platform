/**
 * Pila AISLADA del plano de control + CRM para la validación remota del repositorio big-elephant-crm (solo CI).
 *
 *   REGISTRY_TEST_DATABASE_URL=... CRM_DIST=<dist del CRM> STACK_HUMAN_PASSWORD=<efímera> pnpm exec tsx scripts/ci/crm-stack.mts
 *
 * Arranca el plano de control real (arnés de pruebas, MySQL temporal) con operadores de laboratorio (root, sara, ana, marta;
 * contraseña efímera STACK_HUMAN_PASSWORD) y sirve el CRM compilado en el mismo origen: http://localhost:<puerto>
 * (/cp/v1 → plano de control). Sin correo real ni cobros ni servicios externos. Escribe STACK_INFO_FILE al estar lista
 * (incluye el token de servicio efímero: no subirlo como artefacto). Se detiene con SIGTERM.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

(globalThis as any).__dirname = path.resolve("server");
const { startElephantStack } = await import("../../server/elephantStack.testkit");
const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
if (!URL_) throw new Error("Falta REGISTRY_TEST_DATABASE_URL");
if (!process.env.STACK_HUMAN_PASSWORD) throw new Error("Falta STACK_HUMAN_PASSWORD (contraseña efímera de los operadores de laboratorio)");
const PORT = Number(process.env.STACK_PORT ?? 8110);
const CRM_DIST = path.resolve(process.env.CRM_DIST ?? "../crm/dist");
const INFO = path.resolve(process.env.STACK_INFO_FILE ?? "ci-out/stack.json");
if (!fs.existsSync(path.join(CRM_DIST, "index.html"))) throw new Error(`No hay CRM compilado en ${CRM_DIST}`);

const s = await startElephantStack(URL_, { label: "crmvis", humanOperators: true, support: true, perMinute: 100_000, humanOrigin: `http://localhost:${PORT}` });

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff" };
const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (url.startsWith("/cp/v1")) {
    const up = http.request({ host: "127.0.0.1", port: s.cpPort, path: url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on("error", () => void res.writeHead(502).end());
    return void req.pipe(up);
  }
  const p = decodeURIComponent(url.split("?")[0]);
  let f = path.join(CRM_DIST, path.normalize(p));
  if (!f.startsWith(CRM_DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(CRM_DIST, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));

fs.mkdirSync(path.dirname(INFO), { recursive: true });
fs.writeFileSync(INFO, JSON.stringify({ ready: true, crm: `http://localhost:${PORT}`, cp: `http://localhost:${PORT}`, operator: "root", serviceToken: s.adminToken }));
console.log(JSON.stringify({ ready: true, crm: `http://localhost:${PORT}` }));

const stop = async () => { server.close(); await s.close().catch(() => undefined); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
