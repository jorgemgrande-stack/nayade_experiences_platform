/**
 * Mi Big Elephant: revocación efectiva de capacidades corporativas en una sesión ya abierta (cookie `es_corp_caps` de hasta 30 días).
 * Opt-in (REGISTRY_TEST_DATABASE_URL). Entorno aislado, usuarios ficticios, dominios `.example`, correo simulado.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { startElephantStack, data, type ElephantStack, type Res } from "../elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Mi Big Elephant: revocación efectiva de capacidades en sesión abierta (e2e)", () => {
  let s: ElephantStack;
  let corp = "";
  let other = "";
  const ok = (r: Res, st = 200) => {
    if (r.status !== st) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 400)}`);
    return r.json;
  };
  const op = (m: string, p: string, body?: unknown, token?: string) => s.cp(m, p, { token: token ?? s.operatorTokens.admin, body });
  const sessions = new Map<string, Awaited<ReturnType<ElephantStack["operatorSession"]>>>();
  const as = async (who: "root" | "sara" | "ana") => {
    if (!sessions.has(who)) sessions.set(who, await s.operatorSession(who));
    return sessions.get(who)!;
  };
  const call = async (who: "root" | "sara" | "ana", m: string, p: string, body?: unknown) => s.cp(m, `/internal-tenants/${corp}${p}`, { headers: (await as(who)).headers, ...(body !== undefined ? { body } : {}) });
  const jar = (red: Res) => ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
  const enter = async (who: "root" | "sara" | "ana", body: unknown = { path: "/admin/studio" }) => {
    const r = await call(who, "POST", "/enter", body);
    if (r.status !== 200) return { r, red: null as Res | null, full: "" };
    const u = new URL(r.json.enterUrl);
    const red = await s.app(corp, "GET", u.pathname + u.search);
    return { r, red, full: jar(red) };
  };
  const sql = async (t: string, q: string, p: unknown[] = []) => {
    const c = await s.tenantConn(t);
    try {
      return (await c.query(q, p))[0] as any[];
    } finally {
      await c.end();
    }
  };
  const roleOf = async (who: "ana" | "sara" | "root") => (await sql(corp, "SELECT role FROM users WHERE email = ?", [(await as(who)).email]))[0]?.role as string | undefined;
  const put = async (cap: string, allowed: boolean | null) => {
    const list = await call("sara", "GET", "/permissions");
    const target = (list.json.operators as any[]).find((o) => String(o.email).startsWith("ana"));
    return ok(await s.cp("PUT", `/internal-tenants/${corp}/permissions/${target.id}`, { headers: (await as("sara")).headers, body: { capability: cap, allowed } }));
  };
  const ALL_CAPS = ["content.edit", "content.publish", "catalog.edit", "catalog.publish", "catalog.admin", "comms.manage", "connectors.configure", "studio.admin"];
  const reset = async () => {
    for (const c of ALL_CAPS) await put(c, null);
    await sql(corp, "DELETE FROM users WHERE email LIKE 'ana-%'");
  };

  beforeAll(async () => {
    process.env.CORP_CAPS_TTL_MS = "0"; // sin caché: la revocación se ve al instante
    s = await startElephantStack(URL_!, { label: "revoca", perMinute: 100_000, humanOperators: true, usage: true, support: true, corporateSecret: `corp-${crypto.randomBytes(20).toString("hex")}` });
    const mk = async (name: string, id: string) => {
      const companyId = ok(await op("POST", "/crm/companies", { name }, s.adminToken), 201).company.id;
      const contactId = ok(await op("POST", `/crm/companies/${companyId}/contacts`, { name: "Admin", email: `admin-${id}-${s.run}@prueba.example` }, s.adminToken), 201).contact.id;
      const tenantId = `${id}-${s.run}`;
      ok(await op("POST", `/crm/companies/${companyId}/onboard`, { tenantId, adminContactId: contactId }, s.adminToken), 201);
      s.tenants.push(tenantId);
      return { companyId, tenantId };
    };
    const a = await mk("Empresa propia", "propia");
    const b = await mk("Cliente B", "clienteb");
    corp = a.tenantId;
    other = b.tenantId;
    ok(await s.cp("PUT", `/internal-tenants/${corp}`, { headers: (await as("root")).headers, body: { reason: "Uso propio de la compañía", companyId: a.companyId } }));
    ok(await op("POST", `/internal-tenants/${corp}/marketplace/internal-studio/activate`, {}));
    ok(await op("POST", `/internal-tenants/${corp}/marketplace/internal-commerce/activate`, {}));
  }, 300_000);
  afterAll(async () => {
    delete process.env.CORP_CAPS_TTL_MS;
    await s?.close();
  }, 120_000);

  const q = (proc: string, input: unknown, ck: string) => s.q(corp, proc, input, ck);
  const m = (proc: string, input: unknown, ck: string) => s.m(corp, proc, input, ck);
  const denied = (r: Res) => expect(r.status === 403 && /CAPABILITY_REQUIRED/.test(r.raw), r.raw.slice(0, 160)).toBe(true);
  const allowed = (r: Res) => expect(/CAPABILITY_REQUIRED/.test(r.raw) || r.status === 401 || r.status === 403, r.raw.slice(0, 160)).toBe(false);
  const jarOf = async (path: string) => {
    const e = await enter("ana", { path });
    expect(e.red?.status, JSON.stringify(e.r.json)).toBe(302);
    return e.full;
  };
  const draft = (ck: string) => m("cms.savePageDraft", { slug: "pagina-revoca", blocks: [] }, ck);
  const cats = (ck: string) => q("products.getCategories", undefined, ck);
  let n = 0;
  const newCat = (ck: string) => m("products.createCategory", { slug: `rev-${++n}`, name: `Revocación ${n}`, sortOrder: 0 }, ck);

  it("revocar UNA capacidad con la sesión ya abierta la retira al instante, sin afectar a las demás (catálogo y Studio independientes)", async () => {
    await reset();
    await put("catalog.publish", true);
    const ck = await jarOf("/admin/productos/experiencias");
    // Con todo vigente: escribe y lee (catálogo) y edita (Studio)
    expect((await newCat(ck)).status).toBe(200);
    expect((await cats(ck)).status).toBe(200);
    allowed(await draft(ck));
    // Se retira SOLO «publicar catálogo» en el CRM; la cookie del navegador sigue siendo la misma
    await put("catalog.publish", false);
    denied(await newCat(ck)); // escritura protegida: revocada ya
    expect((await cats(ck)).status).toBe(200); // lectura de «editar catálogo»: sigue
    allowed(await draft(ck)); // Studio, independiente: sigue
    // Se retira «editar catálogo»: ya no lee
    await put("catalog.edit", false);
    denied(await cats(ck));
    allowed(await draft(ck));
    // Y por último el contenido de Studio
    await put("content.edit", false);
    denied(await draft(ck));
  });

  it("aceptación del recorrido: «Abrir el panel» abre la sesión con la barra y «Volver al CRM» devuelve al CRM sin perder lo vigente", async () => {
    await reset();
    await put("catalog.publish", true);
    const headers = (await as("ana")).headers;
    const back = `${headers.origin}/crm/mi-espacio`;
    // «Abrir el panel»: el CRM pide el pase con su dirección de vuelta y el panel lo canjea
    const r = await s.cp("POST", `/internal-tenants/${corp}/enter`, { headers, body: { path: "/admin/productos/experiencias", returnTo: back } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const u = new URL(r.json.enterUrl);
    const red = await s.app(corp, "GET", u.pathname + u.search);
    expect(red.status).toBe(302);
    expect(String(red.headers.location)).toContain("/admin/productos/experiencias");
    const ck = jar(red);
    // La sesión abierta trabaja con lo vigente (la revocación convive con la entrada)
    expect((await newCat(ck)).status).toBe(200);
    // La barra conoce a dónde volver
    const ctx = await s.app(corp, "GET", "/_corp/context", { cookie: ck });
    expect(ctx.status).toBe(200);
    expect(ctx.json).toMatchObject({ corporate: true, returnUrl: back });
    // «Volver al CRM»: devuelve la dirección y olvida el contexto, pero la sesión del panel no se cierra
    const exit = await s.app(corp, "POST", "/_corp/exit", { cookie: ck, body: {} });
    expect(exit.status).toBe(200);
    expect(exit.json.returnUrl).toBe(back);
    expect((await cats(ck)).status).toBe(200);
    // Un pase no se reutiliza
    expect((await s.app(corp, "GET", u.pathname + u.search)).status).toBe(403);
  });
  it("reentrada: la sesión antigua no recupera lo revocado, la nueva solo lleva lo vigente, y devolver el permiso lo reabre", async () => {
    await reset();
    await put("catalog.publish", true);
    const old = await jarOf("/admin/productos/experiencias");
    expect((await newCat(old)).status).toBe(200);
    await put("catalog.publish", false);
    denied(await newCat(old));
    // Reentrar con lo vigente: el pase ya no incluye «publicar»
    const fresh = await jarOf("/admin/productos/experiencias");
    denied(await newCat(fresh));
    expect((await cats(fresh)).status).toBe(200);
    // Devolver el permiso: la sesión que ya lo llevaba vuelve a poder (su cookie lo incluía); la nueva, solo tras reentrar
    await put("catalog.publish", true);
    expect((await newCat(old)).status).toBe(200);
    denied(await newCat(fresh)); // cookie emitida sin ese permiso: no se amplía sin reentrar
    expect((await newCat(await jarOf("/admin/productos/experiencias"))).status).toBe(200);
  });

  it("aislamiento: revocar a una persona no toca a otra, la cookie de una empresa no sirve en otra y el panel sin cookie corporativa no cambia", async () => {
    await reset();
    await put("catalog.publish", true);
    const ana = await jarOf("/admin/productos/experiencias");
    const sara = (await enter("sara", { path: "/admin/productos/experiencias" })).full;
    expect((await newCat(sara)).status).toBe(200);
    await put("catalog.publish", false);
    denied(await newCat(ana));
    expect((await newCat(sara)).status).toBe(200); // otra persona: intacta
    // La cookie de la empresa corporativa en otra empresa: no tiene efecto allí (cookie ligada a su empresa)
    const elsewhere = await s.q(other, "products.getCategories", undefined, ana);
    expect(/CAPABILITY_REQUIRED/.test(elsewhere.raw)).toBe(false);
    // Un usuario del panel que no entró por Mi Big Elephant (sin cookie): sin restricción corporativa, como siempre
    const c = await s.tenantConn(corp);
    const email = `admin-propia-${s.run}@prueba.example`;
    const pw = `clave-${crypto.randomBytes(9).toString("hex")}`;
    await c.query("UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(pw, 10), email]);
    await c.end();
    const login = await s.app(corp, "POST", "/api/auth/login", { body: { email, password: pw } });
    expect(login.status).toBe(200);
    expect((await newCat(login.cookie!)).status).toBe(200);
  });

  it("plano de control sin respuesta fiable: dentro del margen de la cookie reciente se confía en ella; fuera, cerrado", async () => {
    await reset();
    const ck = await jarOf("/admin/productos/experiencias");
    expect((await cats(ck)).status).toBe(200);
    const { resetCurrentCapsCache } = await import("../_core/corporate/currentCaps");
    const real = process.env.CP_COMMERCE_TOKEN;
    try {
      resetCurrentCapsCache();
      process.env.CP_COMMERCE_TOKEN = "token-sin-ambito"; // el plano de control responde 401: sin respuesta fiable
      process.env.CORP_CAPS_GRACE_MS = "0";
      denied(await cats(ck)); // sin nada conocido y fuera del margen: sin capacidades (se reentra desde Mi Big Elephant)
      process.env.CORP_CAPS_GRACE_MS = "600000";
      resetCurrentCapsCache();
      expect((await cats(ck)).status).toBe(200); // cookie recién emitida: se confía en ella
    } finally {
      process.env.CP_COMMERCE_TOKEN = real;
      delete process.env.CORP_CAPS_GRACE_MS;
      resetCurrentCapsCache();
    }
  });

  it("disponibilidad: si el plano de control cae, se mantiene lo último conocido (lo revocado no se reabre)", async () => {
    await reset();
    await put("catalog.publish", true);
    const ck = await jarOf("/admin/productos/experiencias");
    const { resetCurrentCapsCache } = await import("../_core/corporate/currentCaps");
    resetCurrentCapsCache();
    expect((await newCat(ck)).status).toBe(200); // aprende las capacidades vigentes
    await put("catalog.publish", false);
    denied(await newCat(ck)); // aprende que se retiró
    const url = process.env.CP_COMMERCE_URL;
    process.env.CP_COMMERCE_URL = "http://127.0.0.1:9"; // inaccesible
    process.env.CORP_CAPS_TIMEOUT_MS = "300";
    try {
      denied(await newCat(ck)); // cae el plano de control: no reabre lo revocado
      expect((await cats(ck)).status).toBe(200); // y lo que seguía vigente sigue funcionando
    } finally {
      process.env.CP_COMMERCE_URL = url;
      delete process.env.CORP_CAPS_TIMEOUT_MS;
      resetCurrentCapsCache();
    }
  });
});
