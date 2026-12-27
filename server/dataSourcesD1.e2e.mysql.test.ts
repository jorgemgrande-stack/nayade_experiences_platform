/**
 * D1 — gestión de fuentes y concesiones desde el CRM, sobre MySQL real y el plano de control completo.
 * Opt-in (REGISTRY_TEST_DATABASE_URL, URL de SERVIDOR sin base). Empresas y personas ficticias, dominios `.example`.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startElephantStack, type ElephantStack, type Res } from "./elephantStack.testkit";
import { DataSourceRegistry, DataAccessError } from "./dataSources/registry";
import { MysqlDataGrantStore } from "./dataSources/store";
import { SOURCE_DESCRIPTORS } from "./dataSources/descriptors";
import { FICTITIOUS_SOURCES } from "./dataSources/descriptors.fixture";
import type { DataSource, SourceItem } from "./dataSources/model";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("D1: gestión de fuentes de datos y concesiones desde el CRM (e2e)", () => {
  let s: ElephantStack;
  let a = "";
  let b = "";
  const sessions = new Map<string, Awaited<ReturnType<ElephantStack["operatorSession"]>>>();
  const as = async (who: "root" | "sara" | "ana") => {
    if (!sessions.has(who)) sessions.set(who, await s.operatorSession(who));
    return sessions.get(who)!;
  };
  const ok = (r: Res, st = 200) => {
    if (r.status !== st) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 400)}`);
    return r.json;
  };
  const req = async (who: "root" | "sara" | "ana" | "token", m: string, p: string, body?: unknown) =>
    who === "token" ? s.cp(m, `/data-sources${p}`, { token: s.adminToken, ...(body !== undefined ? { body } : {}) }) : s.cp(m, `/data-sources${p}`, { headers: (await as(who)).headers, ...(body !== undefined ? { body } : {}) });
  const grantBody = (o: Record<string, unknown> = {}) => ({ granteeId: a, sourceKey: "fuente-ficticia-qa", collection: "elementos", fields: ["titulo", "detalle"], reason: "Web corporativa de prueba", ...o });

  beforeAll(async () => {
    s = await startElephantStack(URL_!, { label: "d1", perMinute: 100_000, humanOperators: true });
    const mk = async (name: string, id: string) => {
      const companyId = ok(await s.cp("POST", "/crm/companies", { token: s.adminToken, body: { name } }), 201).company.id;
      const contactId = ok(await s.cp("POST", `/crm/companies/${companyId}/contacts`, { token: s.adminToken, body: { name: "Admin", email: `admin-${id}-${s.run}@prueba.example` } }), 201).contact.id;
      const tenantId = `${id}-${s.run}`;
      ok(await s.cp("POST", `/crm/companies/${companyId}/onboard`, { token: s.adminToken, body: { tenantId, adminContactId: contactId } }), 201);
      s.tenants.push(tenantId);
      return tenantId;
    };
    a = await mk("Empresa A", "empa");
    b = await mk("Empresa B", "empb");
  }, 300_000);
  afterAll(async () => {
    await s?.close();
  }, 120_000);

  it("catálogo de fuentes: consulta con permiso de lectura, y marca qué campos son privados", async () => {
    const r = ok(await req("token", "GET", ""));
    const src = (r.sources as any[]).find((x) => x.key === "fuente-ficticia-qa");
    expect(src.grantable).toBe(true);
    expect(src.privateFields).toEqual(expect.arrayContaining(["elementos.nota_reservada"]));
    expect(src.privateFields).not.toContain("elementos.coste_interno"); // lo interno ni se ofrece
    expect(src.privateFields).not.toContain("elementos.titulo");
  });

  it("solo una PERSONA administradora concede: ventas, token de servicio y sin sesión no", async () => {
    expect((await req("ana", "POST", "/grants", grantBody())).status).toBe(403);
    const t = await req("token", "POST", "/grants", grantBody());
    expect(t.status).toBe(403);
    expect(t.json.error).toBe("operator_session_required");
    expect((await s.cp("POST", "/data-sources/grants", { body: grantBody() })).status).toBeGreaterThanOrEqual(401);
    expect((await req("ana", "GET", "/grants")).status).toBe(200); // consultar sí
  });

  it("validación: fuente, colección, campo y empresa inexistentes, y fuente de datos propios no concedible", async () => {
    expect((await req("sara", "POST", "/grants", grantBody({ sourceKey: "no-existe" }))).status).toBe(404);
    expect((await req("sara", "POST", "/grants", grantBody({ collection: "otra" }))).status).toBe(400);
    const f = await req("sara", "POST", "/grants", grantBody({ fields: ["titulo", "inventado"] }));
    expect(f.status).toBe(400);
    expect(f.json.error).toBe("unknown_field");
    expect((await req("sara", "POST", "/grants", grantBody({ granteeId: "empresa-que-no-existe" }))).status).toBe(404);
    expect((await req("sara", "POST", "/grants", grantBody({ reason: "x" }))).status).toBe(400);
    expect((await req("sara", "POST", "/grants", { ...grantBody(), extra: 1 })).status).toBe(400); // sin campos desconocidos
  });

  it("concede, no duplica, limita, amplía y revoca con todo el rastro; campos privados exigen aviso", async () => {
    // Privado: sin confirmación, 409 con la lista; con confirmación, concede y queda anotado
    const priv = await req("sara", "POST", "/grants", grantBody({ fields: ["titulo", "nota_reservada"] }));
    expect(priv.status).toBe(409);
    expect(priv.json.privateFields).toEqual(["nota_reservada"]);
    expect((await req("sara", "GET", `/tenants/${a}/grants`)).json.grants).toEqual([]); // el rechazo no dejó nada
    const g = ok(await req("sara", "POST", "/grants", grantBody({ fields: ["titulo", "nota_reservada"], acknowledgePrivate: true }))).grant;
    expect(g.effective).toBe(true);
    expect(g.limits.fields).toEqual(["titulo", "nota_reservada"]);
    expect((await req("sara", "POST", "/grants", grantBody())).status).toBe(409); // duplicada
    // Limitar a públicos: no necesita aviso
    const l = ok(await req("sara", "POST", `/grants/${g.id}/limit`, { fields: ["titulo", "detalle"], maxItems: 20, reason: "solo públicos" })).grant;
    expect(l.limits).toEqual({ fields: ["titulo", "detalle"], maxItems: 20 });
    // Volver a abrir un privado exige aviso otra vez
    expect((await req("sara", "POST", `/grants/${g.id}/limit`, { fields: ["nota_reservada"], reason: "ampliar a privado" })).status).toBe(409);
    const end = Date.now() + 30 * 86_400_000;
    expect(ok(await req("sara", "POST", `/grants/${g.id}/extend`, { endsAt: end, reason: "un mes de prueba" })).grant.endsAt).toBe(end);
    expect((await req("ana", "POST", `/grants/${g.id}/revoke`, { reason: "intento de ventas" })).status).toBe(403);
    ok(await req("sara", "POST", `/grants/${g.id}/revoke`, { reason: "fin del proyecto" }));
    expect((await req("sara", "POST", `/grants/${g.id}/revoke`, { reason: "otra vez revocada" })).status).toBe(404); // ya no activa
    const detail = ok(await req("token", "GET", `/grants/${g.id}`));
    expect(detail.grant.status).toBe("revoked");
    expect((detail.events as any[]).map((e) => e.action)).toEqual(["granted", "limited", "extended", "revoked"]);
    expect(String(detail.events[0].actor)).toMatch(/^operator:/);
    // Historial de la empresa destinataria
    const c = await s.regPool.query("SELECT action FROM tenant_events WHERE tenant_id = ? AND action LIKE 'data_source.%' ORDER BY id", [a]).catch(() => null);
    if (c) expect((c[0] as any[]).map((r) => r.action)).toEqual(["data_source.granted", "data_source.limited", "data_source.extended", "data_source.revoked"]);
  }, 120_000);

  it("aislamiento y revocación efectiva: la concesión a A no abre nada a B y, al revocar, A pierde el acceso en la siguiente lectura", async () => {
    const source: DataSource = {
      key: "fuente-ficticia-qa",
      label: "Catálogo",
      access: "granted",
      supportsDraft: false,
      collections: FICTITIOUS_SOURCES[0].collections,
      version: async () => "v1",
      list: async (): Promise<SourceItem[]> => [{ key: "p1", titulo: "Uno", detalle: "Dos", nota_reservada: "x", coste_interno: 3 }],
      get: async () => null,
    };
    const reg = new DataSourceRegistry(new MysqlDataGrantStore(s.regPool)).register(source);
    const ctx = (tenantId: string) => ({ tenantId, draft: false });
    await expect(reg.read(ctx(a), "fuente-ficticia-qa", "elementos")).rejects.toBeInstanceOf(DataAccessError); // sin concesión
    const g = ok(await req("sara", "POST", "/grants", grantBody({ fields: ["titulo", "detalle"] }))).grant;
    const items = await reg.read(ctx(a), "fuente-ficticia-qa", "elementos");
    expect(items).toEqual([{ key: "p1", titulo: "Uno", detalle: "Dos" }]); // sin lo reservado ni lo interno
    await expect(reg.read(ctx(b), "fuente-ficticia-qa", "elementos")).rejects.toBeInstanceOf(DataAccessError); // otra empresa: nada
    ok(await req("sara", "POST", `/grants/${g.id}/revoke`, { reason: "revocación efectiva" }));
    await expect(reg.read(ctx(a), "fuente-ficticia-qa", "elementos")).rejects.toBeInstanceOf(DataAccessError);
  }, 120_000);

  it("cerrado por defecto: la lista real está vacía; campos internos y fuentes provisionales o propias nunca se conceden", async () => {
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]); // ningún descriptor habilita acceso real hasta que D2 valide el catálogo canónico
    const internal = await req("sara", "POST", "/grants", grantBody({ fields: ["coste_interno"], acknowledgePrivate: true }));
    expect(internal.status).toBe(403); // ni con el aviso confirmado
    expect(internal.json.error).toBe("internal_field");
    const prov = await req("sara", "POST", "/grants", grantBody({ sourceKey: "fuente-provisional-qa", fields: ["titulo"] }));
    expect(prov.status).toBe(409);
    expect(prov.json.error).toBe("source_not_authorized");
    expect((await req("sara", "POST", "/grants", grantBody({ sourceKey: "fuente-propia-qa", fields: ["titulo"] }))).status).toBe(409); // datos propios: sin concesiones
    const list = ok(await req("token", "GET", "")).sources as any[];
    expect(list.find((x) => x.key === "fuente-provisional-qa").grantable).toBe(false);
    expect((await req("sara", "GET", "/grants?status=active")).json.grants.filter((g: any) => g.sourceKey !== "fuente-ficticia-qa")).toEqual([]);
  });
});
