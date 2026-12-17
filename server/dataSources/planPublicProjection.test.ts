/**
 * D2 (borrador) — proyección pública del catálogo publicado: referencias estables, estados, vista de precio, fuente con concesiones.
 * QA SIMULADA: catálogos ficticios en memoria, sin base de datos, sin Stripe ni Checkout.
 */
import { describe, it, expect } from "vitest";
import { PlanCatalogAuthority } from "./planCatalogAuthority";
import { parsePriceRef, resolvePriceRef, tariffKey, type PriceState } from "./planPriceRef";
import { priceView } from "./priceView";
import { PLAN_CATALOG_SOURCE_KEY, PlanCatalogSource } from "./planCatalogSource";
import { DataAccessError, DataSourceRegistry, type AccessAudit } from "./registry";
import { DataGrantService } from "./service";
import { MemoryDataGrantStore } from "./store";
import { describeSource } from "./descriptors";
import { SOURCE_DESCRIPTORS } from "./descriptors";
import { TariffError, projectPlans } from "./planCatalogProjection";

type Site = Awaited<ReturnType<ConstructorParameters<typeof PlanCatalogAuthority>[0]>>;
const price = (kind: string, amountCents: number, extra: Record<string, unknown> = {}) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false, ...extra });
const plan = (key: string, prices: unknown[], status = "available") => ({ key, family: "core_plan", sortOrder: 1, name: key, prices, limits: ["5 usuarios"], includes: ["CRM"], catalog: { commercialStatus: status } });
const site = (version: string, products: unknown[]): Site => ({ version, generatedAt: 1, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] } });

class Db {
  doc: Site = site("v1", [plan("essential", [price("monthly", 2900), price("yearly", 27900)]), plan("business", [price("monthly", 7900)]), plan("enterprise", [price("monthly", 19900)], "on_request")]);
  fail = false;
  reads = 0;
  loader = async () => { this.reads++; if (this.fail) throw new Error("db caída"); return this.doc; };
}

describe("PriceRef: identificadores estables", () => {
  it("solo se acepta plan por clave y periodicidad conocida; nada de importes ni texto", () => {
    expect(parsePriceRef({ v: 1, plan: "essential", tariff: "monthly" })).toEqual({ v: 1, plan: "essential", tariff: "monthly" });
    expect(parsePriceRef({ v: 1, plan: "essential", tariff: "yearly", price: "1 €" })).toEqual({ v: 1, plan: "essential", tariff: "yearly" });
    for (const bad of [null, "x", {}, { v: 2, plan: "a", tariff: "monthly" }, { v: 1, plan: "A B", tariff: "monthly" }, { v: 1, plan: "a", tariff: "weekly" }, { v: 1, plan: "", tariff: "yearly" }]) expect(parsePriceRef(bad)).toBeNull();
    expect(tariffKey("essential", "yearly")).toBe("essential:yearly");
  });
});

describe("resolvePriceRef: retirada ≠ fallo técnico", () => {
  const ref = (plan: string, tariff: "monthly" | "yearly") => ({ v: 1, plan, tariff });
  it("disponible, a petición y retirada (plan o tarifa) con el catálogo sano", async () => {
    const db = new Db();
    const a = new PlanCatalogAuthority(db.loader);
    expect(await resolvePriceRef(ref("essential", "yearly"), () => a.read())).toMatchObject({ state: "available", canContract: true, amountCents: 27900, period: "year", tariffKey: "essential:yearly", catalogVersion: "v1" });
    expect(await resolvePriceRef(ref("enterprise", "monthly"), () => a.read())).toMatchObject({ state: "on_request", canContract: false });
    expect(await resolvePriceRef(ref("business", "yearly"), () => a.read())).toMatchObject({ state: "retired", canContract: false }); // el plan existe, esa tarifa no
    expect(await resolvePriceRef(ref("desaparecido", "monthly"), () => a.read())).toMatchObject({ state: "retired", canContract: false });
  });
  it("un fallo técnico al leer es «unavailable», NUNCA «retired», y se recupera solo al volver la base", async () => {
    const db = new Db();
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 0 });
    db.fail = true;
    const s = await resolvePriceRef(ref("essential", "monthly"), () => a.read());
    expect(s).toMatchObject({ state: "unavailable", reason: "catalog_error", canContract: false });
    db.fail = false;
    expect((await resolvePriceRef(ref("essential", "monthly"), () => a.read())).state).toBe("available");
  });
  it("datos publicados no válidos para esa tarifa: «unavailable / invalid_price» (defecto de datos, no retirada)", async () => {
    const db = new Db();
    db.doc = site("v2", [plan("essential", [price("monthly", 2900), price("yearly", -5)])]);
    const a = new PlanCatalogAuthority(db.loader);
    expect(await resolvePriceRef(ref("essential", "yearly"), () => a.read())).toMatchObject({ state: "unavailable", reason: "invalid_price" });
    expect((await resolvePriceRef(ref("essential", "monthly"), () => a.read())).state).toBe("available");
  });
  it("referencia ilegible: unavailable / invalid_ref, jamás un precio", async () => {
    const a = new PlanCatalogAuthority(new Db().loader);
    expect(await resolvePriceRef({ plan: "x" }, () => a.read())).toMatchObject({ state: "unavailable", reason: "invalid_ref", canContract: false });
  });
});

