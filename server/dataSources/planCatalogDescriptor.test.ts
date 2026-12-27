/**
 * D2 (borrador) — contrato del descriptor «catalogo-planes», revocación y caché en AISLAMIENTO: catálogos ficticios en memoria,
 * concesiones en un almacén de prueba. No se crea ninguna concesión real ni se registra ninguna fuente.
 */
import { describe, it, expect } from "vitest";
import { PlanCatalogAuthority } from "./planCatalogAuthority";
import { PLAN_CATALOG_SOURCE_KEY, PlanCatalogSource } from "./planCatalogSource";
import { planCatalogDescriptor } from "./planCatalogDescriptor";
import { SOURCE_DESCRIPTORS, describeSource } from "./descriptors";
import { DataSourceRegistry } from "./registry";
import { DataGrantService } from "./service";
import { MemoryDataGrantStore } from "./store";
import { resolvePriceRef } from "./planPriceRef";

type Site = Awaited<ReturnType<ConstructorParameters<typeof PlanCatalogAuthority>[0]>>;
const price = (kind: string, amountCents: number) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false });
const plan = (key: string, prices: unknown[], status = "available") => ({ key, family: "core_plan", sortOrder: 1, name: key, prices, limits: ["5 usuarios"], includes: ["CRM"], catalog: { commercialStatus: status } });
const site = (version: string, products: unknown[]): Site => ({ version, generatedAt: 1, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] } });

class Db {
  doc: Site = site("v1", [plan("essential", [price("monthly", 2900)]), plan("business", [price("monthly", 7900)])]);
  fail = false;
  loader = async () => { if (this.fail) throw new Error("base caída"); return this.doc; };
  /** Versión compartida entre réplicas: es la sonda. */
  probe = async () => { if (this.fail) throw new Error("sonda caída"); return this.doc.version; };
}
const ref = { v: 1 as const, plan: "essential", tariff: "monthly" as const };
const ctx = { tenantId: "acme", draft: false };

describe("descriptor «catalogo-planes»: contrato preparado y sin registrar", () => {
  it("coincide con la fuente real: clave, acceso, colecciones y campos", () => {
    const src = new PlanCatalogSource(new PlanCatalogAuthority(new Db().loader));
    const d = planCatalogDescriptor();
    expect(d).toEqual({ ...describeSource(src), status: "provisional" });
    expect(d).toMatchObject({ key: "catalogo-planes", access: "granted", ownerTenantId: null, status: "provisional" });
    expect(src.supportsDraft).toBe(false);
    expect(d.collections.map((c) => c.key)).toEqual(["planes", "tarifas"]);
  });
  it("públicos = identidad, estado y tarifa; límites, inclusiones y versión del catálogo solo con concesión que los nombre; ningún campo interno", () => {
    const fields = planCatalogDescriptor().collections.flatMap((c) => c.fields.map((f) => ({ c: c.key, ...f })));
    expect(fields.filter((f) => !f.public).map((f) => `${f.c}.${f.key}`).sort()).toEqual(["planes.includes", "planes.limits", "tarifas.catalogVersion"]);
    expect(fields.filter((f) => (f as { internal?: boolean }).internal)).toEqual([]);
    expect(fields.map((f) => f.key.toLowerCase()).filter((k) => /cost|margin|supplier|provider|commission/.test(k))).toEqual([]);
  });
  it("sin registrar: la lista permitida sigue vacía y el descriptor provisional no admite concesiones", async () => {
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
    expect(PLAN_CATALOG_SOURCE_KEY).toBe("catalogo-planes");
    expect(planCatalogDescriptor("authorized").status).toBe("authorized");
  });
});

describe("revocación y caché, en aislamiento", () => {
  const setup = () => {
    const db = new Db();
    const store = new MemoryDataGrantStore();
    const svc = new DataGrantService(store);
    // dos réplicas con caché larga y la misma sonda de versión
    const replicas = [0, 1].map(() => new PlanCatalogAuthority(db.loader, { ttlMs: 600_000, probe: db.probe }));
    const regs = replicas.map((a) => new DataSourceRegistry(store).register(new PlanCatalogSource(a)));
    return { db, svc, replicas, regs };
  };
  it("revocar corta el acceso en las dos réplicas a la lectura siguiente aunque ambas tengan el catálogo en caché", async () => {
    const { svc, regs } = setup();
    const g = await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "tarifas", reason: "prueba aislada" });
    for (const r of regs) expect((await r.read(ctx, PLAN_CATALOG_SOURCE_KEY, "tarifas")).length).toBeGreaterThan(0);
    await svc.revoke(g.id, "central", "fin de la prueba");
    for (const r of regs) await expect(r.read(ctx, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
  });
  it("otra empresa no hereda la concesión ni la caché; una colección no concedida sigue denegada", async () => {
    const { svc, regs } = setup();
    await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "tarifas", reason: "prueba aislada" });
    await regs[0].read(ctx, PLAN_CATALOG_SOURCE_KEY, "tarifas");
    await expect(regs[0].read({ tenantId: "otra", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
    await expect(regs[0].read(ctx, PLAN_CATALOG_SOURCE_KEY, "planes")).rejects.toMatchObject({ reason: "no_grant" });
  });
  it("una retirada publicada se ve en las dos réplicas en la lectura siguiente (sonda), sin esperar al TTL", async () => {
    const { db, replicas } = setup();
    for (const a of replicas) expect((await resolvePriceRef(ref, () => a.read())).state).toBe("available");
    db.doc = site("v2", [plan("business", [price("monthly", 7900)])]);
    for (const a of replicas) expect((await resolvePriceRef(ref, () => a.read())).state).toBe("retired");
  });
  it("si la fuente cae, no se sirve el precio de la caché: unavailable (cierre seguro), y vuelve sola al recuperarse", async () => {
    const { db, replicas } = setup();
    expect((await resolvePriceRef(ref, () => replicas[0].read())).state).toBe("available");
    db.fail = true;
    expect(await resolvePriceRef(ref, () => replicas[0].read())).toMatchObject({ state: "unavailable", reason: "catalog_error", canContract: false });
    db.fail = false;
    expect((await resolvePriceRef(ref, () => replicas[0].read())).state).toBe("available");
  });
  it("invalidar la caché fuerza lectura fresca; sin sonda, el TTL acota la ventana", async () => {
    const db = new Db();
    let now = 0;
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 30_000, now: () => now });
    await a.read();
    db.doc = site("v2", [plan("business", [price("monthly", 7900)])]);
    expect((await resolvePriceRef(ref, () => a.read())).state).toBe("available");
    a.invalidate();
    expect((await resolvePriceRef(ref, () => a.read())).state).toBe("retired");
    db.doc = site("v3", [plan("essential", [price("monthly", 3100)])]);
    now = 31_000;
    expect(await resolvePriceRef(ref, () => a.read())).toMatchObject({ state: "available", amountCents: 3100 });
  });
});
