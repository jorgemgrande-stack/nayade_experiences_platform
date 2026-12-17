/**
 * Permiso corporativo de administración de WhatsApp IA (`whatsapp.manage`) en la empresa interna, de extremo a extremo con la
 * MISMA guarda que telefonía (corporateManagementGate): entrada desde Mi Big Elephant, concesión explícita en el CRM, licencia
 * independiente, sin escalada, cookie ausente/ajena, plano de control caído y revocación con sesión abierta (#1415).
 * Meta SIMULADO: no hay red ni proveedor; las rutas de gestión se comprueban solo por la guarda (nada se envía a Meta).
 * Opt-in (REGISTRY_TEST_DATABASE_URL). Entorno aislado, personas y dominios ficticios.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { startElephantStack, type ElephantStack, type Res } from "../elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("permiso corporativo de administración de WhatsApp IA (e2e)", () => {
  let s: ElephantStack;
  let corp = "";
  let other = "";
  const keep: Record<string, string | undefined> = {};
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
  const jar = (red: Res) => ([] as string[]).concat((red.headers["set-cookie"] as string[] | string | undefined) ?? []).map((x) => x.split(";")[0]).join("; ");
  const enter = async (who: "root" | "sara" | "ana") => {
    const r = await s.cp("POST", `/internal-tenants/${corp}/enter`, { headers: (await as(who)).headers, body: { path: "/admin/studio" } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const u = new URL(r.json.enterUrl);
    const red = await s.app(corp, "GET", u.pathname + u.search);
    expect(red.status).toBe(302);
    return jar(red);
  };
  /** Concesión EXPLÍCITA por la interfaz autorizada del CRM (la misma que usa una persona): PUT /permissions/:persona */
  const grant = async (by: "root" | "sara", target: "sara" | "ana", capability: string, allowed: boolean | null) => {
    const list = await s.cp("GET", `/internal-tenants/${corp}/permissions`, { headers: (await as(by)).headers });
    ok(list);
    const t = (list.json.operators as any[]).find((o) => String(o.email).startsWith(target));
    return s.cp("PUT", `/internal-tenants/${corp}/permissions/${t.id}`, { headers: (await as(by)).headers, body: { capability, allowed } });
  };
  const sql = async (t: string, q: string, p: unknown[] = []) => {
    const c = await s.tenantConn(t);
    try {
      return (await c.query(q, p))[0] as any[];
    } finally {
      await c.end();
    }
  };
  const license = async (tenant: string, cap: string, status: string) => {
    const { MysqlCapabilityStore } = await import("../_core/capabilities/store");
    await new MysqlCapabilityStore(s.regPool).apply(tenant, [{ capabilityId: cap, siteId: "", status: status as never, validUntil: null, source: "operator" }], { actor: "operator:test", reason: "prueba", now: Date.now() + ++lic });
  };
  let lic = 0;
  const call = (tenant: string, proc: string, ck: string) => s.q(tenant, proc, undefined, ck);
  const denied = (r: Res) => expect(r.status === 403 && /WHATSAPP_CAPABILITY_REQUIRED/.test(r.raw), r.raw.slice(0, 200)).toBe(true);
  const passes = (r: Res) => expect(r.status, r.raw.slice(0, 200)).toBe(200);
  /** Pasó la guarda de este permiso pero otra comprobación (licencia o rol de panel) lo frena */
  const blockedElsewhere = (r: Res) => {
    expect(r.status, r.raw.slice(0, 200)).toBe(403);
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test(r.raw)).toBe(false);
  };
  const localLogin = async (tenant: string, id: string) => {
    const email = `admin-${id}-${s.run}@prueba.example`;
    const pw = `clave-${crypto.randomBytes(9).toString("hex")}`;
    const c = await s.tenantConn(tenant);
    await c.query("UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(pw, 10), email]);
    await c.end();
    const login = await s.app(tenant, "POST", "/api/auth/login", { body: { email, password: pw } });
    expect(login.status).toBe(200);
    return login.cookie!;
  };
  const reset = async () => {
    for (const w of ["sara", "ana"] as const) ok(await grant("root", w, "whatsapp.manage", null));
  };

  beforeAll(async () => {
    for (const k of ["CORP_CAPS_TTL_MS"]) keep[k] = process.env[k];
    process.env.CORP_CAPS_TTL_MS = "0"; // sin caché: la revocación se ve al instante
    s = await startElephantStack(URL_!, { label: "telperm", perMinute: 100_000, humanOperators: true, usage: true, support: true, corporateSecret: `corp-${crypto.randomBytes(20).toString("hex")}` });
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
  }, 300_000);
  afterAll(async () => {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await s?.close();
  }, 120_000);

  it("exención de permissions: sin licencia, con licencia suspendida y sin sesión solo devuelve la causa mínima; ninguna lectura ni mutación de negocio queda exenta", async () => {
    await reset();
    const MIN = ["canManage", "licenseReason", "licensed", "panelAdmin", "restricted", "session", "state"];
    const NEGOCIO_Q = ["whatsappCloud.status", "whatsappCloud.settings", "whatsappCloud.conversations", "whatsappCloud.aiLog", "whatsappCloud.templates", "whatsappCloud.knowledge", "whatsappCloud.setup", "whatsappCloud.metaRequirements"];
    const NEGOCIO_M: Array<[string, unknown]> = [["whatsappCloud.markRead", { id: 1 }], ["whatsappCloud.reply", {}], ["whatsappCloud.sendTemplate", {}], ["whatsappCloud.saveSettings", {}], ["whatsappCloud.addKnowledge", {}], ["whatsappCloud.verify", {}], ["whatsappCloud.subscribe", {}]];
    const licenceBlocked = (r: Res) => expect(r.status === 403 && /whatsapp-ai|Capacidad/.test(r.raw), r.raw.slice(0, 200)).toBe(true);
    const minimal = (r: Res) => {
      expect(r.status, r.raw.slice(0, 200)).toBe(200);
      const d = r.json.result.data.json;
      expect(Object.keys(d).sort()).toEqual(MIN);
      expect(typeof d.licensed).toBe("boolean");
      expect(d.licenseReason === null || typeof d.licenseReason === "string").toBe(true);
      // ni credenciales, ni configuración, ni datos de WhatsApp
      expect(/token|secret|phone|numero|aiMode|conversation|knowledge|waba|credential/i.test(JSON.stringify(d))).toBe(false);
      return d;
    };
    // Sin sesión: nada (401), ni siquiera la causa
    const anon = await s.q(corp, "whatsappCloud.permissions", undefined);
    expect(anon.status === 401 || anon.status === 403, anon.raw.slice(0, 200)).toBe(true);
    expect(anon.json?.result).toBeUndefined();
    // Sin licencia (nunca contratada): causa mínima; negocio bloqueado incluso para el superadministrador
    const root = await enter("root");
    expect(minimal(await call(corp, "whatsappCloud.permissions", root))).toMatchObject({ licensed: false, state: "no_license" });
    for (const q of NEGOCIO_Q) licenceBlocked(await call(corp, q, root));
    for (const [m, i] of NEGOCIO_M) licenceBlocked(await s.m(corp, m, i, root));
    // Licencia suspendida: igual
    await license(corp, "whatsapp-ai", "active");
    await license(corp, "whatsapp-ai", "suspended");
    expect(minimal(await call(corp, "whatsappCloud.permissions", root))).toMatchObject({ licensed: false, state: "no_license" });
    for (const q of NEGOCIO_Q) licenceBlocked(await call(corp, q, root));
    for (const [m, i] of NEGOCIO_M) licenceBlocked(await s.m(corp, m, i, root));
    // Empresa cliente sin licencia: mismo comportamiento (solo la causa mínima), negocio bloqueado
    const cli = await localLogin(other, "clienteb");
    const dc = minimal(await call(other, "whatsappCloud.permissions", cli));
    expect(dc).toMatchObject({ restricted: false, licensed: false });
    for (const q of NEGOCIO_Q) licenceBlocked(await call(other, q, cli));
    // La exención es exactamente un procedimiento
    const { PUBLIC_PROCEDURES } = await import("../_core/capabilities/routeGuard");
    expect(Array.from(PUBLIC_PROCEDURES).filter((p) => p.startsWith("whatsappCloud.")).sort()).toEqual(["whatsappCloud.permissions"]);
  });

  it("denegar por defecto: la administración NO recibe whatsapp.manage; el superadministrador sí; el catálogo de permisos la lista para concederla", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    const list = ok(await s.cp("GET", `/internal-tenants/${corp}/permissions`, { headers: (await as("root")).headers }));
    expect((list.capabilities as any[]).map((c) => c.key)).toContain("whatsapp.manage");
    expect(list.defaults.admin).not.toContain("whatsapp.manage");
    expect(list.defaults.superadmin).toContain("whatsapp.manage");
    // Administración (sara): licencia vigente, rol de panel de administración, pero sin el permiso → denegado
    denied(await call(corp, "whatsappCloud.setup", await enter("sara")));
    // Superadministrador (root): entra, el permiso va en su pase y la licencia está → 200
    passes(await call(corp, "whatsappCloud.setup", await enter("root")));
  });

  it("concesión explícita desde la interfaz autorizada: la administración puede gestionar tras volver a entrar; retirarla la cierra al instante con la sesión abierta", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    const before = await enter("sara");
    denied(await call(corp, "whatsappCloud.setup", before));
    ok(await grant("root", "sara", "whatsapp.manage", true));
    denied(await call(corp, "whatsappCloud.setup", before)); // la cookie vieja no lo lleva: no se amplía sin reentrar
    const after = await enter("sara");
    passes(await call(corp, "whatsappCloud.setup", after));
    // Revocación con la sesión ABIERTA (#1415): la misma cookie deja de valer en la siguiente petición
    ok(await grant("root", "sara", "whatsapp.manage", false));
    denied(await call(corp, "whatsappCloud.setup", after));
    // Reentrada: tampoco la lleva; devolverla y reentrar la reabre
    denied(await call(corp, "whatsappCloud.setup", await enter("sara")));
    ok(await grant("root", "sara", "whatsapp.manage", true));
    passes(await call(corp, "whatsappCloud.setup", await enter("sara")));
    await reset();
  });

  it("la licencia es independiente: permiso sin licencia, y licencia sin permiso, no gestionan; con las dos sí", async () => {
    await reset();
    ok(await grant("root", "sara", "whatsapp.manage", true));
    const ck = await enter("sara");
    await license(corp, "whatsapp-ai", "suspended");
    blockedElsewhere(await call(corp, "whatsappCloud.setup", ck)); // permiso sí, licencia no
    await license(corp, "whatsapp-ai", "active");
    passes(await call(corp, "whatsappCloud.setup", ck));
    await license(corp, "whatsapp-ai", "suspended");
    blockedElsewhere(await call(corp, "whatsappCloud.setup", ck));
    await reset();
    await license(corp, "whatsapp-ai", "active");
    denied(await call(corp, "whatsappCloud.setup", await enter("sara"))); // licencia sí, permiso no
  });

  it("sin escalada: el permiso no sustituye al rol de panel (ventas con whatsapp.manage no administra) y no hay camino por la entrada local", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    ok(await grant("root", "ana", "whatsapp.manage", true));
    const ana = await enter("ana"); // ventas: rol de panel de equipo, no de administración
    blockedElsewhere(await call(corp, "whatsappCloud.setup", ana));
    // Entrada local sin cookie corporativa (administrador local de la empresa interna): gestión denegada por defecto
    const local = await localLogin(corp, "propia");
    denied(await call(corp, "whatsappCloud.setup", local));
    // Con una cookie corporativa de OTRA empresa o manipulada, igual
    denied(await call(corp, "whatsappCloud.setup", `${local}; es_corp_caps=${"x".repeat(40)}`));
    // Las acciones de equipo (decisión D2) siguen por rol y licencia, sin este permiso
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test((await call(corp, "whatsappCloud.conversations", local)).raw)).toBe(false);
    await reset();
  });

  it("empresa cliente y cookie ajena: la empresa cliente no cambia (licencia + rol) y la cookie de la empresa interna no sirve en ella", async () => {
    await license(other, "whatsapp-ai", "active");
    const cli = await localLogin(other, "clienteb");
    passes(await call(other, "whatsappCloud.setup", cli)); // como siempre
    const ajena = await enter("root");
    const r = await call(other, "whatsappCloud.setup", ajena);
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test(r.raw)).toBe(false);
    await license(other, "whatsapp-ai", "suspended");
    blockedElsewhere(await call(other, "whatsappCloud.setup", cli)); // sigue mandando solo la licencia
  });

  it("plano de control caído: dentro del margen se mantiene lo vigente; sin margen se cierra; lo revocado no se reabre", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    ok(await grant("root", "sara", "whatsapp.manage", true));
    const ck = await enter("sara");
    const { resetCurrentCapsCache } = await import("../_core/corporate/currentCaps");
    resetCurrentCapsCache();
    passes(await call(corp, "whatsappCloud.setup", ck)); // aprende lo vigente
    const url = process.env.CP_COMMERCE_URL;
    process.env.CP_COMMERCE_URL = "http://127.0.0.1:9"; // inaccesible
    process.env.CORP_CAPS_TIMEOUT_MS = "300";
    try {
      passes(await call(corp, "whatsappCloud.setup", ck)); // cae el plano de control: sigue lo último conocido
      resetCurrentCapsCache();
      process.env.CORP_CAPS_GRACE_MS = "0";
      denied(await call(corp, "whatsappCloud.setup", ck)); // sin nada conocido y fuera del margen: cerrado
    } finally {
      process.env.CP_COMMERCE_URL = url;
      delete process.env.CORP_CAPS_TIMEOUT_MS;
      delete process.env.CORP_CAPS_GRACE_MS;
      resetCurrentCapsCache();
    }
    // Revocado y luego cae el plano de control: no se reabre
    resetCurrentCapsCache();
    passes(await call(corp, "whatsappCloud.setup", ck));
    ok(await grant("root", "sara", "whatsapp.manage", false));
    denied(await call(corp, "whatsappCloud.setup", ck));
    process.env.CP_COMMERCE_URL = "http://127.0.0.1:9";
    process.env.CORP_CAPS_TIMEOUT_MS = "300";
    try {
      denied(await call(corp, "whatsappCloud.setup", ck));
    } finally {
      process.env.CP_COMMERCE_URL = url;
      delete process.env.CORP_CAPS_TIMEOUT_MS;
      resetCurrentCapsCache();
    }
    await reset();
  });

  it("permissions distingue los cuatro estados: sesión no verificable, falta de permiso, falta de licencia y todo en orden", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    const st = async (ck: string) => { const r = await call(corp, "whatsappCloud.permissions", ck); if (!r.json?.result) throw new Error(r.raw.slice(0, 400)); return r.json.result.data.json; };
    // Entrada local sin cookie corporativa: la sesión no es verificable
    expect(await st(await localLogin(corp, "propia"))).toMatchObject({ restricted: true, session: "unverifiable", state: "session_unverifiable", canManage: false });
    // Sesión verificada, licencia vigente, sin permiso
    expect(await st(await enter("sara"))).toMatchObject({ session: "verified", state: "no_capability", licensed: true, canManage: false });
    // Con permiso pero sin licencia de WhatsApp IA
    ok(await grant("root", "sara", "whatsapp.manage", true));
    await license(corp, "whatsapp-ai", "suspended");
    const sinLic = await st(await enter("sara"));
    expect(sinLic).toMatchObject({ session: "verified", state: "no_license", licensed: false, canManage: true });
    expect(typeof sinLic.licenseReason).toBe("string");
    // Todo en orden
    await license(corp, "whatsapp-ai", "active");
    expect(await st(await enter("sara"))).toMatchObject({ state: "ok", licensed: true, canManage: true });
    // Ventas con el permiso: no sustituye al rol de panel
    ok(await grant("root", "ana", "whatsapp.manage", true));
    expect(await st(await enter("ana"))).toMatchObject({ canManage: true, panelAdmin: false, state: "no_panel_role" });
    await reset();
  });

  it("la interfaz recibe lo que puede hacer la persona (permissions)", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    const sin = await enter("sara");
    const p0 = await call(corp, "whatsappCloud.permissions", sin);
    expect(p0.json.result.data.json).toMatchObject({ restricted: true, canManage: false, state: "no_capability" });
    ok(await grant("root", "sara", "whatsapp.manage", true));
    const con = await enter("sara");
    expect((await call(corp, "whatsappCloud.permissions", con)).json.result.data.json).toMatchObject({ restricted: true, canManage: true, licensed: true, state: "ok" });
    // Empresa cliente: sin restricción
    const cli = await localLogin(other, "clienteb");
    expect((await call(other, "whatsappCloud.permissions", cli)).json.result.data.json).toMatchObject({ restricted: false, canManage: true, session: "not_applicable" });
    await reset();
    void sql;
  });

  it("clasificación en vivo: gestión (ia, conocimiento, conexión, credenciales del proveedor) cerrada sin permiso; operaciones de equipo y otros proveedores intactos", async () => {
    await reset();
    await license(corp, "whatsapp-ai", "active");
    const sin = await enter("sara");
    const gestion: Array<[string, unknown]> = [
      ["whatsappCloud.saveSettings", {}], ["whatsappCloud.addKnowledge", {}], ["whatsappCloud.archiveKnowledge", {}], ["whatsappCloud.subscribe", {}],
      ["whatsappCloud.verify", {}], ["whatsappCloud.metaStart", {}], ["whatsappCloud.metaComplete", {}],
      ["integrations.save", { provider: "whatsapp_cloud" }], ["integrations.clear", { provider: "whatsapp_cloud" }], ["integrations.test", { provider: "whatsapp_cloud" }],
    ];
    for (const [proc, input] of gestion) denied(await s.m(corp, proc, input, sin));
    for (const proc of ["whatsappCloud.knowledge", "whatsappCloud.metaRequirements", "whatsappCloud.setup"]) denied(await call(corp, proc, sin));
    // Equipo y consulta: no los frena este permiso
    for (const proc of ["whatsappCloud.status", "whatsappCloud.settings", "whatsappCloud.conversations", "whatsappCloud.aiLog", "whatsappCloud.templates"]) {
      expect(/WHATSAPP_CAPABILITY_REQUIRED/.test((await call(corp, proc, sin)).raw), proc).toBe(false);
    }
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test((await s.m(corp, "whatsappCloud.markRead", { id: 1 }, sin)).raw)).toBe(false);
    // Otro proveedor de integraciones: no es de este permiso
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test((await s.m(corp, "integrations.test", { provider: "stripe" }, sin)).raw)).toBe(false);
    // Con el permiso la guarda deja pasar la gestión (puede fallar después por datos, nunca por este permiso)
    ok(await grant("root", "sara", "whatsapp.manage", true));
    const con = await enter("sara");
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test((await s.m(corp, "integrations.test", { provider: "whatsapp_cloud" }, con)).raw)).toBe(false);
    passes(await call(corp, "whatsappCloud.knowledge", con));
    // Revocación con sesión abierta: el mismo pase deja de valer
    ok(await grant("root", "sara", "whatsapp.manage", false));
    denied(await s.m(corp, "whatsappCloud.saveSettings", {}, con));
    // Empresa cliente: sin cambios
    await license(other, "whatsapp-ai", "active");
    const cli = await localLogin(other, "clienteb");
    expect(/WHATSAPP_CAPABILITY_REQUIRED/.test((await call(other, "whatsappCloud.knowledge", cli)).raw)).toBe(false);
    await reset();
  });
});
