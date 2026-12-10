/** Cuota del plan efectivo: tarifa de catálogo frente a lo contratado; una concesión sin cargo no genera cuota. */
import { describe, it, expect } from "vitest";
import type { QuoteCatalogProduct } from "./catalog/quote";
import type { Terms } from "./commercialTerms/model";
import type { AccessPlan } from "./licensing/accessOrigins";
import { planFee, type FeeSubscription } from "./licensing/planFee";
import type { SubscriptionItem } from "./subscriptions/types";

const NOW = Date.UTC(2026, 11, 10);
const catalog = new Map([["business", { key: "business", prices: [{ kind: "monthly", amountCents: 4900, taxRateBp: 2100, taxIncluded: false }] } as unknown as QuoteCatalogProduct]]);
const plan = (origin: AccessPlan["origin"]): AccessPlan => ({ key: "business", name: "Business", origin, reference: origin === "purchased" ? "SUB-1" : null, validUntil: null });
const item = { productKey: "business", priceKind: "monthly", unitAmountCents: 4900, quantity: 1, taxRateBp: 2100, taxIncluded: false, discount: { kind: "percent", value: 50, endsAt: null, note: null } } as unknown as SubscriptionItem;
const sub: FeeSubscription = { subscription: { reference: "SUB-1", interval: "month", currency: "EUR" }, items: [item], terms: null };

describe("cuota del plan efectivo", () => {
  it("concedido sin cargo: cuota 0, con la tarifa de catálogo como referencia", () => {
    expect(planFee(plan("courtesy"), null, catalog, NOW)).toMatchObject({ contractedNetCents: 0, catalogNetCents: 4900 });
  });
  it("suscripción: lo contratado lleva su descuento y el catálogo no", () => {
    expect(planFee(plan("purchased"), sub, catalog, NOW)).toMatchObject({ contractedNetCents: 2450, catalogNetCents: 4900, interval: "month", source: "Suscripción SUB-1" });
  });
  it("con acuerdo vigente manda el acuerdo", () => {
    const terms = {
      pricingMode: "global", globalAmountCents: 2000, interval: "month", currency: "EUR", effectiveFrom: NOW - 1000, adjustments: [],
      lines: [{ id: 1, ref: "business", kind: "catalog", name: "Business", chargeClass: "recurring", quantity: 1, officialUnitCents: 4900, negotiatedUnitCents: null, taxRateBp: 2100, startsAt: null, endsAt: null, sort: 0 }],
    } as unknown as Terms;
    expect(planFee(plan("purchased"), { ...sub, terms }, catalog, NOW)).toMatchObject({ contractedNetCents: 2000, catalogNetCents: 4900, source: "Acuerdo comercial vigente de SUB-1" });
  });
  it("sin datos no inventa cifras", () => {
    expect(planFee(plan("purchased"), null, catalog, NOW)).toBeNull();
    expect(planFee(plan("purchased"), { ...sub, items: [] }, catalog, NOW)).toBeNull();
    expect(planFee(plan("courtesy"), null, new Map(), NOW)).toMatchObject({ contractedNetCents: 0, catalogNetCents: null });
  });
});
