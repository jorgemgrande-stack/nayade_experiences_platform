/**
 * Ensayo de despliegue: un «proceso» del plano de control + Core de UNA versión del código sobre bases ya existentes.
 * Lo lanza el orquestador (fork con IPC) dentro del worktree de esa versión. Solo local: MySQL aislado, sin red externa.
 * Variables ENS_*: ver prep-testkit.cjs. No imprime secretos.
 */
import path from "node:path";
(globalThis as any).__dirname = path.resolve("server");
const { startElephantStack } = await import("../../server/elephantStack.ens.testkit");

const url = process.env.ENS_DB_URL!;
const S = await startElephantStack(url, {
  label: process.env.ENS_LABEL ?? "ens",
  perMinute: 100000,
  humanOperators: true,
  usage: true,
  ...(process.env.ENS_CORP_SECRET ? { corporateSecret: process.env.ENS_CORP_SECRET } : {}),
  humanOrigin: "http://crm.ens.test",
  corporateOrigin: (domain: string) => `http://${domain}`,
} as any);
const s: any = S;

const must = (r: { status: number; json: any; raw: string }, want: number | number[], what: string) => {
  const w = Array.isArray(want) ? want : [want];
  if (!w.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${r.raw.slice(0, 240)}`);
  return r.json;
};

async function newCompany(name: string, tenantId: string) {
  const companyId = must(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name } }), 201, "empresa").company.id;
  const contactId = must(await s.cp("POST", `/crm/companies/${companyId}/contacts`, { token: s.adminToken, body: { name: "Administración", email: `admin-${tenantId}@ens.example` } }), 201, "contacto").contact.id;
  must(await s.cp("POST", `/crm/companies/${companyId}/onboard`, { token: s.adminToken, body: { tenantId, adminContactId: contactId } }), 201, "alta");
  s.tenants.push(tenantId);
  return { companyId, tenantId };
}

const cookies: Record<string, string> = {};
const handlers: Record<string, (a: any) => Promise<unknown>> = {
  async initCommercial() {
    return newCompany("Empresa comercial de ejemplo", "comercial-ens");
  },
  async probe() {
    const t0 = Date.now();
    const q = await s.q("comercial-ens", "auth.me", undefined);
    return { status: q.status, ms: Date.now() - t0 };
  },
  async provisionInternal() {
    const { companyId, tenantId } = await newCompany("Big Elephant (empresa propia, ensayo)", "interna-ens");
    const root = await s.operatorSession("root");
    must(await s.cp("PUT", `/internal-tenants/${tenantId}`, { headers: root.headers, body: { reason: "Ensayo de despliegue", companyId } }), [200, 201], "designar");
    const act = must(await s.cp("POST", `/internal-tenants/${tenantId}/marketplace/internal-studio/activate`, { headers: root.headers, body: {} }), 200, "activar studio");
    return { tenantId, companyId, studio: act.grant?.state };
  },
  async enterInternal() {
    const tenantId = "interna-ens";
    const root = await s.operatorSession("root");
    const r = await s.cp("POST", `/internal-tenants/${tenantId}/enter`, { headers: root.headers, body: { path: "/admin/studio" } });
    if (r.status !== 200) return { enterStatus: r.status, detail: String(r.raw).slice(0, 200) };
    const u = new URL(r.json.enterUrl);
    const red = await s.app(tenantId, "GET", u.pathname + u.search);
    const me = red.cookie ? await s.app(tenantId, "GET", "/api/auth/me", { cookie: red.cookie }) : null;
    const reuse = await s.app(tenantId, "GET", u.pathname + u.search);
    return { enterStatus: r.status, redeemStatus: red.status, location: red.headers.location, meStatus: me?.status, meRole: me?.json?.role, reuseStatus: reuse.status };
  },
  /** Llamada al plano de control como token de servicio o como persona (root = superadmin). */
  async cp(a: { as?: "admin" | "root"; method?: string; path: string; body?: unknown }) {
    const method = a.method ?? "GET";
    const t0 = Date.now();
    const r = a.as === "root" ? await s.cp(method, a.path, { headers: (await s.operatorSession("root")).headers, body: a.body }) : await s.cp(method, a.path, { token: s.adminToken, body: a.body });
    return { status: r.status, ms: Date.now() - t0, json: r.json, error: r.status >= 400 ? String(r.raw).slice(0, 200) : undefined };
  },
  /** Sesión de la persona administradora de una empresa (la contraseña la fija el orquestador en la base de ESA empresa). */
  async tlogin(a: { tenant: string; email: string; password: string }) {
    const r = await s.app(a.tenant, "POST", "/api/auth/login", { body: { email: a.email, password: a.password } });
    cookies[a.tenant] = r.cookie ?? "";
    return { status: r.status, hasCookie: !!r.cookie };
  },
  async tq(a: { tenant: string; proc: string; input?: unknown; auth?: boolean }) {
    const r = await s.q(a.tenant, a.proc, a.input, a.auth ? cookies[a.tenant] : undefined);
    return { status: r.status, data: r.json?.result?.data?.json ?? null, code: r.json?.error?.json?.data?.code, blocked: s.blockedFetches.length };
  },
  /** Petición directa a un puerto (sin prefijo /cp/v1): /healthz, /readyz. */
  async raw(a: { port: "cp" | "app"; path: string; host?: string }) {
    const r = await s.request(a.port === "cp" ? s.cpPort : s.appPort, "GET", a.path, a.host ? { host: a.host } : {});
    return { status: r.status };
  },
  async lists() {
    const internal = await s.cp("GET", "/internal-tenants", { token: s.adminToken });
    return { internalStatus: internal.status };
  },
};

process.on("message", async (m: any) => {
  if (!m || !m.id) return;
  try {
    const out = await handlers[m.cmd](m.args ?? {});
    process.send?.({ id: m.id, ok: true, out });
  } catch (e: any) {
    process.send?.({ id: m.id, ok: false, error: String(e?.message ?? e).slice(0, 400) });
  }
});
process.send?.({ ready: true, cpPort: s.cpPort, appPort: s.appPort, pid: process.pid });
const stop = async () => {
  await Promise.race([s.close(), new Promise((r) => setTimeout(r, 4000))]).catch(() => undefined);
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.on("disconnect", stop);
