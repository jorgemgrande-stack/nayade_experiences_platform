/**
 * Pila AISLADA para la validación visual remota (solo CI / laboratorio; nunca producción).
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:<clave>@127.0.0.1:3306/registry_test \
 *   LAB_PASSWORD_A=<efímera> LAB_PASSWORD_B=<efímera> pnpm exec tsx scripts/ci/visual-stack.mts
 *
 * Levanta con el arnés de pruebas (MySQL temporal) DOS empresas de laboratorio recién aprovisionadas desde la baseline:
 *   A = todas las capacidades y módulos concedidos (para recorrer todo el panel) con datos sintéticos;
 *   B = solo Essential, con sus propios datos sintéticos (comprobación de aislamiento entre empresas).
 * Un único origen para el navegador: http://<empresa>.localhost:<puerto> → cliente compilado del Core (dist/public)
 * y su API. Integraciones simuladas: sin red de salida (fetch bloqueado por el arnés), correo en proveedor falso.
 * Escribe STACK_INFO_FILE (sin contraseñas ni tokens) cuando está listo. Se detiene con SIGTERM.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";

(globalThis as any).__dirname = path.resolve("server");
const { startEssentialApp, data } = await import("../../server/essentialApp.testkit");
const { CAPABILITY_IDS } = await import("../../server/catalog/capabilities");
const { getModuleRegistry } = await import("../../server/_core/modules/runtime");

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
if (!URL_) throw new Error("Falta REGISTRY_TEST_DATABASE_URL");
const PW = { a: process.env.LAB_PASSWORD_A, b: process.env.LAB_PASSWORD_B };
if (!PW.a || !PW.b) throw new Error("Faltan LAB_PASSWORD_A / LAB_PASSWORD_B (contraseñas efímeras del job)");
const PORT = Number(process.env.STACK_PORT ?? 8100);
const CORE_DIST = path.resolve(process.env.CORE_DIST ?? "dist/public");
const INFO = path.resolve(process.env.STACK_INFO_FILE ?? "ci-out/stack.json");

const ess = await startEssentialApp(URL_, "visual", { realVoucherPdf: false });

// ── Empresa A: todo concedido ──────────────────────────────────────────────────────────────────
for (const cap of CAPABILITY_IDS) await ess.setCapability("a", cap, "active");
for (const m of getModuleRegistry().list()) {
  if (m.includedInBase) continue;
  await ess.grantModule("a", m.id).catch(() => undefined);
}
await ess.markPaid("a");

const adminEmail = (co: "a" | "b") => `admin@${ess.ids[co]}.example`;

// ── Datos sintéticos propios de cada empresa (nombres distintos para comprobar el aislamiento) ───
const ok = (r: { status: number; text: string }, what: string) => {
  if (r.status !== 200) throw new Error(`${what}: ${r.status} ${r.text.slice(0, 300)}`);
  return r;
};
const seeded: Record<string, { client: string; lead: string; page?: string }> = {};
for (const co of ["a", "b"] as const) {
  const up = co.toUpperCase();
  const ck = await ess.login(co, "admin");
  const client = `Cliente exclusivo ${up}`;
  ok(await ess.m(co, "crm.clients.create", { name: client, email: `cliente-${co}@lab.invalid`, company: `Laboratorio ${up} SL`, nif: co === "a" ? "B00000011" : "B00000022", city: "Ciudad Ejemplo" }, ck), "crm.clients.create");
  ok(await ess.m(co, "crm.clients.create", { name: `Segundo cliente ${up}`, email: `segundo-${co}@lab.invalid` }, ck), "crm.clients.create 2");
  const lead = `Solicitud exclusiva ${up}`;
  ok(await ess.m(co, "crm.leads.create", { name: lead, email: `lead-${co}@lab.invalid` }, ck), "crm.leads.create");
  ok(await ess.m(co, "products.createCategory", { slug: "general", name: `Categoría ${up}` }, ck), "createCategory");
  ok(await ess.m(co, "products.createLocation", { slug: "local", name: `Local ${up}` }, ck), "createLocation");
  const [c] = await ess.sql(co, "SELECT id FROM categories LIMIT 1");
  const [l] = await ess.sql(co, "SELECT id FROM locations LIMIT 1");
  ok(await ess.m(co, "products.create", { slug: `producto-${co}`, title: `Producto exclusivo ${up}`, categoryId: c.id, locationId: l.id, basePrice: "24.20", taxRate: "21", productType: "own" }, ck), "products.create");
  // Volumen y casos límite sintéticos (textos largos, importes altos, varias filas, estados distintos). Sin datos reales.
  // Solo con LAB_VOLUMEN=true (entrada «datos_volumen»): por defecto se mide con los datos mínimos de siempre. Mejor esfuerzo: un fallo de un alta extra se avisa y se cuenta, pero no tumba la pila (los datos base de arriba sí son obligatorios).
  const extra = { ok: 0, fallos: [] as string[] };
  const volumen = process.env.LAB_VOLUMEN === "true";
  const tryM = async (proc: string, input: unknown) => { const r = await ess.m(co, proc, input, ck); if (r.status === 200) extra.ok++; else extra.fallos.push(`${proc}: ${r.status} ${r.text.slice(0, 120)}`); return r; };
  const largo = "Distribuciones Internacionales de Material Deportivo y Servicios Auxiliares de Alta Montaña del Valle Septentrional";
  for (let i = 1; volumen && i <= 14; i++) {
    await tryM("crm.clients.create", { name: i % 4 === 0 ? `${largo} ${up}${i}` : `Laboratorio cliente ${up}${String(i).padStart(2, "0")} Ñandú-Müller`, email: `lab-${co}${i}@lab.invalid`, company: i % 3 === 0 ? `${largo} S.L.U. ${up}` : `Empresa de laboratorio ${up}${i} SL`, nif: `B0000${co === "a" ? 1 : 2}${String(100 + i)}`, city: i % 2 ? "Ciudad Ejemplo" : "Villa del Valle Muy Largo de Nombre Inventado" });
  }
  for (let i = 1; volumen && i <= 12; i++) {
    await tryM("crm.leads.create", { name: i % 5 === 0 ? `Solicitud laboratorio ${up}${i}: ${largo}` : `Solicitud laboratorio ${up}${String(i).padStart(2, "0")}`, email: `lead-lab-${co}${i}@lab.invalid` });
  }
  const precios = ["0.00", "9.90", "149.00", "1250.50", "24999.99", "99999.99"];
  for (let i = 0; volumen && i < precios.length; i++) {
    await tryM("products.create", { slug: `producto-lab-${co}-${i + 1}`, title: i === 5 ? `${largo} — paquete integral de temporada completa ${up}` : `Producto de laboratorio ${up}${i + 1}`, categoryId: c.id, locationId: l.id, basePrice: precios[i], taxRate: i % 2 ? "10" : "21", productType: "own" });
  }
  console.log(`Datos sintéticos extra (${co}): ${extra.ok} altas correctas, ${extra.fallos.length} fallidas`);
  for (const f of extra.fallos.slice(0, 5)) console.log(`::warning title=Dato sintético extra no creado::${f}`);
  seeded[co] = { client, lead };
}
// Página del sitio en borrador (la publica el recorrido de Studio, desde la interfaz)
{
  const ck = await ess.login("a", "admin");
  const r = await ess.m("a", "cms.createSitePage", { title: "Página de laboratorio", slug: "lab-pagina", template: "landing", addToMenu: false }, ck);
  if (r.status !== 200) throw new Error(`createSitePage: ${r.status} ${r.text.slice(0, 300)}`);
  seeded.a.page = "lab-pagina";
  void data;
}

// ── Contraseñas efímeras de los administradores (el arnés pone otras que no se exponen) ────────
for (const co of ["a", "b"] as const) {
  const hash = await bcrypt.hash(PW[co]!, 4);
  await ess.sql(co, "UPDATE users SET passwordHash = ?, inviteAccepted = 1 WHERE role = 'admin'", [hash]);
}
// ── Origen único para el navegador ─────────────────────────────────────────────────────────────
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff", ".webp": "image/webp", ".map": "application/json" };
function serveFrom(dir: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const p = decodeURIComponent((req.url ?? "/").split("?")[0]);
  let f = path.join(dir, path.normalize(p));
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
}
function forward(host: string, req: http.IncomingMessage, res: http.ServerResponse) {
  // Como la pasarela real: el Core ve el host técnico y el host público llega en X-Forwarded-Host (defensa CSRF por origen)
  const headers = { ...req.headers, host, "x-forwarded-host": String(req.headers.host ?? "") };
  const up = http.request({ host: "127.0.0.1", port: ess.port, path: req.url, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => void res.writeHead(502).end());
  req.pipe(up);
}
const byLabel = new Map([["a", ess.ids.a], ["b", ess.ids.b]]);
const server = http.createServer((req, res) => {
  const host = String(req.headers.host ?? "").split(":")[0];
  const tenant = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : null;
  if (!tenant || ![...byLabel.values()].includes(tenant)) return void res.writeHead(404).end();
  const co = tenant === ess.ids.a ? "a" : "b";
  if (/^\/(api|_corp|_support|uploads|trpc|sitemap|robots|file|files|invoice|order)/.test(req.url ?? "/")) return forward(ess.host(co), req, res);
  serveFrom(CORE_DIST, req, res);
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));

fs.mkdirSync(path.dirname(INFO), { recursive: true });
const info = {
  ready: true,
  port: PORT,
  companies: (["a", "b"] as const).map((co) => ({ co, tenantId: ess.ids[co], origin: `http://${ess.ids[co]}.localhost:${PORT}`, adminEmail: adminEmail(co), ...seeded[co] })),
};
fs.writeFileSync(INFO, JSON.stringify(info, null, 1));
console.log(JSON.stringify({ ready: true, port: PORT, companies: info.companies.map((c) => c.tenantId) }));

const stop = async () => {
  server.close();
  await ess.close().catch(() => undefined);
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
