/**
 * CAP-09 — pruebas de oro del motor (c01–c10) y negativos. Catálogo SINTÉTICO (ver quoteCatalog.fixture.ts) proyectado con la proyección
 * real y cotizado con el motor puro: así se prueba la cadena completa catálogo → proyección → motor. Sin red, sin base de datos.
 */
import { describe, expect, it } from "vitest";
import { computeQuote, type QuoteInput } from "../../shared/studio/quoteEngine";
import { parseQuoteCatalog, type QuoteCatalogView } from "../../shared/studio/quoteCatalogView";
import { projectQuoteCatalog } from "./quoteCatalogProjection";
import { prod, synthProducts, synthSite } from "./quoteCatalog.fixture";

const view = (products = synthProducts()): QuoteCatalogView => projectQuoteCatalog(synthSite(products));
const q = (input: QuoteInput, products = synthProducts()) => computeQuote(view(products), input);
const without = (...keys: string[]) => synthProducts().filter((p) => !keys.includes(p.key));

describe("pruebas de oro c01–c10 (estructura de los casos publicados)", () => {
  it("c01 Essential mensual: 29 €, IVA 6,09 €, contratable directamente", () => {
    const r = q({ plan: "essential", interval: "month" });
    expect(r).toMatchObject({ available: true, ok: true, errors: [] });
    expect(r.totals).toMatchObject({ monthlyCents: 2900, yearlyCents: 0, monthlyTaxCents: 609, yearlyTaxCents: 0, taxRateBp: 2100 });
    expect(r.contracting.state).toBe("self_service");
    expect(r.contracting.links).toEqual({ contract: "/contratacion?plan=essential&periodo=mensual", request: "/contratacion?plan=essential&periodo=mensual&solicitud=presupuesto" });
    expect(r.savings.planYearlyCents).toBeNull();
  });
  it("c02 Essential anual: 279 €, IVA 58,59 €, ahorro 69 € frente a 12 mensualidades", () => {
    const r = q({ plan: "essential", interval: "year" });
    expect(r.totals).toMatchObject({ monthlyCents: 0, yearlyCents: 27900, yearlyTaxCents: 5859, annualizedCents: 27900 });
    expect(r.savings.planYearlyCents).toBe(6900);
    expect(r.contracting.links.contract).toBe("/contratacion?plan=essential&periodo=anual");
  });
  it("c03 Business mensual: 79 €, IVA 16,59 €", () => {
    expect(q({ plan: "business", interval: "month" }).totals).toMatchObject({ monthlyCents: 7900, monthlyTaxCents: 1659 });
  });
  it("c04 Business anual: 759 €, IVA 159,39 €, ahorro 189 €", () => {
    const r = q({ plan: "business", interval: "year" });
    expect(r.totals).toMatchObject({ yearlyCents: 75900, yearlyTaxCents: 15939 });
    expect(r.savings.planYearlyCents).toBe(18900);
  });
  it("c05 Enterprise: «desde» 199 €/mes, sedes por contrato, asesoramiento, nunca contratable directamente", () => {
    const r = q({ plan: "enterprise", interval: "month" });
    expect(r.totals).toMatchObject({ monthlyCents: 19900, monthlyTaxCents: 4179 });
    expect(r.plan).toMatchObject({ fromPrice: true, assisted: true });
    expect(r.warnings).toContain("Sedes: en Enterprise se fija por contrato");
    expect(r.contracting.state).toBe("request");
    expect(r.contracting.links.contract).toBeNull();
    expect(r.contracting.links.request).toBe("/contratacion?plan=enterprise&periodo=mensual&solicitud=presupuesto");
  });
  it("c05 bis: Enterprise con cualquier cantidad de usuarios o almacenamiento solo avisa, no calcula ampliaciones", () => {
    const r = q({ plan: "enterprise", interval: "month", users: 5000, storageGb: 900 });
    expect(r.totals?.monthlyCents).toBe(19900);
    expect(r.warnings).toEqual(expect.arrayContaining(["Usuarios: en Enterprise se fija por contrato", "Almacenamiento: en Enterprise se fija por contrato"]));
  });
  it("c06 Essential + connect-tax: 29 + 19 = 48 €, IVA 10,08 €, contratable directamente", () => {
    const r = q({ plan: "essential", interval: "month", items: [{ key: "connect-tax" }] });
    expect(r.totals).toMatchObject({ monthlyCents: 4800, monthlyTaxCents: 1008 });
    expect(r.contracting.state).toBe("self_service");
  });
  it("c07 Business + paquete Finance: 79 + 45 = 124 €, ahorro de paquete 12 €, bajo solicitud", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "connect-pack-finance" }] });
    expect(r.totals).toMatchObject({ monthlyCents: 12400, monthlyTaxCents: 2604 });
    expect(r.savings.bundles).toEqual([{ bundle: "connect-pack-finance", listCents: 5700, bundleCents: 4500, savingCents: 1200 }]);
    expect(r.contracting.state).toBe("request");
  });
  it("c08 Business anual + Hotel Net completo: plan anual 759 €, paquete mensual 119 € (sin tarifa anual), ahorro de paquete 27 €", () => {
    const r = q({ plan: "business", interval: "year", items: [{ key: "hotel-net-complete" }] });
    expect(r.totals).toMatchObject({ yearlyCents: 75900, monthlyCents: 11900, yearlyTaxCents: 15939, monthlyTaxCents: 2499, annualizedCents: 75900 + 12 * 11900, annualizedTaxCents: 15939 + 12 * 2499 });
    expect(r.lines.find((l) => l.key === "hotel-net-complete")).toMatchObject({ interval: "month", note: "Sin tarifa anual: se factura mensualmente" });
    expect(r.savings.bundles[0].savingCents).toBe(2700);
    expect(r.savings.planYearlyCents).toBe(18900);
    expect(r.contracting.state).toBe("request");
  });
  it("c09 Essential + Restaurant Net completo: 29 + 59 = 88 €, IVA 18,48 €, ahorro 18 €", () => {
    const r = q({ plan: "essential", interval: "month", items: [{ key: "restaurant-net-complete" }] });
    expect(r.totals).toMatchObject({ monthlyCents: 8800, monthlyTaxCents: 1848 });
    expect(r.savings.bundles[0].savingCents).toBe(1800);
    expect(r.contracting.state).toBe("request");
  });
  it("c10 Business + extra de firma: 79 + 15 = 94 €, IVA 19,74 €, contratable directamente", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "extra-contracts-esign" }] });
    expect(r.totals).toMatchObject({ monthlyCents: 9400, monthlyTaxCents: 1974 });
    expect(r.contracting.state).toBe("self_service");
  });
  it("el IVA sale del catálogo, no de una constante: con otro tipo, otro importe", () => {
    const other = synthProducts().map((p) => ({ ...p, prices: p.prices.map((x) => ({ ...x, taxRateBp: 1000 })) }));
    expect(q({ plan: "essential", interval: "month" }, other).totals).toMatchObject({ taxRateBp: 1000, monthlyTaxCents: 290 });
  });
});

