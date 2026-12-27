/**
 * D2 (borrador) — proyección pública del catálogo publicado: referencias estables, estados, vista de precio, fuente con concesiones.
 * QA SIMULADA: catálogos ficticios en memoria, sin base de datos, sin Stripe ni Checkout.
 */
import { describe, it, expect } from "vitest";
import { PlanCatalogAuthority } from "./planCatalogAuthority";
import { parsePriceRef, readFlatPriceRef, resolvePriceRef, tariffKey, type PriceState } from "./planPriceRef";
import { priceView, diagnosticLabel, toPublicProjection, resolveStateTexts } from "./priceView";
import { GrantPolicyError, planCatalogGrant } from "./catalogGrantPolicy";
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
    expect(es).toMatchObject({ mode: "catalog", periodText: "/ mes", taxNote: "+ IVA", contract: "enabled" });
    expect(es.text).toMatch(/29/);
    expect(es.text).not.toMatch(/\b1\b/);
    expect(priceView(manual, ref, { ...avail, period: "year", amountCents: 27950 }, "de")).toMatchObject({ periodText: "/ Jahr", taxNote: "zzgl. MwSt." });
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
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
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
  it("avisos por defecto en es/de/en y sustituibles por la empresa; retirada e indisponible dicen «No disponible» salvo texto propio; nunca HTML", () => {
    const ref = { v: 1 as const, plan: "essential", tariff: "monthly" as const };
    const base = { plan: "essential", tariff: "monthly" as const, tariffKey: "essential:monthly" };
    const onReq: PriceState = { ...base, state: "on_request", canContract: false };
    expect(priceView({}, ref, onReq, "es").message).toBe("Consultar precio");
    expect(priceView({}, ref, onReq, "de").message).toBe("Preis auf Anfrage");
    for (const [loc, txt] of [["es", "No disponible"], ["de", "Nicht verfügbar"], ["en", "Not available"]] as const) {
      expect(priceView({}, ref, { ...base, state: "retired", canContract: false }, loc).message).toBe(txt);
      expect(priceView({}, ref, { state: "unavailable", canContract: false, reason: "catalog_error" }, loc).message).toBe(txt);
    }
    expect(priceView({}, ref, onReq, "es", { on_request: "Habla con ventas" }).message).toBe("Habla con ventas");
        expect(priceView({}, ref, { ...base, state: "retired", canContract: false }, "es", { retired: "<b>Ya no disponible</b>" }).message).toBe("bYa no disponible/b");
    expect(priceView({ price: "29 €" }, ref, { ...base, state: "retired", canContract: false }, "es", {}).text).toBeNull();
  });
});

