/**
 * D2 — Qué cambió entre dos versiones publicadas del catálogo de planes: ¿solo lo editorial, o importe, moneda, periodicidad,
 * IVA o condiciones comerciales? La versión (`site().version`) es la huella de TODO el contenido publicado, así que un retoque de
 * texto la cambia. Para decidir si hay que pedir una nueva confirmación al contratar, basta la huella COMERCIAL.
 *
 * Esta clasificación es pura y NO está cableada al Checkout (pendiente de la revisión de Stripe: D2_REVISION_STRIPE_PREVIA.md §4).
 */
import { projectPlans, type PlanCatalogProjection, type PlanProjection } from "./planCatalogProjection";

export type ChangeKind = "none" | "editorial" | "commercial";
export type CommercialChangeReason = "plan_removed" | "plan_added" | "status" | "amount" | "currency" | "period_added" | "period_removed" | "tax" | "conditions";
export interface PlanChange {
  key: string;
  reasons: CommercialChangeReason[];
}
export interface CatalogChange {
  kind: ChangeKind;
  /** Solo para `commercial`: por plan, qué cambió. */
  plans: PlanChange[];
}

function reasonsFor(a: PlanProjection, b: PlanProjection): CommercialChangeReason[] {
  const r = new Set<CommercialChangeReason>();
  if (a.commercialStatus !== b.commercialStatus) r.add("status");
  for (const pa of a.prices) {
    const pb = b.prices.find((x) => x.kind === pa.kind);
    if (!pb) { r.add("period_removed"); continue; }
    if (pa.amountCents !== pb.amountCents) r.add("amount");
    if (pa.currency !== pb.currency) r.add("currency");
    if (pa.tax.treatment !== pb.tax.treatment || pa.tax.rateBp !== pb.tax.rateBp) r.add("tax");
  }
  for (const pb of b.prices) if (!a.prices.some((x) => x.kind === pb.kind)) r.add("period_added");
  if (JSON.stringify(a.terms) !== JSON.stringify(b.terms)) r.add("conditions");
  return Array.from(r);
}

/** Compara dos proyecciones. `none`: idénticas en todo lo comercial Y la versión coincide; `editorial`: la versión cambió pero ninguna huella comercial. */
export function classifyChange(prev: PlanCatalogProjection, next: PlanCatalogProjection): CatalogChange {
  const plans: PlanChange[] = [];
  for (const a of prev.plans) {
    const b = next.plans.find((x) => x.key === a.key);
    if (!b) { plans.push({ key: a.key, reasons: ["plan_removed"] }); continue; }
    if (a.commercialFingerprint !== b.commercialFingerprint) plans.push({ key: a.key, reasons: reasonsFor(a, b) });
  }
  for (const b of next.plans) if (!prev.plans.some((x) => x.key === b.key)) plans.push({ key: b.key, reasons: ["plan_added"] });
  if (plans.length) return { kind: "commercial", plans };
  return { kind: prev.version === next.version ? "none" : "editorial", plans: [] };
}

type Site = Parameters<typeof projectPlans>[0];
export const classifySites = (prev: Site, next: Site): CatalogChange => classifyChange(projectPlans(prev), projectPlans(next));

/**
 * ¿Debe pedirse nueva confirmación a quien vio `seen` si ahora rige `current`, para un plan y periodo concretos?
 * Solo si cambió algo comercial de ESE plan (importe/moneda/IVA de esa tarifa, estado o condiciones) o se retiró. Un cambio editorial,
 * o comercial de otro plan, no.
 */
export function mustReconfirm(seen: PlanCatalogProjection, current: PlanCatalogProjection, planKey: string, kind: "monthly" | "yearly"): { reconfirm: boolean; reasons: CommercialChangeReason[] } {
  const a = seen.plans.find((p) => p.key === planKey);
  const b = current.plans.find((p) => p.key === planKey);
  if (!a || !b) return { reconfirm: true, reasons: [!a ? "plan_added" : "plan_removed"] };
  const pa = a.prices.find((p) => p.kind === kind);
  const pb = b.prices.find((p) => p.kind === kind);
  if (!pa || !pb) return { reconfirm: true, reasons: [pa ? "period_removed" : "period_added"] };
  const r = new Set<CommercialChangeReason>();
  if (a.commercialStatus !== b.commercialStatus) r.add("status");
  if (pa.amountCents !== pb.amountCents) r.add("amount");
  if (pa.currency !== pb.currency) r.add("currency");
  if (pa.tax.treatment !== pb.tax.treatment || pa.tax.rateBp !== pb.tax.rateBp) r.add("tax");
  if (JSON.stringify(a.terms) !== JSON.stringify(b.terms)) r.add("conditions");
  return { reconfirm: r.size > 0, reasons: Array.from(r) };
}