describe("cuotas, ampliaciones y paquetes", () => {
  it("dentro de la cuota no se cobra; por encima, ampliaciones redondeadas hacia arriba", () => {
    const within = q({ plan: "essential", interval: "month", users: 3, storageGb: 5 });
    expect(within.totals?.monthlyCents).toBe(2900);
    expect(within.lines.filter((l) => l.status === "included_in_plan").map((l) => l.key)).toEqual(["cuota-users", "cuota-storage_gb"]);
    const over = q({ plan: "essential", interval: "month", users: 5, storageGb: 6 });
    expect(over.lines.find((l) => l.key === "addon-user-essential")).toMatchObject({ quantity: 2, amountCents: 1200, status: "charged" });
    expect(over.lines.find((l) => l.key === "addon-storage-10gb")).toMatchObject({ quantity: 1, amountCents: 500 });
    expect(over.totals?.monthlyCents).toBe(2900 + 1200 + 500);
    expect(q({ plan: "essential", interval: "month", storageGb: 5 + 21 }).lines.find((l) => l.key === "addon-storage-10gb")?.quantity).toBe(3);
  });
  it("sedes extra en Business; en Essential no hay ampliación: «elige un plan superior»", () => {
    expect(q({ plan: "business", interval: "month", sites: 7 }).totals?.monthlyCents).toBe(7900 + 2 * 1200);
    const r = q({ plan: "essential", interval: "month", sites: 2 });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toContain("elige un plan superior");
    expect(r.totals).toBeNull();
    expect(r.contracting).toMatchObject({ state: "not_available", links: { contract: null, request: null } });
  });
  it("el paquete bloquea sus componentes (no se cobran dos veces) y se avisa", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "hotel-net-pms" }, { key: "hotel-net-complete" }] });
    expect(r.lines.find((l) => l.key === "hotel-net-pms")).toMatchObject({ status: "included_in_bundle", amountCents: 0 });
    expect(r.lines.find((l) => l.key === "hotel-net-complete")?.status).toBe("bundle_adjusted");
    expect(r.totals?.monthlyCents).toBe(7900 + 11900);
    expect(r.warnings.join(" ")).toContain("no se cobra dos veces");
  });
  it("sugiere el paquete cuando 2 o más componentes elegidos cuestan más que él", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "hotel-net-pms" }, { key: "hotel-net-channel-manager" }, { key: "hotel-net-housekeeping" }] });
    expect(r.suggestions).toEqual([{ bundle: "hotel-net-complete", name: "hotel-net-complete", components: ["hotel-net-pms", "hotel-net-channel-manager", "hotel-net-housekeeping"], savingCents: 14600 - 11900 }]);
    expect(q({ plan: "business", interval: "month", items: [{ key: "hotel-net-pms" }] }).suggestions).toEqual([]);
  });
  it("dos paquetes con el mismo componente: error", () => {
    const products = [...synthProducts(), prod({ key: "hotel-net-dup", family: "net_bundle", prices: [{ kind: "monthly", amountCents: 9000 }], catalog: { scope: "site", bundleOf: ["hotel-net-pms"] } })];
    expect(q({ plan: "business", interval: "month", items: [{ key: "hotel-net-complete" }, { key: "hotel-net-dup" }] }, products).errors.join(" ")).toContain("incluyen el mismo producto");
  });
  it("producto por sede: la cantidad no puede pasar de las sedes; por empresa y sin unidad, solo 1; con unidad, sí", () => {
    expect(q({ plan: "business", interval: "month", sites: 2, items: [{ key: "hotel-net-pms", quantity: 3 }] }).errors.join(" ")).toContain("se activa en 3 sedes pero la configuración tiene 2");
    expect(q({ plan: "business", interval: "month", sites: 3, items: [{ key: "hotel-net-pms", quantity: 3 }] }).totals?.monthlyCents).toBe(7900 + 3 * 6900);
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-tax", quantity: 2 }] }).errors.join(" ")).toContain("se contrata por empresa");
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-integration", quantity: 4 }] }).totals?.monthlyCents).toBe(7900 + 3200);
  });
  it("dos plan/usuarios iguales dan exactamente el mismo resultado (determinista)", () => {
    const a = q({ plan: "business", interval: "year", users: 20, items: [{ key: "connect-tax" }] });
    expect(JSON.stringify(a)).toBe(JSON.stringify(q({ plan: "business", interval: "year", users: 20, items: [{ key: "connect-tax" }] })));
  });
});

