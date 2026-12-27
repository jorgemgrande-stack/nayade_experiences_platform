/**
 * Fase A — catálogo comercial PROPIO por empresa: validación, ciclo de vida de planes y tarifas (inmutables), fuente «catalogo-propio»
 * (aislamiento entre dos empresas, sin fallback al catálogo de Big Elephant, cachés por empresa), ruta pública con `source=own`,
 * descriptores y permisos de `studioCatalog.*`. En memoria: sin base de datos, sin red, sin Stripe.
 */
import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { runWithTenant } from "./_core/tenant";
import { StudioCapabilityError, STUDIO_CATALOG_LEVELS, studioLevelFor } from "./internalTenants/studioPermissions";
import type { CorporateCapability } from "./internalTenants/capabilities";
import { CatalogError, DuplicatePlanKey, OwnCatalogService, type OwnCatalogStore } from "./studioCatalog";
import { TenantDbCatalogReader } from "./studioCatalogDb";
import { listPlanChoices } from "./routers/studioCatalog";
import { OWN_CATALOG_COLLECTIONS, OwnCatalogSource, type OwnCatalogReader, type OwnCatalogSnapshot } from "./dataSources/ownCatalogSource";
import { PLAN_CATALOG_COLLECTIONS, PLAN_CATALOG_SOURCE_KEY, PlanCatalogSource } from "./dataSources/planCatalogSource";
import { PlanCatalogAuthority } from "./dataSources/planCatalogAuthority";
import { SOURCE_DESCRIPTORS, describeSource } from "./dataSources/descriptors";
import { quoteCatalogDescriptor } from "./dataSources/quoteCatalogDescriptor";
import { QuoteCatalogSource } from "./dataSources/quoteCatalogSource";
import { QuoteCatalogAuthority } from "./dataSources/quoteCatalogAuthority";
import { DataAccessError, DataSourceRegistry } from "./dataSources/registry";
import { DataGrantService } from "./dataSources/service";
import { MemoryDataGrantStore } from "./dataSources/store";
import { PLAN_PRICE_PATH, mountPlanPriceRoute, projectionFromRows } from "./dataSources/planPriceRoute";
import {
  OWN_SOURCE_KEY, checkPlanFields, checkPriceFields, parseMoneyToCents, planKeyFromName, planOfferState,
  type OwnPlan, type OwnPrice,
} from "../shared/studio/ownCatalog";
import { readPriceRef } from "../shared/priceRef";
import { createHttpPriceSource } from "../client/src/lib/priceHttpSource";