describe("priceView: compatibilidad y regla «enlazado nunca muestra texto manual»", () => {
  const manual = { price: "29 €", period: "/mes", note: "IVA no incluido" };
  const avail: PriceState = { state: "available", canContract: true, plan: "essential", tariff: "monthly", tariffKey: "essential:monthly", period: "month", amountCents: 2900, currency: "EUR", tax: { treatment: "excluded", rateBp: 2100 }, catalogVersion: "v1" };
  const ref = { v: 1 as const, plan: "essential", tariff: "monthly" as const };
  it("sin referencia: exactamente el texto manual y contratar como hoy", () => {
    expect(priceView(manual, null, null)).toMatchObject({ mode: "manual", text: "29 €", periodText: "/mes", taxNote: "IVA no incluido", contract: "enabled" });
  });
  it("con referencia disponible: importe del catálogo con formato del idioma; el manual se ignora aunque difiera", () => {
    const es = priceView({ price: "1 €" }, ref, avail, "es");
    expect(es).toMatchObject({ mode: "catalog", periodText: "/mes", taxNote: "IVA no incluido", contract: "enabled" });
    expect(es.text).toMatch(/29/);
    expect(es.text).not.toMatch(/\b1\b/);
    expect(priceView(manual, ref, { ...avail, period: "year", amountCents: 27950 }, "de")).toMatchObject({ periodText: "/Jahr", taxNote: "zzgl. MwSt." });
    expect(priceView(manual, ref, { ...avail, period: "year", amountCents: 27950 }, "de").text).toMatch(/279,50/);
  });
  it("retirada, indisponible, sin resolver, a petición y no vendible online: sin precio manual y sin contratar", () => {
    const base = { plan: "essential", tariff: "monthly" as const, tariffKey: "essential:monthly" };
    const states: Array<PriceState | null> = [
      { ...base, state: "retired", canContract: false },
      { state: "unavailable", canContract: false, reason: "catalog_error" },
      { ...base, state: "coming_soon", canContract: false },
      { ...base, state: "in_preparation", canContract: false },
      { ...base, state: "on_request", canContract: false },
      null,
    ];
    for (const s of states) {
      const v = priceView(manual, ref, s);
      expect(v.text, String(s?.state)).toBeNull();
      expect(v.periodText).toBeNull();
      expect(v.taxNote).toBeNull();
      expect(v.contract).toBe("disabled");
    }
    expect(priceView(manual, ref, states[4]).mode).toBe("consult");
  });
});

