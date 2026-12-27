/**
 * Mi Big Elephant: ninguna ruta protegida (Studio, catálogo, subidas; con roles manuales) funciona fuera de la capacidad retirada; plazos (≤15 s con plano de control, 10 min si cae), sesión desactivada, cookie antigua y denegación de escrituras sensibles ante estado no verificable.
 * Opt-in (REGISTRY_TEST_DATABASE_URL). Entorno aislado, usuarios ficticios, dominios `.example`, correo simulado.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { SignJWT, decodeJwt } from "jose";
import bcrypt from "bcryptjs";
import { startElephantStack, data, type ElephantStack, type Res } from "../elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const SECRET = `corp-${crypto.randomBytes(20).toString("hex")}`;

describe.skipIf(!URL_)("Mi Big Elephant: matriz de rutas, plazos y estado no verificable (e2e)", () => {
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
    process.env.LOCAL_AUTH = "true"; // las rutas REST de subida leen la sesión local
    s = await startElephantStack(URL_!, { label: "revmatriz", perMinute: 100_000, humanOperators: true, usage: true, support: true, uploads: true, corporateSecret: SECRET });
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

  // El límite de peticiones por minuto de la empresa (429) no es una decisión de permisos: se espera y se repite
  const retry429 = async (f: () => Promise<Res>) => {
    for (let i = 0; i < 8; i++) {
      const r = await f();
      if (r.status !== 429) return r;
      await new Promise((res) => setTimeout(res, Math.max(1000, Number(r.headers["retry-after"] ?? 1) * 1000)));
    }
    return f();
  };
  const q = (proc: string, input: unknown, ck: string) => retry429(() => s.q(corp, proc, input, ck));
  const m = (proc: string, input: unknown, ck: string) => retry429(() => s.m(corp, proc, input, ck));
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
  const unverifiable = (r: Res) => expect(r.status === 403 && /CORPORATE_CAPS_UNVERIFIABLE/.test(r.raw), r.raw.slice(0, 200)).toBe(true);
  const cacheReset = async () => (await import("../_core/corporate/currentCaps")).resetCurrentCapsCache();
  const cpDown = (on: boolean) => {
    if (on) {
      process.env.CP_COMMERCE_URL = "http://127.0.0.1:9";
      process.env.CORP_CAPS_TIMEOUT_MS = "300";
    } else {
      process.env.CP_COMMERCE_URL = cpUrl;
      delete process.env.CORP_CAPS_TIMEOUT_MS;
    }
  };
  let cpUrl = "";
  beforeAll(() => {
    cpUrl = process.env.CP_COMMERCE_URL ?? "";
  });
  const restoreCp = async () => {
    cpDown(false);
    await cacheReset();
  };
  /** Sustituye la cookie de capacidades por otra firmada hace `ageMs` (misma empresa y correo, mismas capacidades). */
  const aged = async (ck: string, ageMs: number) => {
    const part = ck.split("; ").find((x) => x.startsWith("es_corp_caps="))!;
    const p = decodeJwt(decodeURIComponent(part.slice("es_corp_caps=".length)));
    const iat = Math.floor((Date.now() - ageMs) / 1000);
    const jwt = await new SignJWT({ typ: p.typ, tid: p.tid, email: p.email, caps: p.caps })
      .setProtectedHeader({ alg: "HS256" })
      .setAudience("corporate-access")
      .setIssuedAt(iat)
      .setExpirationTime("30d")
      .sign(new TextEncoder().encode(SECRET));
    return ck.split("; ").map((x) => (x.startsWith("es_corp_caps=") ? `es_corp_caps=${encodeURIComponent(jwt)}` : x)).join("; ");
  };
  const asManualAdmin = async () => {
    await sql(corp, "UPDATE users SET role = 'admin', loginMethod = 'local' WHERE email LIKE 'ana-%'");
  };

  const STUDIO_CATALOG_CAPS = ["content.edit", "content.publish", "studio.admin", "catalog.edit", "catalog.publish", "catalog.admin"] as const;

  for (const modo of ["empleado de Mi Big Elephant", "rol manual de administrador"] as const) {
    it(`MATRIZ (${modo}): retirada UNA capacidad con la sesión abierta, TODA ruta protegida de Studio y catálogo responde exactamente según las que quedan`, async () => {
      const { appRouter } = await import("../routers");
      const { studioLevelFor, studioLevelAllowed } = await import("./studioPermissions");
      const { catalogLevelFor, catalogLevelAllowed } = await import("./catalogPermissions");
      const procs = (appRouter as unknown as { _def: { procedures: Record<string, { _def: { type: string } }> } })._def.procedures;
      const paths = Object.keys(procs).filter((p) => studioLevelFor(p) !== null || catalogLevelFor(p) !== null);
      expect(paths.length).toBeGreaterThan(150);
      process.env.CORP_CAPS_TTL_MS = "600000";
      try {
        for (const revoked of STUDIO_CATALOG_CAPS) {
          await reset();
          for (const c of ALL_CAPS) await put(c, true);
          const ck = await jarOf("/admin/studio");
          if (modo !== "empleado de Mi Big Elephant") await asManualAdmin();
          await put(revoked, false);
          await cacheReset();
          const left = new Set(ALL_CAPS.filter((c) => c !== revoked)) as ReadonlySet<any>;
          const bad: string[] = [];
          for (let i = 0; i < paths.length; i += 6) {
            await Promise.all(
              paths.slice(i, i + 6).map(async (p) => {
                const sl = studioLevelFor(p);
                const cl = catalogLevelFor(p);
                const shouldDeny = (sl !== null && !studioLevelAllowed(left, sl)) || (cl !== null && !catalogLevelAllowed(left, cl));
                const r = procs[p]._def.type === "mutation" ? await m(p, undefined, ck) : await q(p, undefined, ck);
                if (/no contratada/.test(r.raw)) return; // módulo no contratado en este entorno: otra capa, no la de capacidades
                const did = r.status === 403 && /CAPABILITY_REQUIRED/.test(r.raw);
                if (did !== shouldDeny) bad.push(`${revoked} ${p} ${procs[p]._def.type}: esperado ${shouldDeny ? "denegada" : "permitida"}, HTTP ${r.status} ${r.raw.slice(0, 80)}`);
              }),
            );
          }
          expect(bad, bad.join("\n")).toEqual([]);
        }
      } finally {
        delete process.env.CORP_CAPS_TTL_MS;
        process.env.CORP_CAPS_TTL_MS = "0";
      }
    }, 900_000);
  }

  it("Studio de verdad con la sesión abierta: borrador, publicación y ajustes se retiran uno a uno sin cerrar sesión", async () => {
    await reset();
    for (const c of ["content.edit", "content.publish", "studio.admin"]) await put(c, true);
    const ck = await jarOf("/admin/studio");
    allowed(await m("cms.savePageDraft", { slug: "pagina-matriz", blocks: [] }, ck));
    allowed(await m("cms.publishPage", { slug: "pagina-matriz" }, ck));
    allowed(await q("cms.getSiteSettings", undefined, ck));
    await put("studio.admin", false);
    denied(await q("cms.getSiteSettings", undefined, ck)); // lectura de ajustes críticos
    denied(await m("cms.deleteSitePage", { id: 1 }, ck));
    allowed(await m("cms.publishPage", { slug: "pagina-matriz" }, ck));
    await put("content.publish", false);
    denied(await m("cms.publishPage", { slug: "pagina-matriz" }, ck));
    denied(await m("cms.setHomePage", { id: 1 }, ck));
    allowed(await m("cms.savePageDraft", { slug: "pagina-matriz", blocks: [] }, ck));
    await put("content.edit", false);
    denied(await m("cms.savePageDraft", { slug: "pagina-matriz", blocks: [] }, ck));
    denied(await q("cms.getPages", undefined, ck));
  }, 240_000);

  it("subidas REST (/api/upload-media): con el rol manual de administrador, sin ninguna capacidad de edición vigente, se deniega; con una, pasa la guarda", async () => {
    await reset();
    await put("content.edit", true);
    const ck = await jarOf("/admin/studio");
    await asManualAdmin();
    const sinArchivo = () => retry429(() => s.app(corp, "POST", "/api/upload-media", { cookie: ck }));
    expect((await sinArchivo()).status).toBe(400); // pasa la guarda; falta el archivo
    for (const c of STUDIO_CATALOG_CAPS) await put(c, false); // ya sin ninguna capacidad de edición (Studio ni catálogo)
    const r = await sinArchivo();
    expect(r.status, r.raw.slice(0, 200)).toBe(403);
    // Sin la cookie corporativa (administrador del panel de siempre): sin cambios
    const c = await s.tenantConn(corp);
    const email = `admin-propia-${s.run}@prueba.example`;
    const pw = `clave-${crypto.randomBytes(9).toString("hex")}`;
    await c.query("UPDATE users SET passwordHash = ?, inviteAccepted = 1, isActive = 1 WHERE email = ?", [await bcrypt.hash(pw, 10), email]);
    await c.end();
    const login = await s.app(corp, "POST", "/api/auth/login", { body: { email, password: pw } });
    expect((await retry429(() => s.app(corp, "POST", "/api/upload-media", { cookie: login.cookie! }))).status).toBe(400);
  }, 240_000);

  it("PLAZOS: con el plano de control operativo la revocación se ve dentro del TTL de la caché (≤15 s por defecto); aquí 1,5 s para probarlo", async () => {
    await reset();
    await put("catalog.publish", true);
    const ck = await jarOf("/admin/productos/experiencias");
    process.env.CORP_CAPS_TTL_MS = "1500";
    try {
      await cacheReset();
      expect((await newCat(ck)).status).toBe(200); // aprende
      await put("catalog.publish", false);
      expect((await newCat(ck)).status).toBe(200); // aún dentro del TTL: es el plazo máximo documentado
      await new Promise((r) => setTimeout(r, 1700));
      denied(await newCat(ck)); // pasado el TTL: revocada
    } finally {
      process.env.CORP_CAPS_TTL_MS = "0";
      await cacheReset();
    }
  }, 240_000);

  it("sesión DESACTIVADA: la persona deja de estar activa en el plano de control y su sesión abierta no conserva nada", async () => {
    await reset();
    await put("catalog.publish", true);
    const ck = await jarOf("/admin/productos/experiencias");
    expect((await newCat(ck)).status).toBe(200);
    const list = await call("sara", "GET", "/permissions");
    const id = (list.json.operators as any[]).find((o) => String(o.email).startsWith("ana")).id;
    const patch = async (status: string) => ok(await s.cp("PATCH", `/operators/${id}`, { headers: (await as("root")).headers, body: { status } }));
    await patch("disabled");
    try {
      denied(await newCat(ck));
      denied(await cats(ck));
      denied(await draft(ck));
      expect((await call("ana", "POST", "/enter", { path: "/admin/studio" })).status).not.toBe(200); // y no puede reentrar
    } finally {
      await patch("active");
      sessions.delete("ana"); // su sesión de operador se cerró al desactivarla
    }
    expect((await cats(await jarOf("/admin/productos/experiencias"))).status).toBe(200);
  }, 240_000);

  it("COOKIE ANTIGUA (más de 10 min): con el plano de control operativo se recorta a lo vigente; si cae, queda cerrada del todo", async () => {
    await reset();
    await put("catalog.publish", true);
    const ck = await aged(await jarOf("/admin/productos/experiencias"), 20 * 60_000);
    expect((await newCat(ck)).status).toBe(200);
    await put("catalog.publish", false);
    denied(await newCat(ck));
    expect((await cats(ck)).status).toBe(200);
    try {
      cpDown(true);
      await cacheReset();
      denied(await cats(ck)); // sin saber nada y con la cookie antigua: nada
      denied(await newCat(ck));
      denied(await draft(ck));
    } finally {
      await restoreCp();
    }
  }, 240_000);

  it("CAÍDA ANTES de saber la revocación: leer y editar siguen (margen de 10 min), pero publicar y administrar se DENIEGAN por estado no verificable", async () => {
    await reset();
    await put("catalog.publish", true);
    await put("content.publish", true);
    await put("studio.admin", true);
    const ck = await jarOf("/admin/productos/experiencias");
    try {
      cpDown(true);
      await cacheReset();
      expect((await cats(ck)).status).toBe(200); // lectura: disponibilidad
      allowed(await draft(ck)); // edición: disponibilidad
      unverifiable(await newCat(ck)); // escritura de catálogo sensible
      unverifiable(await m("cms.publishPage", { slug: "pagina-revoca" }, ck)); // publicación de Studio
      unverifiable(await m("cms.deleteSitePage", { id: 1 }, ck)); // administración
      cpDown(false);
      await cacheReset();
      expect((await newCat(ck)).status).toBe(200); // vuelve el plano de control: recupera lo que tenía
    } finally {
      await restoreCp();
    }
  }, 240_000);

  it("CAÍDA DESPUÉS de revocar: lo revocado sigue denegado con el plano de control caído, y lo no revocado sigue leyéndose", async () => {
    await reset();
    await put("catalog.publish", true);
    const ck = await jarOf("/admin/productos/experiencias");
    await cacheReset();
    expect((await newCat(ck)).status).toBe(200);
    await put("catalog.publish", false);
    denied(await newCat(ck));
    try {
      cpDown(true);
      denied(await newCat(ck));
      expect((await cats(ck)).status).toBe(200);
      cpDown(false);
      await cacheReset();
      denied(await newCat(ck)); // y al volver, sigue sin poder
    } finally {
      await restoreCp();
    }
  }, 240_000);
});
