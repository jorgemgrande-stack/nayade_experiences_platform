/**
 * Pila local AISLADA para validar el circuito de soporte (nada de producción, dominios `*.localhost`, sin correo real).
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:<clave>@127.0.0.1:<puerto>/ pnpm exec tsx scripts/soporte/qa-stack.mts
 *
 * Arranca el plano de control y el Core reales con el arnés de pruebas (MySQL local), da de alta DOS empresas con su
 * usuario administrador y publica un único origen:
 *   http://localhost:<puerto>             → CRM central (compilado) y /cp/v1 → plano de control
 *   http://<empresa>.localhost:<puerto>   → panel de la empresa (cliente del Core compilado) y su API
 *   http://localhost:<puerto>/__qa/…      → solo pruebas: bandeja de correo EN MEMORIA y fallo simulado del proveedor
 * El correo de plataforma es un proveedor en memoria: nada sale de la máquina.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
(globalThis as any).__dirname = path.resolve("server");
const { startElephantStack, verifyTrialDomain, PLATFORM } = await import("../../server/elephantStack.testkit");
const { MailProviderError } = await import("../../server/mail/types");

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
if (!URL_) throw new Error("Falta REGISTRY_TEST_DATABASE_URL");
const PORT = Number(process.env.QA_PORT ?? 8095);
const CRM_DIST = path.resolve(process.env.QA_CRM_DIST ?? "../wt-soporte-crm/dist");
const CORE_DIST = path.resolve("dist/public");
const PW = "Panel-Segura-2026-qa!";

const s = await startElephantStack(URL_, { label: "soporteqa", humanOperators: true, support: true, supportAttachments: process.env.QA_ADJUNTOS !== "off", attachmentAccess: process.env.QA_ACCESS === "on", antivirus: process.env.QA_AV === "unconfigured" ? "unconfigured" : undefined, humanOrigin: `http://localhost:${PORT}` });
const kit = s.support!;

const signUp = async (company: string, email: string) => {
  const r = await s.cp("POST", "/public/trial", { body: { email, companyName: company, termsAccepted: true, termsVersion: "2026-10-21", idempotencyKey: crypto.randomBytes(12).toString("hex") } });
  if (r.status !== 202) throw new Error(`alta ${company}: ${r.status} ${r.raw}`);
  const v = await verifyTrialDomain(s, email);
  const tenantId = String(v.json.domain).split(".")[0];
  s.tenants.push(tenantId);
  const w = s.welcomeLink(email);
  if (!w) throw new Error(`sin enlace de bienvenida para ${email}`);
  const set = await s.m(tenantId, "public.setPassword", { token: w.token, password: PW });
  if (set.status !== 200) throw new Error(`setPassword ${set.status} ${set.raw.slice(0, 200)}`);
  return { tenantId, email, company };
};
const a = await signUp("Empresa Acme QA", `lucia-${s.run}@example.com`);
const b = await signUp("Empresa Beta QA", `pablo-${s.run}@example.com`);

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff" };
function serveFrom(dir: string, req: http.IncomingMessage, res: http.ServerResponse) {
  const p = decodeURIComponent((req.url ?? "/").split("?")[0]);
  let f = path.join(dir, path.normalize(p));
  if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dir, "index.html");
  res.writeHead(200, { "content-type": MIME[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
}
function forward(port: number, host: string | null, req: http.IncomingMessage, res: http.ServerResponse) {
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
  if (host === "localhost" && url.startsWith("/__qa/")) {
    if (url.startsWith("/__qa/mail")) {
      const rows = kit.mailStore.rows.map((r) => ({ id: r.id, key: r.idempotencyKey, status: r.status, reason: r.reason, to: r.recipientMasked, subject: r.subject, tenant: r.tenantId }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ rows, sent: kit.provider.sent.length }));
    } else if (url.startsWith("/__qa/seed-cliente")) {
      // Solo pruebas: incidencias SINTÉTICAS de la empresa indicada (caso de cinco mensajes y otros estados). Sin correo real.
      void (async () => {
        const q = new URL(url, "http://x").searchParams;
        const tenantId = String(q.get("tenant")), email = String(q.get("email"));
        const cust = `customer:${tenantId}/${email}`, team = "agente-ana";
        const T = kit.tickets;
        const five = await T.create({ tenantId, title: "Las facturas no se envían", description: "Desde ayer las facturas salen sin enviar.", category: "billing", priority: "normal", requester: email }, cust);
        await T.reply(five.id, "Recibido, lo estamos mirando.", team, { silent: true });
        await T.reply(five.id, "Nota PRIVADA del equipo: sospecho del proveedor SMTP.", team, { internal: true, silent: true });
        await T.reply(five.id, "Gracias, quedo atenta.", cust, { tenantId, silent: true });
        await T.reply(five.id, "Seguimos con la revisión.", team, { silent: true });
        await T.reply(five.id, "¿Puedes enviarnos el identificador de la última factura y el correo de envío?", team, { silent: true });
        const waiting = await T.create({ tenantId, title: "Cambio de correo de facturación", description: "Quiero cambiar el correo de facturación.", category: "account", priority: "normal", requester: email }, cust);
        await T.reply(waiting.id, "¿Cuál es el nuevo correo?", team, { silent: true });
        await T.setStatus(waiting.id, "waiting_customer", team);
        const fresh = await T.create({ tenantId, title: "Duda sobre exportaciones", description: "No encuentro cómo exportar clientes.", category: "data", priority: "normal", requester: email }, cust);
        const done = await T.create({ tenantId, title: "Usuario sin acceso", description: "Un compañero no puede entrar.", category: "account", priority: "normal", requester: email }, cust);
        await T.replyAndResolve(done.id, "Restablecido el acceso.", team);
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ five: five.id, waiting: waiting.id, fresh: fresh.id, resolved: done.id }));
      })().catch((e) => res.writeHead(500).end(String(e?.message ?? e)));
    } else if (url.startsWith("/__qa/av")) {
      kit.av.down = url.includes("down=1");
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ avDown: kit.av.down }));
    } else if (url.startsWith("/__qa/fail")) {
      kit.provider.failWith = url.includes("on=1") ? new MailProviderError("rejected", false, 400) : null;
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ failing: !!kit.provider.failWith }));
    } else res.writeHead(404).end();
    return;
  }
  if (host === "localhost") return url.startsWith("/cp/v1") ? forward(s.cpPort, null, req, res) : serveFrom(CRM_DIST, req, res);
  const tenant = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : null;
  if (!tenant) return void res.writeHead(404).end();
  if (/^\/(api|_corp|_support|uploads|trpc)\b/.test(url)) return forward(s.appPort, `${tenant}.${PLATFORM}`, req, res);
  serveFrom(CORE_DIST, req, res);
});
await new Promise<void>((r) => server.listen(PORT, "127.0.0.1", r));
console.log(JSON.stringify({ ready: true, crm: `http://localhost:${PORT}/`, operators: { root: "Raiz-Segura-Prado-2026!", marta: "Soporte-Alba-Mar-5521", sara: "Monte-Gestion-Roble-7731" }, password: PW, companies: [a, b], panels: [a, b].map((x) => `http://${x.tenantId}.localhost:${PORT}/`) }));

const stop = async () => {
  server.close();
  await s.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