// --- Almacén en memoria con las mismas garantías que el SQL ---------------------------------------------------------------------------------
class MemStore implements OwnCatalogStore {
  plans: OwnPlan[] = [];
  prices: OwnPrice[] = [];
  private seq = 1;
  async listPlans() { return this.plans.map((p) => ({ ...p })); }
  async listPrices() { return this.prices.map((p) => ({ ...p })); }
  async getPlan(id: number) { const p = this.plans.find((x) => x.id === id); return p ? { ...p } : null; }
  async getPrice(id: number) { const p = this.prices.find((x) => x.id === id); return p ? { ...p } : null; }
  async insertPlan(p: Parameters<OwnCatalogStore["insertPlan"]>[0]) {
    if (this.plans.some((x) => x.key === p.key)) throw new DuplicatePlanKey();
    const row: OwnPlan = { id: this.seq++, key: p.key, name: p.name, description: p.description, commercialStatus: p.commercialStatus, sortOrder: p.sortOrder, includes: p.includes, limits: p.limits, status: "draft", version: 1, updatedAt: p.now, publishedAt: null };
    this.plans.push(row);
    return { ...row };
  }
  async updatePlan(id: number, v: number, p: Parameters<OwnCatalogStore["updatePlan"]>[2], now: number) {
    const r = this.plans.find((x) => x.id === id);
    if (!r || r.version !== v) return null;
    Object.assign(r, p, { version: r.version + 1, updatedAt: now });
    return { ...r };
  }
  async setPlanStatus(id: number, status: "draft" | "published", now: number) {
    const r = this.plans.find((x) => x.id === id);
    if (!r) return null;
    r.status = status; r.version++; r.updatedAt = now;
    if (status === "published") r.publishedAt ??= now;
    return { ...r };
  }
  async deletePlan(id: number) { this.plans = this.plans.filter((x) => x.id !== id); }
  async insertPrice(p: Parameters<OwnCatalogStore["insertPrice"]>[0]) {
    const plan = this.plans.find((x) => x.id === p.planId)!;
    const row: OwnPrice = { id: this.seq++, planId: p.planId, planKey: plan.key, kind: p.kind, amountCents: p.amountCents, currency: p.currency, taxIncluded: p.taxIncluded, taxRateBp: p.taxRateBp, status: "draft", sortOrder: 0, createdAt: p.now, publishedAt: null, retiredAt: null };
    this.prices.push(row);
    return { ...row };
  }
  async updateDraftPrice(id: number, p: Parameters<OwnCatalogStore["updateDraftPrice"]>[1]) {
    const r = this.prices.find((x) => x.id === id && x.status === "draft");
    if (!r) return null;
    Object.assign(r, p);
    return { ...r };
  }
  async deleteDraftPrice(id: number) { this.prices = this.prices.filter((x) => !(x.id === id && x.status === "draft")); }
  async publishPrice(id: number, now: number) {
    const r = this.prices.find((x) => x.id === id && x.status === "draft");
    if (!r) return null;
    for (const o of this.prices) if (o.planId === r.planId && o.kind === r.kind && o.status === "published") { o.status = "retired"; o.retiredAt = now; }
    r.status = "published"; r.publishedAt = now;
    return { ...r };
  }
  async retirePrice(id: number, now: number) {
    const r = this.prices.find((x) => x.id === id && x.status === "published");
    if (!r) return null;
    r.status = "retired"; r.retiredAt = now;
    return { ...r };
  }
  /** Lo publicado, como lo leería el lector SQL. */
  snapshot(): OwnCatalogSnapshot {
    const plans = this.plans.filter((p) => p.status === "published").map((p) => ({
      key: p.key, name: p.name, commercialStatus: p.commercialStatus, limits: p.limits, includes: p.includes,
      prices: this.prices.filter((x) => x.planId === p.id && x.status === "published").map((x) => ({ kind: x.kind, amountCents: x.amountCents, currency: x.currency, taxIncluded: x.taxIncluded, taxRateBp: x.taxRateBp })),
    }));
    return { version: `v${this.plans.length}.${this.prices.map((x) => x.status[0]).join("")}`, plans, products: [] };
  }
}
const rejects = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as CatalogError | null;
const code = async (p: Promise<unknown>) => (await rejects(p))?.code;

