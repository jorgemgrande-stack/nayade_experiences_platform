/**
 * Fuentes de datos de Studio, D0: contrato, concesiones y autorización cerrada por defecto.
 * Aislamiento: una empresa nunca lee la fuente de otra ni la central sin una concesión explícita y vigente.
 */
import { describe, expect, it } from "vitest";
import { decideAccess, projectItem, visibleFields, type DataSource, type SourceCollection } from "./dataSources/model";
import { DataAccessError, DataSourceRegistry, type AccessAudit } from "./dataSources/registry";
import { DataGrantError, DataGrantService } from "./dataSources/service";
import { MemoryDataGrantStore } from "./dataSources/store";

const COL: SourceCollection = {
  key: "products",
  label: "Productos",
  fields: [
    { key: "name", label: "Nombre", type: "text", public: true },
    { key: "price", label: "Precio", type: "money", public: true },
    { key: "internalNote", label: "Nota interna", type: "text", public: false },
  ],
};
const ROWS = [
  { key: "essential", name: "Essential", price: 2900, internalNote: "margen 80%" },
  { key: "business", name: "Business", price: 7900, internalNote: "solo directivos" },
  { key: "enterprise", name: "Enterprise", price: 19900, internalNote: "negociable" },
];
const central: DataSource = {
  key: "elephant-catalog", label: "Catálogo central", access: "granted", supportsDraft: false, collections: [COL],
  version: async () => "v1",
  list: async (_c, _col, q) => ROWS.filter((r) => !q.keys || q.keys.includes(r.key)).slice(0, q.limit),
  get: async (_c, _col, k) => ROWS.find((r) => r.key === k) ?? null,
};
const shop: DataSource = {
  key: "tenant-shop", label: "Tienda propia", access: "own", supportsDraft: true, collections: [COL],
  version: async () => "s1",
  list: async (ctx) => [{ key: `own-${ctx.tenantId}`, name: `Producto de ${ctx.tenantId}`, price: 100, internalNote: "x" }],
  get: async (ctx) => ({ key: `own-${ctx.tenantId}`, name: `Producto de ${ctx.tenantId}`, price: 100, internalNote: "x" }),
};

const setup = () => {
  let t = 1_000;
  const now = () => t;
  const store = new MemoryDataGrantStore();
  const svc = new DataGrantService(store, now);
  const audit: AccessAudit[] = [];
  const reg = new DataSourceRegistry(store, (a) => audit.push(a), now).register(central).register(shop);
  return { store, svc, reg, audit, advance: (ms: number) => (t += ms), now };
};
const ctx = (tenantId: string, draft = false) => ({ tenantId, draft });

describe("autorización cerrada por defecto", () => {
  it("sin concesión no se lee la fuente central, y queda auditado", async () => {
    const { reg, audit } = setup();
    await expect(reg.read(ctx("cliente-a"), "elephant-catalog", "products")).rejects.toBeInstanceOf(DataAccessError);
    expect(audit.at(-1)).toMatchObject({ tenantId: "cliente-a", allowed: false, reason: "no_grant", items: 0 });
  });

  it("la concesión es solo de su destinatario: otra empresa sigue sin acceso", async () => {
    const { reg, svc } = setup();
    await svc.grant({ actor: "op:1", granteeId: "big-elephant", sourceKey: "elephant-catalog", collection: "products", reason: "web corporativa" });
    expect((await reg.read(ctx("big-elephant"), "elephant-catalog", "products")).length).toBe(3);
    await expect(reg.read(ctx("cliente-a"), "elephant-catalog", "products")).rejects.toMatchObject({ reason: "no_grant" });
  });

  it("las fuentes propias no necesitan concesión y cada empresa ve solo lo suyo", async () => {
    const { reg } = setup();
    expect((await reg.read(ctx("a"), "tenant-shop", "products"))[0].name).toBe("Producto de a");
    expect((await reg.read(ctx("b"), "tenant-shop", "products"))[0].name).toBe("Producto de b");
  });

  it("describeFor solo ofrece las fuentes propias y las concedidas", async () => {
    const { reg, svc } = setup();
    expect((await reg.describeFor("a")).map((s) => s.key)).toEqual(["tenant-shop"]);
    await svc.grant({ actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "products", reason: "pruebas de catálogo" });
    expect((await reg.describeFor("a")).map((s) => s.key)).toEqual(["elephant-catalog", "tenant-shop"]);
  });

  it("fuente o colección desconocida se deniega", () => {
    expect(decideAccess(undefined, "x", "a", [], 1)).toEqual({ allowed: false, reason: "unknown_source" });
    expect(decideAccess(central, "otra", "a", [], 1)).toEqual({ allowed: false, reason: "unknown_collection" });
  });

  it("los borradores solo se piden a fuentes que los admiten", async () => {
    const { reg, svc } = setup();
    await svc.grant({ actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "*", reason: "pruebas de catálogo" });
    await expect(reg.read(ctx("a", true), "elephant-catalog", "products")).rejects.toMatchObject({ reason: "draft_not_supported" });
    expect((await reg.read(ctx("a", true), "tenant-shop", "products")).length).toBe(1);
  });
});