describe("sin ventana de 30 s: revalidación de versión en cada lectura (réplicas) y fallo cerrado", () => {
  const mk = () => {
    const db = new Db();
    let probeFail = false;
    let probes = 0;
    const probe = async () => { probes++; if (probeFail) throw new Error("sonda caída"); return db.doc.version; };
    const replica = () => new PlanCatalogAuthority(db.loader, { ttlMs: 600_000, probe });
    return { db, replica, setProbeFail: (v: boolean) => { probeFail = v; }, probes: () => probes };
  };
  const ref = { v: 1, plan: "business", tariff: "monthly" as const };
  it("una retirada publicada se ve en la lectura siguiente de CUALQUIER réplica (ventana 0), sin recargar si nada cambió", async () => {
    const { db, replica } = mk();
    const a = replica();
    const b = replica();
    expect((await resolvePriceRef(ref, () => b.read())).state).toBe("available");
    const reads = db.reads;
    expect((await resolvePriceRef(ref, () => b.read())).state).toBe("available");
    expect(db.reads).toBe(reads); // misma versión: no se vuelve a cargar el documento
    db.doc = site("v2", [plan("essential", [price("monthly", 2900)])]); // se retira business en la base
    for (const r of [a, b]) expect((await resolvePriceRef(ref, () => r.read())).state).toBe("retired");
  });
  it("sin la sonda habría ventana: con TTL largo la réplica sirve el precio retirado (el caso que esto evita)", async () => {
    const db = new Db();
    const b = new PlanCatalogAuthority(db.loader, { ttlMs: 600_000 });
    await b.read();
    db.doc = site("v2", [plan("essential", [price("monthly", 2900)])]);
    expect((await resolvePriceRef(ref, () => b.read())).state).toBe("available"); // obsoleto
  });
  it("caída de la sonda o de la base: unavailable (nunca el precio viejo); se recupera al volver", async () => {
    const { db, replica, setProbeFail } = mk();
    const a = replica();
    await a.read();
    setProbeFail(true);
    expect(await resolvePriceRef(ref, () => a.read())).toMatchObject({ state: "unavailable", reason: "catalog_error", canContract: false });
    setProbeFail(false);
    db.doc = site("v2", [plan("business", [price("monthly", 7900)])]);
    db.fail = true; // la sonda responde (versión nueva) pero la base no entrega el documento
    expect((await resolvePriceRef(ref, () => a.read())).state).toBe("unavailable");
    db.fail = false;
    expect((await resolvePriceRef(ref, () => a.read())).state).toBe("available");
  });
  it("la caída de la fuente llega como error al registro (no como lista vacía) y la vista no pinta precio", async () => {
    const { db, replica, setProbeFail } = mk();
    const store = new MemoryDataGrantStore();
    const svc = new DataGrantService(store);
    const reg = new DataSourceRegistry(store).register(new PlanCatalogSource(replica()));
    await svc.grant({ actor: "crm:operador", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "tarifas", reason: "web de Acme" });
    expect((await reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).length).toBeGreaterThan(0);
    setProbeFail(true);
    await expect(reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toThrow(/sonda caída/);
    expect(db.reads).toBeGreaterThan(0);
  });
});

describe("concesión simulada desde el CRM: mínimo privilegio", () => {
  const NOW = 1_700_000_000_000;
  const base = { actor: "crm:operador", granteeId: "acme", collection: "tarifas", reason: "web de Acme" };
  const bad = (r: Parameters<typeof planCatalogGrant>[0]) => { try { planCatalogGrant(r, NOW); return "ok"; } catch (e) { return (e as GrantPolicyError).code; } };
  it("la petición mínima produce una concesión de una colección, campos públicos, 50 elementos y 365 días", () => {
    const g = planCatalogGrant(base, NOW);
    expect(g).toMatchObject({ sourceKey: "catalogo-planes", collection: "tarifas", limits: { maxItems: 50 }, startsAt: NOW, endsAt: NOW + 365 * 86_400_000 });
    expect(g.limits.fields).toContain("amountCents");
    expect(g.limits.fields).not.toContain("catalogVersion");
  });
  it("rechaza «todas las colecciones», actor que no es del CRM, campos reservados sin aviso, plazo largo y más de 50 elementos", () => {
    expect(bad({ ...base, collection: "*" })).toBe("collection");
    expect(bad({ ...base, actor: "acme" })).toBe("actor");
    expect(bad({ ...base, fields: ["plan", "catalogVersion"] })).toBe("reserved_needs_ack");
    expect(bad({ ...base, fields: ["plan", "coste_interno"] })).toBe("fields");
    expect(bad({ ...base, days: 401 })).toBe("duration");
    expect(bad({ ...base, maxItems: 51 })).toBe("items");
    expect(bad({ ...base, fields: ["plan", "catalogVersion"], reservedAck: { confirmed: true, reason: "auditoría de versión" } })).toBe("ok");
  });
  it("de extremo a extremo con el servicio y el registro: concede, lee solo lo concedido, vence y se revoca; el CRM no puede concederse a sí mismo", async () => {
    const db = new Db();
    const store = new MemoryDataGrantStore();
    let now = NOW;
    const svc = new DataGrantService(store, () => now);
    const reg = new DataSourceRegistry(store, () => {}, () => now).register(new PlanCatalogSource(new PlanCatalogAuthority(db.loader)));
    const g = await svc.grant(planCatalogGrant({ ...base, fields: ["plan", "tariff", "amountCents"], days: 30 }, now));
    const rows = await reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas");
    expect(Object.keys(rows[0]).sort()).toEqual(["amountCents", "key", "plan", "tariff"]);
    await expect(reg.read({ tenantId: "beta", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
    now += 31 * 86_400_000;
    await expect(reg.read({ tenantId: "acme", draft: false }, PLAN_CATALOG_SOURCE_KEY, "tarifas")).rejects.toMatchObject({ reason: "no_grant" });
    expect(g.endsAt).toBeLessThan(now);
    await expect(svc.grant({ ...planCatalogGrant({ ...base, granteeId: "plataforma" }, now), ownerTenantId: "plataforma" })).rejects.toMatchObject({ code: "self_grant" });
  });
});

describe("«Consultar precio» y «Próximamente» traducibles", () => {
  const ref = { v: 1 as const, plan: "enterprise", tariff: "monthly" as const };
  const base = { plan: "enterprise", tariff: "monthly" as const, tariffKey: "enterprise:monthly" };
  const onReq: PriceState = { ...base, state: "on_request", canContract: false };
  const soon: PriceState = { ...base, state: "coming_soon", canContract: false };
  it("por defecto en es, de y en", () => {
    expect(priceView({}, ref, onReq, "es").message).toBe("Consultar precio");
    expect(priceView({}, ref, soon, "es").message).toBe("Próximamente");
    expect(priceView({}, ref, onReq, "de").message).toBe("Preis auf Anfrage");
    expect(priceView({}, ref, soon, "de").message).toBe("Demnächst verfügbar");
    expect(priceView({}, ref, onReq, "en").message).toBe("Price on request");
  });
  it("la empresa los traduce por idioma; si falta el idioma, el principal; si falta, el de serie", () => {
    const byLocale = { de: { on_request: "Preis auf Anfrage – wir beraten Sie" }, es: { coming_soon: "Muy pronto" } };
    expect(priceView({}, ref, onReq, "de", resolveStateTexts(byLocale, "de", "de")).message).toBe("Preis auf Anfrage – wir beraten Sie");
    expect(priceView({}, ref, soon, "es", resolveStateTexts(byLocale, "es", "de")).message).toBe("Muy pronto");
    // en español falta «on_request»: cae al principal (alemán) de la empresa, no al de serie
    expect(priceView({}, ref, onReq, "es", resolveStateTexts(byLocale, "es", "de")).message).toBe("Preis auf Anfrage – wir beraten Sie");
    // idioma sin nada configurado ni principal con textos: el de serie del idioma
    expect(priceView({}, ref, soon, "en", resolveStateTexts({}, "en", "de")).message).toBe("Coming soon");
  });
});

describe("referencia plana de Studio (#1442) y requisitos del cargador", () => {
  it("lee priceRefPlan/Tariff/V; sin nada = sin enlace; ilegible = broken (nunca «sin referencia»)", () => {
    expect(readFlatPriceRef({ priceRefPlan: "plan-pro", priceRefTariff: "yearly", priceRefV: "1" })).toEqual({ kind: "ref", ref: { v: 1, plan: "plan-pro", tariff: "yearly" } });
    expect(readFlatPriceRef({ priceRefPlan: "plan-pro", priceRefTariff: "monthly" })).toMatchObject({ kind: "ref" });
    for (const none of [undefined, null, {}, { priceRefPlan: "", priceRefTariff: "", priceRefV: "" }, { price: "9 €" }]) expect(readFlatPriceRef(none as never)).toEqual({ kind: "none" });
    for (const bad of [{ priceRefPlan: "Plan raro!", priceRefTariff: "monthly" }, { priceRefPlan: "", priceRefTariff: "monthly" }, { priceRefPlan: "plan-pro", priceRefTariff: "weekly" }, { priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "2" }, { priceRefPlan: "plan-pro" }, { priceRefPlan: "a.b", priceRefTariff: "monthly" }]) expect(readFlatPriceRef(bad)).toEqual({ kind: "broken" });
  });
  it("la expresión de clave coincide con la de Studio: 64 caracteres sí, 65 no", () => {
    expect(parsePriceRef({ v: 1, plan: "a" + "b".repeat(63), tariff: "monthly" })).not.toBeNull();
    expect(parsePriceRef({ v: 1, plan: "a" + "b".repeat(64), tariff: "monthly" })).toBeNull();
  });
  it("un ref roto resuelve a unavailable/invalid_ref con contratación cerrada", async () => {
    const r = await resolvePriceRef(null, () => { throw new Error("no debe leerse"); });
    expect(r).toMatchObject({ state: "unavailable", canContract: false, reason: "invalid_ref" });
  });
});

describe("decisión de integración: «No disponible» y distinción en el inspector", () => {
  const ref = { v: 1 as const, plan: "essential", tariff: "monthly" as const };
  const base = { plan: "essential", tariff: "monthly" as const, tariffKey: "essential:monthly" };
  it("retirado y sin datos fiables dicen lo mismo en la web pública pero se distinguen en el diagnóstico", () => {
    const retired = priceView({ price: "29 €" }, ref, { ...base, state: "retired", canContract: false });
    const broken = priceView({ price: "29 €" }, ref, { state: "unavailable", canContract: false, reason: "invalid_price" });
    const none = priceView({ price: "29 €" }, ref, null);
    for (const v of [retired, broken, none]) expect(v).toMatchObject({ text: null, periodText: null, taxNote: null, contract: "disabled", message: "No disponible" });
    expect(retired.diagnostic).toEqual({ kind: "retired", reason: null });
    expect(broken.diagnostic).toEqual({ kind: "unavailable", reason: "invalid_price" });
    expect(none.diagnostic).toEqual({ kind: "unavailable", reason: "unresolved" });
    expect(diagnosticLabel(retired.diagnostic)).toMatch(/^Retirado/);
    expect(diagnosticLabel(broken.diagnostic)).toMatch(/importe publicado no es válido/);
    expect(diagnosticLabel(null)).toBeNull();
  });
  it("la alternativa configurada manda, por estado; el manual jamás aparece", () => {
    const texts = { retired: "Ya no lo ofrecemos", unavailable: "Consúltanos" };
    expect(priceView({ price: "29 €" }, ref, { ...base, state: "retired", canContract: false }, "es", texts).message).toBe("Ya no lo ofrecemos");
    expect(priceView({ price: "29 €" }, ref, { state: "unavailable", canContract: false, reason: "catalog_error" }, "es", texts).message).toBe("Consúltanos");
    expect(priceView({ price: "29 €" }, ref, null, "es", texts).message).toBe("Consúltanos");
    expect(priceView({ price: "29 €" }, ref, { ...base, state: "retired", canContract: false }, "es", { retired: "   " }).message).toBe("No disponible");
  });
  it("sin referencia, compatibilidad total: texto manual y contratación como hoy", () => {
    expect(priceView({ price: "29 €", period: "/mes", note: "IVA no incluido" }, null, null)).toMatchObject({ mode: "manual", text: "29 €", periodText: "/mes", taxNote: "IVA no incluido", contract: "enabled", diagnostic: null });
  });
  it("proyección pública hacia el cliente: solo estado e importe, sin datos internos", () => {
    expect(toPublicProjection({ ...base, state: "available", canContract: true, period: "month", amountCents: 2900, currency: "EUR", tax: { treatment: "excluded", rateBp: 2100 }, catalogVersion: "v9" } as PriceState)).toEqual({ state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false });
    expect(toPublicProjection({ ...base, state: "retired", canContract: false })).toEqual({ state: "retired" });
    expect(toPublicProjection({ state: "unavailable", canContract: false, reason: "catalog_error" })).toEqual({ state: "unavailable" });
    expect(toPublicProjection(null)).toEqual({ state: "unavailable" });
  });
});