describe("negativos: nunca un importe inventado", () => {
  it("dependencia incumplida: «X requiere Y»; cumplida por el paquete o por lo elegido: sin error", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "hotel-net-channel-manager" }] });
    expect(r.errors).toEqual(["«hotel-net-channel-manager» requiere «hotel-net-pms»"]);
    expect(r.totals).toBeNull();
    expect(q({ plan: "business", interval: "month", items: [{ key: "hotel-net-channel-manager" }, { key: "hotel-net-pms" }] }).ok).toBe(true);
    expect(q({ plan: "business", interval: "month", items: [{ key: "hotel-net-complete" }] }).ok).toBe(true);
  });
  it("rangos fuera de límite: usuarios, sedes, almacenamiento y cantidad", () => {
    for (const bad of [{ users: -1 }, { users: 100_001 }, { users: 1.5 }, { users: Number.NaN }, { sites: 0 }, { sites: 1001 }, { storageGb: -1 }, { storageGb: 100_001 }]) {
      const r = q({ plan: "business", interval: "month", ...bad } as QuoteInput);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      expect(r.totals).toBeNull();
    }
    for (const quantity of [0, 1001, 2.5, -3]) expect(q({ plan: "business", interval: "month", sites: 1000, items: [{ key: "connect-integration", quantity }] }).ok, String(quantity)).toBe(false);
    expect(q({ plan: "business", interval: "month", users: 100_000, sites: 1000, storageGb: 100_000 }).ok).toBe(true);
    expect(q({ plan: "business", interval: "month", users: 0, storageGb: 0 }).ok).toBe(true);
  });
  it("tarifa inexistente del plan (anual en Enterprise) o plan desconocido: no disponible, sin totales", () => {
    const e = q({ plan: "enterprise", interval: "year" });
    expect(e).toMatchObject({ available: false, reason: "tariff_missing", totals: null });
    expect(e.lines).toEqual([]);
    expect(q({ plan: "nope", interval: "month" })).toMatchObject({ available: false, reason: "plan_unavailable" });
    expect(q({ plan: "connect-tax", interval: "month" })).toMatchObject({ available: false });
    expect(q({ plan: "business", interval: "weekly" as never })).toMatchObject({ available: false });
  });
  it("ítem en coming_soon: bloquea la contratación y no se ofrece enlace", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "connect-future" }] });
    expect(r.contracting).toMatchObject({ state: "not_available", blocking: ["connect-future"], links: { contract: null, request: null } });
  });
  it("ítem planificado a nivel técnico también bloquea", () => {
    const products = [...synthProducts(), prod({ key: "connect-planned", family: "connect", technicalStatus: "planned", prices: [{ kind: "monthly", amountCents: 700 }] })];
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-planned" }] }, products).contracting.state).toBe("not_available");
  });
  it("ítem sin tarifa: «a presupuesto», importe 0 en el total y contratación bajo solicitud (no se inventa precio)", () => {
    const r = q({ plan: "business", interval: "month", items: [{ key: "service-domain" }] });
    expect(r.lines.find((l) => l.key === "service-domain")).toMatchObject({ status: "on_quote", unitCents: null, amountCents: 0 });
    expect(r.totals?.monthlyCents).toBe(7900);
    expect(r.contracting.state).toBe("request");
  });
  it("producto desconocido, repetido, plan en ítems o ampliación pedida a mano: error", () => {
    expect(q({ plan: "business", interval: "month", items: [{ key: "no-existe" }] }).ok).toBe(false);
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-tax" }, { key: "connect-tax" }] }).errors.join(" ")).toContain("repetido");
    expect(q({ plan: "business", interval: "month", items: [{ key: "essential" }] }).ok).toBe(false);
    expect(q({ plan: "business", interval: "month", items: [{ key: "addon-storage-10gb" }] }).ok).toBe(false);
  });
  it("incompatible con el plan: error", () => {
    const products = [...synthProducts(), prod({ key: "connect-academy", family: "connect", compatibleWith: ["business"], prices: [{ kind: "monthly", amountCents: 2000 }] })];
    expect(q({ plan: "essential", interval: "month", items: [{ key: "connect-academy" }] }, products).errors.join(" ")).toContain("no es compatible");
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-academy" }] }, products).ok).toBe(true);
  });
  it("referencia a paquete o dependencia inexistente: el producto afectado queda fuera y no se cotiza", () => {
    const products = [...synthProducts(), prod({ key: "ghost-bundle", family: "net_bundle", prices: [{ kind: "monthly", amountCents: 100 }], catalog: { bundleOf: ["no-existe"] } }), prod({ key: "ghost-dep", family: "connect", prices: [{ kind: "monthly", amountCents: 100 }], dependencies: ["no-existe"] })];
    const v = view(products);
    expect(v.items.map((i) => i.key)).not.toContain("ghost-bundle");
    expect(v.rejected.map((r) => r.key).sort()).toEqual(["ghost-bundle", "ghost-dep"]);
    for (const key of ["ghost-bundle", "ghost-dep"]) expect(q({ plan: "business", interval: "month", items: [{ key }] }, products).errors.join(" ")).toContain("no disponible");
    // En cascada: algo que dependía de lo descartado también queda fuera
    const chain = [...products, prod({ key: "needs-ghost", family: "connect", prices: [{ kind: "monthly", amountCents: 100 }], dependencies: ["ghost-dep"] })];
    expect(view(chain).items.map((i) => i.key)).not.toContain("needs-ghost");
  });
  it("plan que hereda de un plan inexistente queda fuera; sin ningún plan, el catálogo es no disponible", () => {
    const products = synthProducts().map((p) => (p.key === "business" ? { ...p, catalog: { ...p.catalog, inherits: "fantasma" } } : p));
    expect(q({ plan: "business", interval: "month" }, products)).toMatchObject({ available: false });
    const onlyAddons = synthProducts().filter((p) => p.family !== "core_plan");
    expect(() => view(onlyAddons)).toThrow();
  });
  it("tarifas ambiguas o con IVA incluido, moneda o IVA mezclados: sin precio, o no disponible; jamás se mezcla", () => {
    const dup = [...without("connect-tax"), prod({ key: "connect-tax", family: "connect", prices: [{ kind: "monthly", amountCents: 1900 }, { kind: "monthly", amountCents: 2500 }] })];
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-tax" }] }, dup).lines.find((l) => l.key === "connect-tax")?.status).toBe("on_quote");
    const incl = [...without("connect-tax"), prod({ key: "connect-tax", family: "connect", prices: [{ kind: "monthly", amountCents: 1900, taxIncluded: true }] })];
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-tax" }] }, incl).lines.find((l) => l.key === "connect-tax")?.status).toBe("on_quote");
    const usd = [...without("connect-tax"), prod({ key: "connect-tax", family: "connect", prices: [{ kind: "monthly", amountCents: 1900, currency: "USD" }] })];
    expect(q({ plan: "business", interval: "month", items: [{ key: "connect-tax" }] }, usd).lines.find((l) => l.key === "connect-tax")?.status).toBe("on_quote");
    const planIncl = synthProducts().map((p) => (p.key === "business" ? prod({ key: "business", family: "core_plan", prices: [{ kind: "monthly", amountCents: 7900, taxIncluded: true }] }) : p));
    expect(q({ plan: "business", interval: "month" }, planIncl)).toMatchObject({ available: false, reason: "tariff_missing" });
  });
  it("otro tipo de IVA en una ampliación o ítem (importado a mano en la vista): no disponible", () => {
    const v = view();
    const mixed = { ...v, items: v.items.map((i) => (i.key === "connect-tax" ? { ...i, taxRateBp: 1000 } : i)) };
    expect(computeQuote(mixed, { plan: "business", interval: "month", items: [{ key: "connect-tax" }] })).toMatchObject({ available: false, reason: expect.stringContaining("mixed_currency_or_tax") });
  });
  it("proyección con forma rara o incompleta: no disponible, sin lanzar", () => {
    for (const raw of [null, undefined, 3, "x", [], {}, { version: "", items: [] }, { version: "v", items: "no" }, { version: "v", items: [] }, { version: "v", items: [null, 3, {}] }, { items: [{ key: "essential" }] }]) {
      expect(computeQuote(raw, { plan: "essential", interval: "month" }), JSON.stringify(raw)).toMatchObject({ available: false, totals: null, ok: false });
    }
    const v = view();
    const broken = { ...v, items: v.items.map((i) => (i.key === "essential" ? { ...i, monthlyCents: 29.5 } : i)) };
    expect(computeQuote(broken, { plan: "essential", interval: "month" })).toMatchObject({ available: false });
    const noVersion = { items: v.items };
    expect(computeQuote(noVersion, { plan: "essential", interval: "month" }).available).toBe(false);
  });
  it("entrada con forma rara no lanza", () => {
    for (const input of [null, {}, { plan: 3, interval: "month" }, { plan: "essential" }, { plan: "essential", interval: "month", items: [null, 3, { key: 5 }] }] as unknown[]) {
      expect(() => computeQuote(view(), input as QuoteInput)).not.toThrow();
    }
  });
  it("jamás hay importes con errores de configuración, y el resultado no incluye datos de red ni de empresa", () => {
    const r = q({ plan: "essential", interval: "month", users: 999_999 });
    expect(r.totals).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/tenant|token|secret|password/i);
  });
});

describe("la vista del catálogo valida con parseQuoteCatalog", () => {
  it("una vista bien formada se acepta y es idempotente", () => {
    const v = view();
    const p = parseQuoteCatalog(v);
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.catalog.items).toEqual(v.items);
  });
});
