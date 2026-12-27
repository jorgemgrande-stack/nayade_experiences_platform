/**
 * Ruta pública de precio: familias connect, connect_bundle y net_bundle (además de core_plan) en la autoridad de la ruta.
 * Pruebas puras: catálogos ficticios en memoria, concesiones en un almacén de prueba, sin BD ni red. Inerte mientras PLAN_PRICE_ROUTE esté apagada.
 */
import { describe, expect, it } from "vitest";
import { PUBLIC_PRICE_FAMILIES, PlanCatalogAuthority } from "./dataSources/planCatalogAuthority";
import { PLAN_CATALOG_SOURCE_KEY, PlanCatalogSource } from "./dataSources/planCatalogSource";
import { projectionFromRows, type PublicProjection } from "./dataSources/planPriceRoute";
import { DataSourceRegistry } from "./dataSources/registry";
import { DataGrantService } from "./dataSources/service";
import { MemoryDataGrantStore } from "./dataSources/store";
import { projectPlans } from "./dataSources/planCatalogProjection";
import { PRODUCTS, TAX_RATE_BP } from "./catalog/elephantSourceV1";

type Site = Awaited<ReturnType<ConstructorParameters<typeof PlanCatalogAuthority>[0]>>;
const price = (kind: string, amountCents: number, extra: Record<string, unknown> = {}) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false, ...extra });
const prod = (key: string, family: string, prices: unknown[], status = "available") => ({ key, family, sortOrder: 1, name: key, prices, limits: [], includes: [], catalog: { commercialStatus: status } });
const doc = (products: unknown[]): Site => ({ version: "v1", generatedAt: 1, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] } });

const FAMS = ["core_plan", "connect", "connect_bundle", "net_bundle"];
const CATALOG = doc([
  prod("essential", "core_plan", [price("monthly", 2900)]),
  prod("c-ok", "connect", [price("monthly", 1900)]),
  prod("cb-ok", "connect_bundle", [price("monthly", 4500)]),
  prod("nb-ok", "net_bundle", [price("monthly", 5900), price("yearly", 59000)]),
  prod("c-req", "connect", [price("monthly", 1900)], "on_request"),
  prod("c-soon", "connect", [price("monthly", 2900)], "coming_soon"),
  prod("cb-prep", "connect_bundle", [price("monthly", 9900)], "in_preparation"),
  prod("nm-mod", "net_module", [price("monthly", 1000)]),
  prod("addon-x", "addon", [price("monthly", 500)]),
  prod("c-draft", "connect", [price("monthly", 1900, { draft: true })]),
  prod("c-zero", "connect", [price("monthly", 0)]),
  prod("c-frac", "connect", [price("monthly", 19.5)]),
  prod("c-usd", "connect", [price("monthly", 1900, { currency: "USD" })]),
  prod("c-notax", "connect", [price("monthly", 1900, { taxRateBp: undefined })]),
  prod("c-notaxflag", "connect", [price("monthly", 1900, { taxIncluded: undefined })]),
]);

async function setup(site: Site, families: readonly string[] | null = PUBLIC_PRICE_FAMILIES) {
  const store = new MemoryDataGrantStore();
  const svc = new DataGrantService(store);
  const registry = new DataSourceRegistry(store).register(new PlanCatalogSource(new PlanCatalogAuthority(async () => site, { ttlMs: 0, families: families ?? undefined })));
  const grant = (tenant: string) => svc.grant({ actor: "central", granteeId: tenant, sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "prueba aislada" });
  /** Misma lógica que el manejador de la ruta: lee planes y tarifas con la empresa y proyecta el estado público. */
  const ask = async (tenant: string, plan: string, tariff: "monthly" | "yearly" = "monthly"): Promise<PublicProjection> => {
    try {
      const ctx = { tenantId: tenant, draft: false };
      const [plans, tariffs] = await Promise.all([registry.read(ctx, PLAN_CATALOG_SOURCE_KEY, "planes"), registry.read(ctx, PLAN_CATALOG_SOURCE_KEY, "tarifas")]);
      return projectionFromRows(plans, tariffs, { plan, tariff });
    } catch { return { state: "unavailable" }; }
  };
  return { svc, grant, ask };
}

describe("familias de la autoridad pública", () => {
  it("la lista pública son exactamente core_plan, connect, connect_bundle y net_bundle", () => { expect([...PUBLIC_PRICE_FAMILIES]).toEqual(FAMS); });
  it("el valor por defecto de projectPlans y de la autoridad sin opciones NO cambia: solo core_plan", async () => {
    expect(projectPlans(CATALOG).plans.map((p) => p.key)).toEqual(["essential"]);
    expect((await new PlanCatalogAuthority(async () => CATALOG).fresh()).plans.map((p) => p.key)).toEqual(["essential"]);
  });
  it("(d) con la lista pública se proyectan las cuatro familias y siguen fuera net_module y addon", async () => {
    const keys = (await new PlanCatalogAuthority(async () => CATALOG, { families: PUBLIC_PRICE_FAMILIES }).fresh()).plans.map((p) => p.family);
    expect([...new Set(keys)].sort()).toEqual([...FAMS].sort());
    const s = await setup(CATALOG);
    await s.grant("acme");
    expect(await s.ask("acme", "nm-mod")).toEqual({ state: "retired" });
    expect(await s.ask("acme", "addon-x")).toEqual({ state: "retired" });
  });
});

