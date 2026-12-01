/**
 * Agregado económico por empresa para los LISTADOS del CRM (solo lectura: nunca factura, cobra ni cambia nada), de
 * modo que no haya que abrir la ficha de cada empresa. Mismas reglas que la ficha 360º:
 *  - CONTRATADO (pactado): contratos del CRM firmados o activos con importe. No es facturado.
 *  - FACTURADO / COBRADO / PENDIENTE: facturación propia (server/invoicing), base sin IVA. Cuentan las expedidas y las
 *    rectificadas; la rectificativa resta con su base negativa. No incluye los documentos fiscales de Stripe.
 *  - Un dato que no existe o no se puede calcular es `null` («No disponible»), nunca 0: sin facturas propias, con
 *    importes en otra moneda o con una lectura incompleta no se da ninguna cifra.
 *  - RIESGO DE RENOVACIÓN (decisión de Dirección, 01/12/2026): un contrato vigente está en riesgo si renueva o vence en
 *    60 días o menos sin renovación automática, o si la empresa tiene algún cobro fallido. Sin contratos vigentes o
 *    con lectura incompleta no se valora (`null`).
 */
import type { Contract } from "../crm/types";
import type { CompanyInvoiceTotal } from "../invoicing/store";

export const CURRENCY = "EUR";
/** Tope de la lectura de contratos (el del almacén del CRM): alcanzado, puede faltar alguno y no se da la cifra. */
export const CONTRACT_SCAN = 5000;
/** Días hasta la renovación o el fin a partir de los cuales un contrato sin renovación automática está en riesgo. */
export const RISK_DAYS = 60;
const DAY = 86_400_000;

export type Unavailable = "not_mounted" | "no_data" | "other_currency" | "incomplete";

export interface CompanyContracted {
  contracts: number;
  monthlyCents: number;
  yearlyCents: number;
  /** Contratos vigentes cuyo importe no es mensual ni anual (no suman en las cuotas). */
  otherContracts: number;
}

export interface CompanyBilling {
  invoices: number;
  invoicedCents: number;
  collectedCents: number;
  pendingCents: number;
  pendingCount: number;
  failedCount: number;
  refundedCount: number;
  /** Facturas rectificadas que constan cobradas (revisar si hay que devolver). */
  rectifiedPaid: number;
}

export interface CompanyEconomics {
  companyId: number;
  contracted: CompanyContracted | null;
  contractedUnavailable: Unavailable | null;
  billing: CompanyBilling | null;
  billingUnavailable: Unavailable | null;
  /** Fecha de renovación (o fin) más próxima entre los contratos vigentes; es un dato, no una valoración de riesgo. */
  nextRenewal: { at: number; autoRenew: boolean; noticeDays: number | null } | null;
  /**
   * Valoración de riesgo sobre los contratos vigentes: `renewal_soon` (alguno renueva o vence en RISK_DAYS o menos sin
   * renovación automática) y `failed_payment` (hay cobros fallidos en la facturación propia). `null` = sin contratos
   * vigentes o lectura incompleta: no se valora.
   */
  renewalRisk: { atRisk: boolean; reasons: RiskReason[] } | null;
}

export type RiskReason = "renewal_soon" | "failed_payment";

const OPEN = new Set(["signed", "active"]);

function contractedOf(contracts: Contract[]): { value: CompanyContracted | null; reason: Unavailable | null } {
  const priced = contracts.filter((c) => c.amountCents !== null);
  if (!priced.length) return { value: null, reason: "no_data" };
  if (priced.some((c) => c.currency !== CURRENCY)) return { value: null, reason: "other_currency" };
  const sum = (i: "month" | "year") => priced.filter((c) => c.billingInterval === i).reduce((a, c) => a + (c.amountCents ?? 0), 0);
  return {
    value: { contracts: priced.length, monthlyCents: sum("month"), yearlyCents: sum("year"), otherContracts: priced.filter((c) => c.billingInterval !== "month" && c.billingInterval !== "year").length },
    reason: null,
  };
}

function nextRenewalOf(contracts: Contract[]): CompanyEconomics["nextRenewal"] {
  let best: CompanyEconomics["nextRenewal"] = null;
  for (const c of contracts) {
    const at = c.renewalDate ?? c.endDate;
    if (at !== null && at !== undefined && (!best || at < best.at)) best = { at, autoRenew: c.autoRenew, noticeDays: c.noticeDays };
  }
  return best;
}

function renewalRiskOf(open: Contract[], billing: CompanyBilling | null, now: number): CompanyEconomics["renewalRisk"] {
  if (!open.length) return null;
  const reasons: RiskReason[] = [];
  const limit = now + RISK_DAYS * DAY;
  if (open.some((c) => !c.autoRenew && (c.renewalDate ?? c.endDate) != null && (c.renewalDate ?? c.endDate)! <= limit)) reasons.push("renewal_soon");
  if (billing && billing.failedCount > 0) reasons.push("failed_payment");
  return { atRisk: reasons.length > 0, reasons };
}

function billingOf(totals: CompanyInvoiceTotal[]): { value: CompanyBilling | null; reason: Unavailable | null } {
  const billed = totals.filter((t) => t.status === "issued" || t.status === "rectified");
  if (!billed.length) return { value: null, reason: "no_data" };
  if (billed.some((t) => t.currency !== CURRENCY)) return { value: null, reason: "other_currency" };
  const originals = billed.filter((t) => t.kind === "invoice");
  const waiting = originals.filter((t) => t.status === "issued" && (t.paymentStatus === "pending" || t.paymentStatus === "failed"));
  const paid = originals.filter((t) => t.paymentStatus === "paid");
  const cents = (xs: CompanyInvoiceTotal[]) => xs.reduce((a, t) => a + t.baseCents, 0);
  const count = (xs: CompanyInvoiceTotal[]) => xs.reduce((a, t) => a + t.count, 0);
  return {
    value: {
      invoices: count(originals),
      invoicedCents: cents(billed),
      collectedCents: cents(paid),
      pendingCents: cents(waiting),
      pendingCount: count(waiting),
      failedCount: count(waiting.filter((t) => t.paymentStatus === "failed")),
      refundedCount: count(originals.filter((t) => t.paymentStatus === "refunded")),
      rectifiedPaid: count(paid.filter((t) => t.status === "rectified")),
    },
    reason: null,
  };
}

/** Una fila por empresa pedida, en el mismo orden. `totals: null` = facturación no montada. `now` fija «hoy» para el riesgo. */
export function buildCompanyEconomics(i: { companyIds: number[]; contracts: Contract[]; totals: CompanyInvoiceTotal[] | null; now?: number }): CompanyEconomics[] {
  const incomplete = i.contracts.length >= CONTRACT_SCAN;
  const now = i.now ?? Date.now();
  return i.companyIds.map((companyId) => {
    const open = i.contracts.filter((c) => c.companyId === companyId && OPEN.has(c.status));
    const contracted = incomplete ? { value: null, reason: "incomplete" as const } : contractedOf(open);
    const billing = i.totals === null ? { value: null, reason: "not_mounted" as const } : billingOf(i.totals.filter((t) => t.companyId === companyId));
    return {
      companyId,
      contracted: contracted.value,
      contractedUnavailable: contracted.reason,
      billing: billing.value,
      billingUnavailable: billing.reason,
      nextRenewal: incomplete ? null : nextRenewalOf(open),
      renewalRisk: incomplete ? null : renewalRiskOf(open, billing.value, now),
    };
  });
}