describe("campos visibles y límites de la concesión", () => {
  it("sin límites solo salen los campos públicos; la nota interna nunca", async () => {
    const { reg, svc } = setup();
    await svc.grant({ actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "products", reason: "pruebas de catálogo" });
    const items = await reg.read(ctx("a"), "elephant-catalog", "products");
    expect(Object.keys(items[0]).sort()).toEqual(["key", "name", "price"]);
    expect(JSON.stringify(items)).not.toContain("margen");
  });

  it("la concesión puede limitar campos y número de elementos", async () => {
    const { reg, svc } = setup();
    await svc.grant({ actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "products", limits: { fields: ["name"], maxItems: 2 }, reason: "solo nombres" });
    const items = await reg.read(ctx("a"), "elephant-catalog", "products", { limit: 50 });
    expect(items.length).toBe(2);
    expect(Object.keys(items[0]).sort()).toEqual(["key", "name"]);
  });

  it("una concesión que nombra un campo no público lo habilita solo para ese destinatario", () => {
    expect(visibleFields(COL, { fields: ["name", "internalNote"] })).toEqual(["name", "internalNote"]);
    expect(visibleFields(COL, {})).toEqual(["name", "price"]);
    expect(projectItem(ROWS[0], ["name"])).toEqual({ key: "essential", name: "Essential" });
  });
});

describe("vida de la concesión: vigencia, límite, ampliación y revocación con rastro", () => {
  it("vence sola y deja de leerse", async () => {
    const { reg, svc, advance, now } = setup();
    await svc.grant({ actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "products", endsAt: now() + 5_000, reason: "prueba temporal" });
    expect((await reg.read(ctx("a"), "elephant-catalog", "products")).length).toBe(3);
    advance(5_000);
    await expect(reg.read(ctx("a"), "elephant-catalog", "products")).rejects.toMatchObject({ reason: "no_grant" });
  });

  it("limitar, ampliar y revocar quedan registrados, y tras revocar se cierra el acceso", async () => {
    const { reg, svc, store } = setup();
    const g = await svc.grant({ actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "products", reason: "alta inicial" });
    await svc.limit(g.id, "op:2", { maxItems: 1 }, "recorte de elementos");
    expect((await reg.read(ctx("a"), "elephant-catalog", "products")).length).toBe(1);
    await svc.extend(g.id, "op:2", 9_999_999, "una semana más");
    await svc.revoke(g.id, "op:3", "fin del proyecto");
    await expect(reg.read(ctx("a"), "elephant-catalog", "products")).rejects.toMatchObject({ reason: "no_grant" });
    expect((await store.events(g.id)).map((e) => [e.action, e.actor])).toEqual([["granted", "op:1"], ["limited", "op:2"], ["extended", "op:2"], ["revoked", "op:3"]]);
    await expect(svc.revoke(g.id, "op:3", "otra vez")).rejects.toMatchObject({ code: "not_found" });
  });

  it("valida: motivo obligatorio, duplicados, propietario y datos mal formados", async () => {
    const { svc } = setup();
    const base = { actor: "op:1", granteeId: "a", sourceKey: "elephant-catalog", collection: "products" };
    await expect(svc.grant({ ...base, reason: "no" })).rejects.toBeInstanceOf(DataGrantError);
    await svc.grant({ ...base, reason: "primera concesión" });
    await expect(svc.grant({ ...base, reason: "repetida" })).rejects.toMatchObject({ code: "duplicate" });
    await expect(svc.grant({ ...base, granteeId: "propietario-1", ownerTenantId: "propietario-1", reason: "circular" })).rejects.toMatchObject({ code: "self_grant" });
    await expect(svc.grant({ ...base, granteeId: "A B", reason: "id no válido" })).rejects.toMatchObject({ code: "invalid" });
    await expect(svc.grant({ ...base, granteeId: "b", limits: { fields: ["a;drop"] }, reason: "campo malo" })).rejects.toMatchObject({ code: "invalid" });
    await expect(svc.grant({ ...base, granteeId: "c", limits: { maxItems: 0 }, reason: "máximo malo" })).rejects.toMatchObject({ code: "invalid" });
    await expect(svc.grant({ ...base, granteeId: "d", endsAt: 5, reason: "vence antes" })).rejects.toMatchObject({ code: "invalid" });
  });

  it("el modelo admite otros destinatarios y propietarios sin cambiar (preparado para canales B2B)", async () => {
    const { svc, store } = setup();
    const g = await svc.grant({ actor: "op:1", granteeId: "distribuidor-1", ownerTenantId: "fabricante-1", sourceKey: "elephant-catalog", collection: "products", reason: "catálogo del fabricante" });
    expect(g.ownerTenantId).toBe("fabricante-1");
    expect((await store.listForGrantee("tenant", "distribuidor-1")).length).toBe(1);
  });
});