describe("fuente «catalogo-planes»: concesiones, aislamiento, invalidación, réplicas", () => {
  const setup = async () => {
    const db = new Db();
    const auth = new PlanCatalogAuthority(db.loader, { ttlMs: 60_000 });
    const store = new MemoryDataGrantStore();
    const svc = new DataGrantService(store);
    const audits: AccessAudit[] = [];
    const reg = new DataSourceRegistry(store, (a) => audits.push(a)).register(new PlanCatalogSource(auth));
    return { db, auth, svc, reg, audits };
  };
  const ctx = (tenantId: string) => ({ tenantId, draft: false });

  it("sin concesión: denegado (cerrado por defecto) y auditado; la empresa no se concede a sí misma", async () => {
    const { reg, audits } = await setup();
    await expect(reg.read(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
    expect(audits.at(-1)).toMatchObject({ allowed: false, reason: "no_grant", items: 0 });
    expect(await reg.describeFor("acme")).toEqual([]);
  });
  it("con concesión: solo campos públicos de la tarifa; las condiciones del plan solo si la concesión las nombra; internos jamás", async () => {
    const { reg, svc } = await setup();
    await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "web de Acme" });
    const tarifas = await reg.read(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas");
    expect(tarifas.map((t) => t.key).sort()).toEqual(["business:monthly", "enterprise:monthly", "essential:monthly", "essential:yearly"]);
    expect(tarifas[0]).not.toHaveProperty("catalogVersion");
    const planes = await reg.read(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "planes");
    expect(planes[0]).not.toHaveProperty("limits");
    expect(planes[0]).not.toHaveProperty("includes");
    await svc.grant({ actor: "central", granteeId: "beta", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "planes", limits: { fields: ["name", "limits"] }, reason: "web de Beta con límites" });
    const beta = await reg.read(ctx("beta"), PLAN_CATALOG_SOURCE_KEY, "planes");
    expect(beta[0]).toMatchObject({ name: expect.any(String), limits: ["5 usuarios"] });
    expect(beta[0]).not.toHaveProperty("commercialStatus");
    // Beta solo tiene la colección «planes»
    await expect(reg.read(ctx("beta"), PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toBeInstanceOf(DataAccessError);
  });
  it("aislamiento: la concesión de una empresa no sirve a otra; revocarla corta el acceso; el máximo recorta", async () => {
    const { reg, svc } = await setup();
    const g = await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "tarifas", limits: { maxItems: 2 }, reason: "web de Acme" });
    expect((await reg.read(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas")).length).toBe(2);
    await expect(reg.read(ctx("otra"), PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
    await svc.revoke(g.id, "central", "fin del acuerdo");
    await expect(reg.read(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
  });
  it("nunca borradores: la vista previa no está soportada", async () => {
    const { reg, svc } = await setup();
    await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "web de Acme" });
    await expect(reg.read({ tenantId: "acme", draft: true }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "draft_not_supported" });
  });
  it("invalidación: la caché tolerante sirve lo viejo hasta invalidar; contratar relee siempre y rechaza lo retirado", async () => {
    const { db, auth, svc, reg } = await setup();
    await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "web de Acme" });
    expect((await reg.readOne(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas", "business:monthly"))?.amountCents).toBe(7900);
    db.doc = site("v2", [plan("essential", [price("monthly", 3100)])]); // se retira business y sube essential
    expect((await reg.readOne(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas", "business:monthly"))?.amountCents).toBe(7900); // caché
    expect((await resolvePriceRef({ v: 1, plan: "business", tariff: "monthly" }, () => auth.read())).state).toBe("available");
    await expect(auth.tariffForContract("business", "monthly")).rejects.toBeInstanceOf(TariffError); // contratar no se fía de la caché
    auth.invalidate();
    expect(await reg.readOne(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas", "business:monthly")).toBeNull();
    expect((await resolvePriceRef({ v: 1, plan: "business", tariff: "monthly" }, () => auth.read())).state).toBe("retired");
    expect((await reg.readOne(ctx("acme"), PLAN_CATALOG_SOURCE_KEY, "tarifas", "essential:monthly"))?.amountCents).toBe(3100);
  });
  it("dos réplicas y reinicio dan la misma verdad (la base); tras reiniciar una retirada es «retired» sin memoria previa", async () => {
    const { db } = await setup();
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 60_000 });
    const b = new PlanCatalogAuthority(db.loader, { ttlMs: 60_000 });
    db.doc = site("v9", [plan("essential", [price("monthly", 2900)])]);
    const reiniciada = new PlanCatalogAuthority(db.loader);
    for (const r of [a, b, reiniciada]) expect((await resolvePriceRef({ v: 1, plan: "business", tariff: "monthly" }, () => r.fresh())).state).toBe("retired");
  });
  it("el descriptor autorizable NO existe todavía: la lista permitida sigue vacía y la fuente solo se describe como provisional", async () => {
    expect(SOURCE_DESCRIPTORS).toEqual([]);
    const d = describeSource(new PlanCatalogSource(new PlanCatalogAuthority(new Db().loader)));
    expect(d.status).toBe("provisional");
    expect(d.key).toBe("catalogo-planes");
  });
});

describe("TTL acotado: nunca un precio obsoleto más allá del TTL; revocaciones inmediatas", () => {
  it("dentro del TTL sirve la caché (ventana máxima conocida); pasado el TTL con la base caída es «unavailable», no el precio viejo", async () => {
    const db = new Db();
    let now = 0;
    const a = new PlanCatalogAuthority(db.loader, { ttlMs: 30_000, now: () => now });
    expect((await resolvePriceRef({ v: 1, plan: "essential", tariff: "monthly" }, () => a.read())).state).toBe("available");
    db.fail = true;
    now = 29_999;
    expect((await resolvePriceRef({ v: 1, plan: "essential", tariff: "monthly" }, () => a.read())).state).toBe("available");
    now = 30_001;
    expect(await resolvePriceRef({ v: 1, plan: "essential", tariff: "monthly" }, () => a.read())).toMatchObject({ state: "unavailable", reason: "catalog_error" });
  });
  it("revocar una concesión corta el acceso en la lectura siguiente aunque el catálogo esté en caché (la concesión no se cachea)", async () => {
    const db = new Db();
    const auth = new PlanCatalogAuthority(db.loader, { ttlMs: 600_000 });
    const store = new MemoryDataGrantStore();
    const svc = new DataGrantService(store);
    const reg = new DataSourceRegistry(store).register(new PlanCatalogSource(auth));
    const g = await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "tarifas", limits: { maxItems: 50 }, reason: "web de Acme" });
    expect((await reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).length).toBeGreaterThan(0);
    await svc.revoke(g.id, "central", "fin del acuerdo");
    await expect(reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
  });
  it("una concesión con vencimiento deja de valer sola al vencer (mínimo privilegio)", async () => {
    const db = new Db();
    const store = new MemoryDataGrantStore();
    let now = 1_000;
    const svc = new DataGrantService(store, () => now);
    const reg = new DataSourceRegistry(store, () => {}, () => now).register(new PlanCatalogSource(new PlanCatalogAuthority(db.loader)));
    await svc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "tarifas", endsAt: 5_000, reason: "piloto de 4 segundos" });
    expect((await reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).length).toBeGreaterThan(0);
    now = 5_001;
    await expect(reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
  });
});

describe("EUR hoy y moneda extensible por lista explícita; textos de estado configurables", () => {
  const doc = site("v1", [plan("essential", [price("monthly", 2900), price("yearly", 27900, { currency: "USD" })])]);
  it("por defecto solo EUR (USD se rechaza); con lista explícita de monedas se admite y se formatea con su moneda", () => {
    expect(projectPlans(doc).rejected.some((r) => r.priceKind === "yearly" && /moneda/.test(r.reason))).toBe(true);
    const ext = projectPlans(doc, { currencies: ["EUR", "USD"] });
    expect(ext.plans[0].prices.map((p) => p.currency).sort()).toEqual(["EUR", "USD"]);
    const state: PriceState = { state: "available", canContract: true, plan: "essential", tariff: "yearly", tariffKey: "essential:yearly", period: "year", amountCents: 27900, currency: "USD", tax: { treatment: "excluded", rateBp: 0 } };
    expect(priceView({}, { v: 1, plan: "essential", tariff: "yearly" }, state, "en").text).toMatch(/\$279/);
  });
  it("avisos por defecto en es/de/en y sustituibles por la empresa; retirada/indisponible sin aviso salvo texto propio; nunca HTML", () => {
    const ref = { v: 1 as const, plan: "essential", tariff: "monthly" as const };
    const base = { plan: "essential", tariff: "monthly" as const, tariffKey: "essential:monthly" };
    const onReq: PriceState = { ...base, state: "on_request", canContract: false };
    expect(priceView({}, ref, onReq, "es").message).toBe("Consultar");
    expect(priceView({}, ref, onReq, "de").message).toBe("Auf Anfrage");
    expect(priceView({}, ref, onReq, "es", { on_request: "Habla con ventas" }).message).toBe("Habla con ventas");
    expect(priceView({}, ref, { ...base, state: "retired", canContract: false }, "es").message).toBeNull();
    expect(priceView({}, ref, { ...base, state: "retired", canContract: false }, "es", { retired: "<b>Ya no disponible</b>" }).message).toBe("bYa no disponible/b");
    expect(priceView({ price: "29 €" }, ref, { ...base, state: "retired", canContract: false }, "es", {}).text).toBeNull();
  });
});
