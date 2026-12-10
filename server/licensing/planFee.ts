/**
 * Cuota del plan efectivo de una empresa, para enseñarla junto a su rentabilidad. Distingue la tarifa de catálogo de lo
 * contratado (acuerdo vigente o partidas de la suscripción); lo facturado y cobrado sale de la facturación, no de aquí.
 * Solo lee: no calcula cargos ni cambia nada.
 */
import type { QuoteCatalogProduct } from "../catalog/quote";
import { recurringAt, recurringLinesAt } from "../commercialTerms/compute";
import type { Terms } from "../commercialTerms/model";
import { lineAmounts } from "../subscriptions/pricing";
import type { Subscription, SubscriptionItem } from "../subscriptions/types";
import type { AccessPlan } from "./accessOrigins";

export interface PlanFee {
  interval: "month" | "year";
  currency: string;
  /** Importe neto recurrente contratado; 0 = concedido sin cargo; null = no consta. */
  contractedNetCents: number | null;
  /** Lo mismo a tarifa de catálogo; null = no consta. */
  catalogNetCents: number | null;
  /** De dónde sale la cifra contratada. */
  source: string;
}

export interface FeeSubscription {
  subscription: Pick<Subscription, "reference" | "interval" | "currency">;
  /** Partidas vigentes. */
  items: SubscriptionItem[];
  /** Acuerdo comercial en vigor, si lo hay. */
  terms: Terms | null;
}

function listPrice(p: QuoteCatalogProduct | undefined, interval: "month" | "year"): number | null {
  const price = p?.prices.find((x) => x.kind === (interval === "year" ? "yearly" : "monthly"));
  if (!price) return null;
  return price.taxIncluded ? Math.round((price.amountCents * 10_000) / (10_000 + price.taxRateBp)) : price.amountCents;
}

export function planFee(plan: AccessPlan, sub: FeeSubscription | null, catalog: Map<string, QuoteCatalogProduct>, now: number): PlanFee | null {
  if (plan.origin === "courtesy") {
    return { interval: "month", currency: "EUR", contractedNetCents: 0, catalogNetCents: listPrice(catalog.get(plan.key), "month"), source: "Concedido sin cargo: no genera cuota" };
  }
  if (!sub) return null;
  const { subscription: s, items, terms } = sub;
  if (terms && recurringLinesAt(terms, now).length) {
    const r = recurringAt(terms, now);
    return { interval: terms.interval, currency: terms.currency, contractedNetCents: r.netCents, catalogNetCents: r.officialCents, source: `Acuerdo comercial vigente de ${s.reference ?? "su suscripción"}` };
  }
  const recurring = items.filter((i) => i.priceKind === "monthly" || i.priceKind === "yearly");
  if (!recurring.length) return null;
  const list = recurring.map((i) => {
    const unit = listPrice(catalog.get(i.productKey), s.interval);
    return unit === null ? null : unit * i.quantity;
  });
  return {
    interval: s.interval,
    currency: s.currency,
    contractedNetCents: recurring.reduce((a, i) => a + lineAmounts(i, now).netCents, 0),
    catalogNetCents: list.some((x) => x === null) ? null : list.reduce<number>((a, x) => a + x!, 0),
    source: `Suscripción ${s.reference ?? ""}`.trim(),
  };
}