describe("estados públicos de las nuevas familias", () => {
  it("(a) «available» con tarifa válida da importe, moneda e IVA; también anual", async () => {
    const s = await setup(CATALOG);
    await s.grant("acme");
    expect(await s.ask("acme", "c-ok")).toEqual({ state: "available", amountMinor: 1900, currency: "EUR", taxIncluded: false });
    expect(await s.ask("acme", "cb-ok")).toMatchObject({ state: "available", amountMinor: 4500 });
    expect(await s.ask("acme", "nb-ok", "yearly")).toMatchObject({ state: "available", amountMinor: 59000 });
    expect(await s.ask("acme", "essential")).toMatchObject({ state: "available", amountMinor: 2900 });
  });
  it("(b)(c) on_request, coming_soon e in_preparation dan su estado y NUNCA importe", async () => {
    const s = await setup(CATALOG);
    await s.grant("acme");
    expect(await s.ask("acme", "c-req")).toEqual({ state: "on_request" });
    expect(await s.ask("acme", "c-soon")).toEqual({ state: "coming_soon" });
    expect(await s.ask("acme", "cb-prep")).toEqual({ state: "in_preparation" });
  });
  it("(g) plan inexistente: retired", async () => {
    const s = await setup(CATALOG);
    await s.grant("acme");
    expect(await s.ask("acme", "no-existe")).toEqual({ state: "retired" });
  });
  it("(h) precio en borrador, importe ≤0 o no entero, moneda ≠ EUR o IVA no explícito: ni importe ni plan (retired)", async () => {
    const s = await setup(CATALOG);
    await s.grant("acme");
    for (const k of ["c-draft", "c-zero", "c-frac", "c-usd", "c-notax", "c-notaxflag"]) expect(await s.ask("acme", k)).toEqual({ state: "retired" });
    const rej = projectPlans(CATALOG, { families: FAMS }).rejected.map((r) => r.key);
    for (const k of ["c-draft", "c-zero", "c-frac", "c-usd", "c-notax", "c-notaxflag"]) expect(rej).toContain(k);
  });
});

describe("concesión y aislamiento multiempresa", () => {
  it("(e) sin concesión: unavailable; revocada: unavailable", async () => {
    const s = await setup(CATALOG);
    expect(await s.ask("acme", "c-ok")).toEqual({ state: "unavailable" });
    const g = await s.grant("acme");
    expect((await s.ask("acme", "c-ok")).state).toBe("available");
    await s.svc.revoke(g.id, "central", "fin de la prueba");
    expect(await s.ask("acme", "c-ok")).toEqual({ state: "unavailable" });
  });
  it("(f) la concesión de A no sirve a B", async () => {
    const s = await setup(CATALOG);
    await s.grant("a");
    expect((await s.ask("a", "nb-ok")).state).toBe("available");
    expect(await s.ask("b", "nb-ok")).toEqual({ state: "unavailable" });
  });
  it("sin las familias nuevas (autoridad por defecto) el defecto original queda documentado: retired", async () => {
    const s = await setup(CATALOG, null);
    await s.grant("acme");
    expect(await s.ask("acme", "c-ok")).toEqual({ state: "retired" });
  });
});

describe("(i) catálogo real de la semilla, sin BD", () => {
  const FAMILY_OF_INTEREST = new Set(["connect", "connect_bundle", "net_bundle"]);
  const seedSite = (): Site =>
    doc(PRODUCTS.map((p) => ({ key: p.key, family: p.family, sortOrder: p.sortOrder, name: p.draft.name, limits: [], includes: [], catalog: { commercialStatus: p.draft.catalog.commercialStatus }, prices: p.prices.map((x) => ({ kind: x.kind, amountCents: x.amountCents, currency: "EUR", unit: x.unit ?? null, taxRateBp: TAX_RATE_BP, taxIncluded: false })) })));
  it("cada producto connect / connect_bundle / net_bundle muestra lo que dice su commercialStatus (sin precio válido → retired)", async () => {
    const s = await setup(seedSite());
    await s.grant("acme");
    const rows: string[] = [];
    for (const p of PRODUCTS.filter((x) => FAMILY_OF_INTEREST.has(x.family))) {
      const status = p.draft.catalog.commercialStatus;
      const monthly = p.prices.find((x) => x.kind === "monthly");
      const got = await s.ask("acme", p.key);
      const expected: PublicProjection = !p.prices.length ? { state: "retired" } : status === "available" ? { state: "available", amountMinor: monthly!.amountCents, currency: "EUR", taxIncluded: false } : { state: status as PublicProjection["state"] };
      expect({ key: p.key, ...got }).toEqual({ key: p.key, ...expected });
      rows.push(`${p.key}|${p.family}|${status}|${got.state}`);
    }
    expect(rows.length).toBeGreaterThan(20);
    console.log(rows.join("\n"));
  });
  it("net_module, addon, extra y service del seed siguen sin proyectarse", async () => {
    const s = await setup(seedSite());
    await s.grant("acme");
    for (const p of PRODUCTS.filter((x) => ["net_module", "addon", "extra", "service"].includes(x.family))) expect(await s.ask("acme", p.key)).toEqual({ state: "retired" });
  });
});