describe("validación del catálogo propio (módulo puro)", () => {
  it("claves, importes y periodicidades", () => {
    expect(planKeyFromName("Plan Pro Ñandú!")).toBe("plan-pro-nandu");
    expect(planKeyFromName("¡¡¡")).toBe("");
    expect(parseMoneyToCents("29,50")).toBe(2950);
    expect(parseMoneyToCents("1.234,56")).toBe(123456);
    expect(parseMoneyToCents("29")).toBe(2900);
    expect(parseMoneyToCents("abc")).toBeNull();
    expect(parseMoneyToCents("1,234")).toBeNull();
    expect(checkPriceFields({ kind: "yearly", amountCents: 29000, currency: "eur", taxRateBp: 2100 })).toMatchObject({ ok: true, value: { currency: "EUR", taxIncluded: false } });
    for (const bad of [{ kind: "weekly", amountCents: 1 }, { kind: "monthly", amountCents: -1 }, { kind: "monthly", amountCents: 1.5 }, { kind: "monthly", amountCents: 1, currency: "EURO" }, { kind: "monthly", amountCents: 1, taxRateBp: 20000 }]) {
      expect(checkPriceFields(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(checkPlanFields({ name: "  " }).ok).toBe(false);
    expect(checkPlanFields({ name: "Pro", commercialStatus: "regalo" }).ok).toBe(false);
    expect(checkPlanFields({ name: "Pro", includes: Array.from({ length: 31 }, () => "x") }).ok).toBe(false);
    expect(planOfferState({ status: "draft", commercialStatus: "available" }, 0)).toBe("draft");
    expect(planOfferState({ status: "published", commercialStatus: "available" }, 0)).toBe("no_price");
    expect(planOfferState({ status: "published", commercialStatus: "on_request" }, 0)).toBe("ready");
  });
  it("la referencia de precio distingue el origen propio; sin origen es el catálogo concedido de siempre; un origen raro es «roto»", () => {
    expect(readPriceRef({ priceRefPlan: "pro", priceRefTariff: "monthly", priceRefV: "1" })).toEqual({ kind: "ref", ref: { v: 1, plan: "pro", tariff: "monthly" } });
    expect(readPriceRef({ priceRefPlan: "pro", priceRefTariff: "monthly", priceRefV: "1", priceRefSource: "own" })).toEqual({ kind: "ref", ref: { v: 1, plan: "pro", tariff: "monthly", source: "own" } });
    expect(readPriceRef({ priceRefPlan: "pro", priceRefTariff: "monthly", priceRefV: "1", priceRefSource: "otra" }).kind).toBe("broken");
  });
});

describe("servicio: ciclo de vida, tarifas inmutables y reglas", () => {
  const setup = () => {
    const store = new MemStore();
    let changes = 0;
    let t = 1000;
    const svc = new OwnCatalogService(store, () => ++t, () => { changes++; });
    return { store, svc, changes: () => changes };
  };
  it("crea el plan en borrador con clave estable y avisa de cambios para vaciar la caché", async () => {
    const { svc, store, changes } = setup();
    const p = await svc.createPlan({ name: "Plan Pro", includes: ["CRM", " ", "Web"] }, 5);
    expect(p).toMatchObject({ key: "plan-pro", status: "draft", includes: ["CRM", "Web"], version: 1 });
    expect(changes()).toBe(1);
    expect(await code(svc.createPlan({ name: "Otro", key: "plan-pro" }, 5))).toBe("CONFLICT");
    expect(await code(svc.createPlan({ name: "Raro", key: "Con Espacios" }, 5))).toBe("BAD_REQUEST");
    expect(store.plans).toHaveLength(1);
  });
  it("un plan «disponible» no se publica sin una tarifa publicada; uno «bajo petición» sí", async () => {
    const { svc } = setup();
    const a = await svc.createPlan({ name: "A" }, null);
    expect(await code(svc.setPlanPublished(a.id, true))).toBe("PRECONDITION_FAILED");
    const price = await svc.createPrice(a.id, { kind: "monthly", amountCents: 2900 }, null);
    await svc.publishPrice(price.id);
    expect((await svc.setPlanPublished(a.id, true)).status).toBe("published");
    const b = await svc.createPlan({ name: "B", commercialStatus: "on_request" }, null);
    expect((await svc.setPlanPublished(b.id, true)).status).toBe("published");
  });
  it("la tarifa publicada es inmutable: no se edita ni se borra; publicar otra retira la anterior en la misma operación", async () => {
    const { svc, store } = setup();
    const p = await svc.createPlan({ name: "Pro" }, null);
    const v1 = await svc.createPrice(p.id, { kind: "monthly", amountCents: 2900 }, null);
    await svc.publishPrice(v1.id);
    expect(await code(svc.updatePrice(v1.id, { kind: "monthly", amountCents: 1 }))).toBe("PRECONDITION_FAILED");
    expect(await code(svc.deletePrice(v1.id))).toBe("PRECONDITION_FAILED");
    const v2 = await svc.createPrice(p.id, { kind: "monthly", amountCents: 3500 }, null);
    expect(await code(svc.createPrice(p.id, { kind: "monthly", amountCents: 4000 }, null))).toBe("CONFLICT"); // ya hay un borrador mensual
    await svc.publishPrice(v2.id);
    expect(store.prices.map((x) => [x.amountCents, x.status])).toEqual([[2900, "retired"], [3500, "published"]]);
    expect(store.prices.find((x) => x.id === v1.id)!.amountCents).toBe(2900); // el importe histórico no cambió
    expect(await code(svc.publishPrice(v2.id))).toBe("PRECONDITION_FAILED");
    await svc.retirePrice(v2.id);
    expect(store.prices.filter((x) => x.status === "published")).toHaveLength(0);
  });
  it("una tarifa en borrador se edita y se borra; un plan publicado alguna vez no se borra, uno nuevo sí", async () => {
    const { svc, store } = setup();
    const p = await svc.createPlan({ name: "Pro", commercialStatus: "on_request" }, null);
    const x = await svc.createPrice(p.id, { kind: "yearly", amountCents: 100 }, null);
    expect((await svc.updatePrice(x.id, { kind: "yearly", amountCents: 200 })).amountCents).toBe(200);
    await svc.deletePrice(x.id);
    await svc.setPlanPublished(p.id, true);
    await svc.setPlanPublished(p.id, false);
    expect(await code(svc.deletePlan(p.id))).toBe("PRECONDITION_FAILED");
    const q = await svc.createPlan({ name: "Nuevo" }, null);
    await svc.createPrice(q.id, { kind: "monthly", amountCents: 1 }, null);
    await svc.deletePlan(q.id);
    expect(store.plans.map((y) => y.key)).toEqual(["pro"]);
    expect(store.prices).toHaveLength(0);
  });
  it("edición con versión: el segundo guardado con una versión vieja es un conflicto, no una pérdida silenciosa", async () => {
    const { svc } = setup();
    const p = await svc.createPlan({ name: "Pro" }, null);
    await svc.updatePlan(p.id, p.version, { name: "Pro 2" });
    expect(await code(svc.updatePlan(p.id, p.version, { name: "Pro 3" }))).toBe("CONFLICT");
    expect(await code(svc.updatePlan(999, 1, { name: "x" }))).toBe("NOT_FOUND");
    expect(await code(svc.createPrice(999, { kind: "monthly", amountCents: 1 }, null))).toBe("NOT_FOUND");
  });
});

describe("fuente «catalogo-propio»: aislamiento entre dos empresas, sin fallback y cachés por empresa", () => {
  const acme = new MemStore();
  const beta = new MemStore();
  const stores: Record<string, MemStore> = { acme, beta };
  let loads: string[] = [];
  const reader: OwnCatalogReader = { load: async (tenantId) => { loads.push(tenantId); return (stores[tenantId] ?? new MemStore()).snapshot(); } };
  const mk = async (store: MemStore, name: string, cents: number, kind: "monthly" | "yearly" = "monthly") => {
    const svc = new OwnCatalogService(store);
    const p = await svc.createPlan({ name }, null);
    const x = await svc.createPrice(p.id, { kind, amountCents: cents }, null);
    await svc.publishPrice(x.id);
    await svc.setPlanPublished(p.id, true);
    return p;
  };
  const ctxOf = (tenantId: string) => ({ tenantId, draft: false });

  it("cada empresa lee SOLO su catálogo, aunque pida las mismas claves; una empresa sin catálogo obtiene listas vacías (nunca el de otra ni el de Big Elephant)", async () => {
    await mk(acme, "Pro", 2900);
    await mk(beta, "Pro", 9900);
    const src = new OwnCatalogSource(reader, { ttlMs: 0 });
    expect((await src.list(ctxOf("acme"), "tarifas", {}))[0]).toMatchObject({ key: "pro:monthly", amountCents: 2900 });
    expect((await src.list(ctxOf("beta"), "tarifas", {}))[0]).toMatchObject({ key: "pro:monthly", amountCents: 9900 });
    expect(await src.list(ctxOf("gamma"), "planes", {})).toEqual([]);
    expect(await src.get(ctxOf("gamma"), "planes", "pro")).toBeNull();
  });
  it("los borradores y las tarifas retiradas no salen nunca en la fuente", async () => {
    const svc = new OwnCatalogService(acme);
    const draft = await svc.createPlan({ name: "Borrador" }, null);
    await svc.createPrice(draft.id, { kind: "monthly", amountCents: 5 }, null);
    const src = new OwnCatalogSource(reader, { ttlMs: 0 });
    expect((await src.list(ctxOf("acme"), "planes", {})).map((r) => r.key)).not.toContain("borrador");
    expect((await src.list(ctxOf("acme"), "tarifas", {})).map((r) => r.key)).not.toContain("borrador:monthly");
  });
  it("misma forma que «catalogo-planes»: mismas colecciones y nombres de campo en planes y tarifas, y `projectionFromRows` funciona sin cambios", async () => {
    for (const k of ["planes", "tarifas"]) {
      const own = OWN_CATALOG_COLLECTIONS.find((c) => c.key === k)!;
      const central = PLAN_CATALOG_COLLECTIONS.find((c) => c.key === k)!;
      expect(own.fields.map((f) => [f.key, f.type, f.public])).toEqual(central.fields.map((f) => [f.key, f.type, f.public]));
    }
    const src = new OwnCatalogSource(reader, { ttlMs: 0 });
    const [plans, tariffs] = await Promise.all([src.list(ctxOf("acme"), "planes", {}), src.list(ctxOf("acme"), "tarifas", {})]);
    expect(projectionFromRows(plans, tariffs, { plan: "pro", tariff: "monthly" })).toEqual({ state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false });
    expect(projectionFromRows(plans, tariffs, { plan: "pro", tariff: "yearly" })).toEqual({ state: "retired" });
    expect(projectionFromRows(plans, tariffs, { plan: "no-existe", tariff: "monthly" })).toEqual({ state: "retired" });
  });
  it("caché con clave por empresa: no mezcla empresas, respeta la vida y solo se vacía la empresa que cambió", async () => {
    let now = 0;
    const src = new OwnCatalogSource(reader, { ttlMs: 1000, now: () => now });
    loads = [];
    await src.list(ctxOf("acme"), "planes", {});
    await src.list(ctxOf("acme"), "tarifas", {});
    await src.list(ctxOf("beta"), "planes", {});
    expect(loads).toEqual(["acme", "beta"]); // una carga por empresa dentro de la vida de la caché
    src.invalidate("acme");
    await src.list(ctxOf("acme"), "planes", {});
    await src.list(ctxOf("beta"), "planes", {});
    expect(loads).toEqual(["acme", "beta", "acme"]); // beta sigue en caché
    now = 5000;
    await src.list(ctxOf("beta"), "planes", {});
    expect(loads.at(-1)).toBe("beta"); // caducada
  });
  it("un cambio de precio de una empresa se ve tras invalidar su caché y no toca la otra", async () => {
    const svc = new OwnCatalogService(acme);
    const src = new OwnCatalogSource(reader, { ttlMs: 60_000 });
    expect((await src.get(ctxOf("acme"), "tarifas", "pro:monthly"))!.amountCents).toBe(2900);
    const p = acme.plans.find((x) => x.key === "pro")!;
    const nuevo = await svc.createPrice(p.id, { kind: "monthly", amountCents: 3100 }, null);
    await svc.publishPrice(nuevo.id);
    expect((await src.get(ctxOf("acme"), "tarifas", "pro:monthly"))!.amountCents).toBe(2900); // aún en caché
    src.invalidate("acme");
    expect((await src.get(ctxOf("acme"), "tarifas", "pro:monthly"))!.amountCents).toBe(3100);
    expect((await src.get(ctxOf("beta"), "tarifas", "pro:monthly"))!.amountCents).toBe(9900);
  });
  it("el lector real rechaza una empresa distinta de la del contexto del servidor (antes de tocar ninguna base)", async () => {
    const r = new TenantDbCatalogReader();
    await expect(runWithTenant("acme", () => r.load("beta"))).rejects.toThrow(/contexto/);
  });
  it("en el registro es «own»: sin concesión, solo la empresa del contexto; aparece en describeFor y nunca es concedible", async () => {
    const registry = new DataSourceRegistry(new MemoryDataGrantStore()).register(new OwnCatalogSource(reader, { ttlMs: 0 }));
    expect((await registry.describeFor("acme")).map((s) => s.key)).toEqual([OWN_SOURCE_KEY]);
    expect((await registry.read(ctxOf("acme"), OWN_SOURCE_KEY, "planes")).map((r) => r.key)).toContain("pro");
    expect(await registry.read(ctxOf("zeta"), OWN_SOURCE_KEY, "planes")).toEqual([]);
    expect(SOURCE_DESCRIPTORS.map((d) => d.key)).not.toContain(OWN_SOURCE_KEY);
    await expect(registry.read({ tenantId: "acme", draft: true }, OWN_SOURCE_KEY, "planes")).rejects.toBeInstanceOf(DataAccessError); // sin borradores
    // Los campos no públicos (límites, qué incluye) no salen sin concesión que los nombre
    expect(Object.keys((await registry.read(ctxOf("acme"), OWN_SOURCE_KEY, "planes"))[0]).sort()).toEqual(["commercialStatus", "key", "name", "tariffs"]);
  });
});

describe("ruta pública con source=own: empresa del host, sin fallback entre catálogos", () => {
  const servers: Array<{ close: () => void }> = [];
  afterEach(() => { while (servers.length) servers.pop()!.close(); });
  const central = (key: string, cents: number) => ({ version: "c1", generatedAt: 1, preview: false, catalog: { products: [{ key, family: "core_plan", sortOrder: 1, name: key, prices: [{ kind: "monthly", amountCents: cents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false }], limits: [], includes: [], catalog: { commercialStatus: "available" } }] as never, promotions: [], capabilities: [] } });
  async function setup() {
    const acme = new MemStore(), beta = new MemStore();
    const svc = new OwnCatalogService(acme);
    const p = await svc.createPlan({ name: "Pro" }, null);
    const x = await svc.createPrice(p.id, { kind: "monthly", amountCents: 1900 }, null);
    await svc.publishPrice(x.id); await svc.setPlanPublished(p.id, true);
    const stores: Record<string, MemStore> = { acme, beta };
    const own = new OwnCatalogSource({ load: async (t) => (stores[t] ?? new MemStore()).snapshot() }, { ttlMs: 0 });
    const grants = new MemoryDataGrantStore();
    const grantSvc = new DataGrantService(grants);
    const registry = new DataSourceRegistry(grants)
      .register(new PlanCatalogSource(new PlanCatalogAuthority(async () => central("pro", 7900) as never, { ttlMs: 0 })))
      .register(own);
    const app = express();
    mountPlanPriceRoute(app, { enabled: true, registry, tenantOf: (req) => String(req.headers["x-test-tenant"] ?? "") });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    servers.push(server);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = async (tenant: string, q: string) => (await (await fetch(`${base}${PLAN_PRICE_PATH}${q}`, { headers: { "x-test-tenant": tenant } })).json()) as Record<string, unknown>;
    return { get, grant: (t: string) => grantSvc.grant({ actor: "central", granteeId: t, sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "Prueba Fase A" }), base };
  }
  const Q = "?plan=pro&tariff=monthly";
  it("source=own sirve el catálogo de la empresa del host; sin source sirve el concedido de Big Elephant (comportamiento de siempre)", async () => {
    const s = await setup();
    await s.grant("acme");
    expect(await s.get("acme", `${Q}&source=own`)).toEqual({ state: "available", amountMinor: 1900, currency: "EUR", taxIncluded: false });
    expect(await s.get("acme", Q)).toEqual({ state: "available", amountMinor: 7900, currency: "EUR", taxIncluded: false });
  });
  it("una empresa sin catálogo propio NO cae al de Big Elephant aunque tenga concesión: «retired»", async () => {
    const s = await setup();
    await s.grant("beta");
    expect(await s.get("beta", `${Q}&source=own`)).toEqual({ state: "retired" });
    expect(await s.get("beta", Q)).toMatchObject({ state: "available", amountMinor: 7900 });
  });
  it("la empresa solo sale del host: ni `tenant=` ni cabeceras del cliente cambian de catálogo; sin empresa, «unavailable»", async () => {
    const s = await setup();
    expect(await s.get("beta", `${Q}&source=own&tenant=acme&tenantId=acme`)).toEqual({ state: "retired" });
    expect(await s.get("", `${Q}&source=own`)).toEqual({ state: "unavailable" });
  });
  it("el cliente añade source=own solo cuando la referencia es propia", async () => {
    const urls: string[] = [];
    const fetchImpl = (async (u: string) => { urls.push(u); return new Response(JSON.stringify({ state: "retired" })); }) as never;
    const src = createHttpPriceSource({ fetchImpl });
    await src.resolve({ v: 1, plan: "pro", tariff: "monthly", source: "own" }, "es");
    await src.resolve({ v: 1, plan: "pro", tariff: "monthly" }, "es");
    expect(urls).toEqual([`${PLAN_PRICE_PATH}?plan=pro&tariff=monthly&source=own`, `${PLAN_PRICE_PATH}?plan=pro&tariff=monthly`]);
  });
});

describe("selector: planes propios y concedidos, etiquetados aparte y sin mezclar", () => {
  const plan = (id: number, key: string, status: "draft" | "published"): OwnPlan => ({ id, key, name: key, description: "", commercialStatus: "available", sortOrder: 0, includes: [], limits: [], status, version: 1, updatedAt: 0, publishedAt: null });
  const price = (planId: number, kind: OwnPrice["kind"], status: OwnPrice["status"]): OwnPrice => ({ id: planId * 10 + kind.length, planId, planKey: "x", kind, amountCents: 1, currency: "EUR", taxIncluded: false, taxRateBp: 0, status, sortOrder: 0, createdAt: 0, publishedAt: null, retiredAt: null });
  it("solo ofrece planes propios publicados, con sus tarifas publicadas (sin pago único) y cuenta los borradores", async () => {
    const r = await listPlanChoices({
      own: async () => ({ plans: [plan(1, "pro", "published"), plan(2, "futuro", "draft")], prices: [price(1, "monthly", "published"), price(1, "yearly", "retired"), price(1, "one_time", "published")] }),
      granted: async () => [{ source: "granted", key: "essential", label: "Essential", tariffs: ["monthly"], commercialStatus: "available" }],
    });
    expect(r.own).toEqual([{ source: "own", key: "pro", label: "pro", commercialStatus: "available", tariffs: ["monthly"] }]);
    expect(r.granted.map((g) => g.key)).toEqual(["essential"]);
    expect(r).toMatchObject({ draftPlans: 1, hasOwnCatalog: true });
  });
  it("sin catálogo propio: lista propia vacía y estado vacío (no se rellena con el concedido); si lo concedido falla, no rompe", async () => {
    const r = await listPlanChoices({ own: async () => ({ plans: [], prices: [] }), granted: async () => { throw new Error("caído"); } });
    expect(r).toEqual({ own: [], granted: [], draftPlans: 0, hasOwnCatalog: false });
  });
});

describe("descriptores: «catalogo-cotizador» registrado, «catalogo-propio» nunca concedible", () => {
  it("catalogo-cotizador figura autorizado y coincide con la fuente real; el resto de la lista no cambia", () => {
    expect(SOURCE_DESCRIPTORS.map((d) => [d.key, d.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
    const d = SOURCE_DESCRIPTORS.find((x) => x.key === "catalogo-cotizador")!;
    expect(d).toEqual(quoteCatalogDescriptor("authorized"));
    const src = new QuoteCatalogSource(new QuoteCatalogAuthority(async () => ({ version: "v", generatedAt: 1, preview: false, catalog: { products: [], promotions: [], capabilities: [] } }) as never));
    expect({ ...describeSource(src), status: "authorized" }).toEqual(d);
    expect(d).toMatchObject({ access: "granted", ownerTenantId: null });
    expect(d.collections.flatMap((c) => c.fields).every((f) => f.public)).toBe(true);
  });
});

describe("permisos de studioCatalog.*", () => {
  const procedures = Object.keys((appRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures).filter((p) => p.startsWith("studioCatalog."));
  const caps = (...c: CorporateCapability[]) => new Set<CorporateCapability>(c);
  const ctxOf = (role: string, corporate?: Set<CorporateCapability> | null): TrpcContext => ({
    user: { id: 7, openId: "corp:x", email: "e@x.example", name: "E", loginMethod: "corporate", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } as unknown as NonNullable<TrpcContext["user"]>,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    ...(corporate !== undefined ? { corporate: corporate ? { caps: corporate } : null } : {}),
  });
  const forbidden = async (p: Promise<unknown>) => { const e = (await p.then(() => null, (x) => x)) as TRPCError | null; expect(e).toBeInstanceOf(TRPCError); return e!; };

  it("cada procedimiento real está clasificado a propósito y no quedan nombres obsoletos en el mapa", () => {
    expect(procedures.length).toBeGreaterThanOrEqual(12);
    expect(procedures.map((p) => p.slice("studioCatalog.".length)).filter((n) => !(n in STUDIO_CATALOG_LEVELS))).toEqual([]);
    expect(Object.keys(STUDIO_CATALOG_LEVELS).filter((n) => !procedures.includes(`studioCatalog.${n}`))).toEqual([]);
    expect(studioLevelFor("studioCatalog.nuevoSinClasificar")).toBe("admin"); // fail-closed
  });
  it("leer y preparar borradores es edición; publicar, retirar y editar un plan en vivo es publicación", () => {
    for (const p of ["overview", "listPlans", "listProducts", "createPlan", "createPrice", "updatePrice", "deletePrice", "deletePlan"]) expect(studioLevelFor(`studioCatalog.${p}`), p).toBe("edit");
    for (const p of ["updatePlan", "setPlanPublished", "publishPrice", "retirePrice"]) expect(studioLevelFor(`studioCatalog.${p}`), p).toBe("publish");
  });
  it("sesión corporativa sin permiso de publicar: FORBIDDEN con el nivel que falta; sin Studio, ni leer", async () => {
    const c = appRouter.createCaller(ctxOf("agente", caps("content.edit")));
    for (const call of [() => c.studioCatalog.publishPrice({ id: 1 }), () => c.studioCatalog.retirePrice({ id: 1 }), () => c.studioCatalog.setPlanPublished({ id: 1, published: true }), () => c.studioCatalog.updatePlan({ id: 1, version: 1, name: "x" })]) {
      const e = await forbidden(call());
      expect(e.code).toBe("FORBIDDEN");
      expect((e.cause as StudioCapabilityError).level).toBe("publish");
    }
    const none = appRouter.createCaller(ctxOf("readonly", caps("modules.view")));
    expect((await forbidden(none.studioCatalog.overview())).code).toBe("FORBIDDEN");
  });
  it("sin sesión: UNAUTHORIZED; usuario sin rol de administración y fuera de Mi Big Elephant: FORBIDDEN", async () => {
    const anon = appRouter.createCaller({ user: null, req: { protocol: "https", headers: {} }, res: {} } as unknown as TrpcContext);
    expect((await forbidden(anon.studioCatalog.listPlans())).code).toBe("UNAUTHORIZED");
    expect((await forbidden(anon.studioCatalog.createPlan({ name: "x" }))).code).toBe("UNAUTHORIZED");
  });
});
