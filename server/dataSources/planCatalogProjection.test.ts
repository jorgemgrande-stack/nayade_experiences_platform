import { describe, it, expect } from "vitest";
import { ProjectionError, ProjectionHolder, TariffError, contractableTariff, projectPlans, retiredBetween } from "./planCatalogProjection";
import { SOURCE_DESCRIPTORS } from "./descriptors";

type Doc = Parameters<typeof projectPlans>[0];
const price = (kind: string, amountCents: number, extra: Record<string, unknown> = {}) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false, ...extra });
const plan = (key: string, prices: Array<Record<string, unknown>>, status = "available", family = "core_plan") => ({ key, family, sortOrder: 1, name: key.toUpperCase(), prices, catalog: { commercialStatus: status } });
const doc = (version: string, products: unknown[], over: Partial<Doc> = {}): Doc => ({ version, generatedAt: 1_800_000_000_000, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] }, ...over });

describe("D2: proyección publicada del catálogo de planes", () => {
  it("cada tarifa sale con moneda, periodo, tratamiento de IVA y vigencia explícitos", () => {
    const p = projectPlans(doc("v1", [plan("essential", [price("monthly", 2900), price("yearly", 27900)])]));
    expect(p.plans).toHaveLength(1);
    expect(p.plans[0].prices[0]).toEqual({ kind: "monthly", period: "month", amountCents: 2900, currency: "EUR", tax: { treatment: "excluded", rateBp: 2100 }, validFrom: 1_800_000_000_000, validUntil: null, catalogVersion: "v1" });
    expect(p.plans[0].prices[1]).toMatchObject({ kind: "yearly", period: "year", amountCents: 27900 });
  });
  it("solo planes (familia core_plan por defecto); otras familias solo si se piden", () => {
    const d = doc("v1", [plan("essential", [price("monthly", 2900)]), plan("hotel-net", [price("monthly", 5900)], "on_request", "net_module")]);
    expect(projectPlans(d).plans.map((x) => x.key)).toEqual(["essential"]);
    expect(projectPlans(d, { families: ["net_module"] }).plans.map((x) => x.key)).toEqual(["hotel-net"]);
  });
  it("rechaza precios inválidos y los anota; nunca inventa un importe", () => {
    const d = doc("v1", [
      plan("a", [price("monthly", 0)]),
      plan("b", [price("monthly", 12.5)]),
      plan("c", [price("monthly", 1000, { currency: "USD" })]),
      plan("d", [price("monthly", 1000, { currency: "" })]),
      plan("e", [price("monthly", 1000, { taxIncluded: undefined })]),
      plan("f", [price("monthly", 1000, { taxRateBp: -1 })]),
      plan("g", [price("monthly", 1000, { draft: true })]),
      plan("h", [price("monthly", 1000), price("monthly", 2000)]),
      plan("ok", [price("monthly", 1000)]),
    ]);
    const p = projectPlans(d);
    expect(p.plans.map((x) => x.key)).toEqual(["ok"]);
    for (const k of ["a", "b", "c", "d", "e", "f", "g", "h"]) expect(p.rejected.some((r) => r.key === k)).toBe(true);
  });
  it("un documento de vista previa se rechaza entero", () => {
    expect(() => projectPlans(doc("v1", [plan("essential", [price("monthly", 2900)])], { preview: true }))).toThrow(ProjectionError);
  });
  it("el estado comercial desconocido cae a «bajo solicitud» (no a contratable)", () => {
    const p = projectPlans(doc("v1", [plan("x", [price("monthly", 1000)], "rarísimo")]));
    expect(p.plans[0].commercialStatus).toBe("on_request");
  });
  it("no registra ninguna fuente: la lista permitida sigue vacía", () => {
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
  });
});

describe("D2: invalidación al retirar y contratación sin tarifa inválida", () => {
  const v1 = doc("v1", [plan("essential", [price("monthly", 2900), price("yearly", 27900)]), plan("business", [price("monthly", 7900)])]);
  const v2 = doc("v2", [plan("essential", [price("monthly", 2900)])]); // retira business y la tarifa anual de essential
  it("detecta lo retirado entre versiones", () => {
    expect(retiredBetween(projectPlans(v1), projectPlans(v2))).toEqual([{ key: "essential", priceKind: "yearly" }, { key: "business" }]);
  });
  it("contratar devuelve la tarifa vigente y nunca acepta un importe", () => {
    const h = new ProjectionHolder();
    h.apply(projectPlans(v1));
    expect(contractableTariff(h, "essential", "monthly")).toMatchObject({ amountCents: 2900, currency: "EUR" });
    expect(contractableTariff.length).toBeLessThanOrEqual(4); // (holder, plan, periodo, opciones): ningún parámetro de importe
  });
  it("tras retirar, ya no se contrata ni el plan ni la tarifa; lo no retirado sigue", () => {
    const h = new ProjectionHolder();
    h.apply(projectPlans(v1));
    h.apply(projectPlans(v2));
    for (const [k, kind] of [["business", "monthly"], ["essential", "yearly"]] as const) {
      expect(() => contractableTariff(h, k, kind)).toThrow(/retirado|desconocido|tarifa/);
    }
    expect(() => contractableTariff(h, "business", "monthly")).toThrowError(TariffError);
    expect(contractableTariff(h, "essential", "monthly").amountCents).toBe(2900);
  });
  it("si lo retirado vuelve a publicarse, vuelve a poder contratarse", () => {
    const h = new ProjectionHolder();
    h.apply(projectPlans(v1));
    h.apply(projectPlans(v2));
    h.apply(projectPlans(doc("v3", [plan("business", [price("monthly", 8900)])])));
    expect(contractableTariff(h, "business", "monthly").amountCents).toBe(8900);
  });
  it("quien vio una versión anterior debe volver a revisar la tarifa", () => {
    const h = new ProjectionHolder();
    h.apply(projectPlans(v1));
    h.apply(projectPlans(doc("v4", [plan("essential", [price("monthly", 3100)])])));
    try {
      contractableTariff(h, "essential", "monthly", { seenVersion: "v1" });
      throw new Error("debía fallar");
    } catch (e) {
      expect((e as TariffError).code).toBe("stale_version");
    }
    expect(contractableTariff(h, "essential", "monthly", { seenVersion: "v4" }).amountCents).toBe(3100);
  });
  it("cerrado por defecto: solo «available» se contrata; sin proyección, nada", () => {
    expect(() => contractableTariff(new ProjectionHolder(), "essential", "monthly")).toThrow(/No hay catálogo/);
    const h = new ProjectionHolder();
    h.apply(projectPlans(doc("v1", [plan("hotel", [price("monthly", 5900)], "on_request"), plan("soon", [price("monthly", 100)], "coming_soon")])));
    for (const k of ["hotel", "soon"]) expect(() => contractableTariff(h, k, "monthly")).toThrow(/todavía/);
    expect(contractableTariff(h, "hotel", "monthly", { contractable: ["available", "on_request"] }).amountCents).toBe(5900);
  });
  it("una tarifa inválida nunca llega a ser contratable", () => {
    const h = new ProjectionHolder();
    h.apply(projectPlans(doc("v1", [plan("rota", [price("monthly", 0)]), plan("sinmoneda", [price("monthly", 1000, { currency: "" })])])));
    for (const k of ["rota", "sinmoneda"]) expect(() => contractableTariff(h, k, "monthly")).toThrow(/desconocido|sin tarifa/);
  });
});
