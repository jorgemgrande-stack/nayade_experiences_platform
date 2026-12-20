/**
 * D2 — Revalidación en servidor antes de abrir el pago.
 *
 * Compara el presupuesto con el que se creó el pedido contra el presupuesto de AHORA (catálogo publicado persistente, releído en
 * el servidor) y, si se conoce, contra lo que vio la persona. Si cambian versión, importe, moneda o IVA, no se cobra: se pide una
 * nueva confirmación. «Bajo solicitud» solo admite solicitud: ni cobro ni contratación directa.
 */
import type { QuoteResult } from "../catalog/quote";
import type { OrderQuote } from "../orchestrator/types";

export interface SeenTerms {
  catalogVersion: string;
  netCents: number;
  currency: string;
}
export type Revalidation =
  | { ok: true }
  | { ok: false; kind: "request_only"; message: string }
  | { ok: false; kind: "reconfirm"; message: string; changes: string[]; current: { catalogVersion: string; netCents: number; currency: string; taxRateBp: number } };

export function netOf(q: Pick<QuoteResult, "totals">, interval: "month" | "year"): number {
  return interval === "month" ? q.totals.monthlyCents : q.totals.annualizedCents;
}

export function revalidateQuote(stored: OrderQuote, current: QuoteResult, interval: "month" | "year", seen?: SeenTerms): Revalidation {
  if (!current.ok) return { ok: false, kind: "reconfirm", message: "La configuración ya no es válida con el catálogo publicado: vuelve a revisarla.", changes: current.errors, current: { catalogVersion: current.catalogVersion, netCents: 0, currency: current.currency, taxRateBp: current.totals.taxRateBp } };
  if (current.contractable !== "self_service" || current.lines.some((l) => l.commercialStatus === "on_request")) {
    return { ok: false, kind: "request_only", message: "Este producto solo admite solicitud: no se cobra ni se contrata directamente." };
  }
  const net = netOf(current, interval);
  const changes: string[] = [];
  const cmp = (label: string, before: unknown, after: unknown) => before !== after && changes.push(`${label}: ${before} → ${after}`);
  cmp("catálogo", stored.catalogVersion, current.catalogVersion);
  cmp("importe (sin IVA, céntimos)", stored.contractAmountCents, net);
  cmp("moneda", stored.currency.toUpperCase(), current.currency.toUpperCase());
  if (seen) {
    cmp("lo que viste · catálogo", seen.catalogVersion, current.catalogVersion);
    cmp("lo que viste · importe", seen.netCents, net);
    cmp("lo que viste · moneda", seen.currency.toUpperCase(), current.currency.toUpperCase());
  }
  if (!changes.length) return { ok: true };
  return { ok: false, kind: "reconfirm", message: "Las condiciones o el importe han cambiado desde que se preparó la contratación: revísalos y confirma de nuevo.", changes: Array.from(new Set(changes)), current: { catalogVersion: current.catalogVersion, netCents: net, currency: current.currency, taxRateBp: current.totals.taxRateBp } };
}
