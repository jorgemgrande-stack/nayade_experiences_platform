/** Efectos de un presupuesto cobrado por pasarela, anotados en la transacción que lo marca pagado o facturado. */
import { enqueueEffects, type NewEffect } from "../effects";
import { MAIL_DEADLINE_MS } from "../ledger";
import type { Runner } from "../common";

const PLAN = {
  pdf: { kind: "quote_pdf", name: "invoice_pdf", expires: false },
  client: { kind: "quote_client", name: "client", expires: false },
  booking: { kind: "quote_booking", name: "booking_tx", expires: false },
  reav: { kind: "quote_reav", name: "reav", expires: false },
  ghl: { kind: "quote_ghl", name: "ghl", expires: true },
  activity: { kind: "quote_activity", name: "activity", expires: false },
  confirm_mail: { kind: "mail_quote_confirm", name: "mail:customer", expires: true },
  internal_mail: { kind: "mail_quote_internal", name: "mail:internal", expires: true },
  phase1_mail: { kind: "mail_quote_phase1", name: "mail:installments", expires: true },
  final_mail: { kind: "mail_quote_final", name: "mail:invoice", expires: true },
  redsys_mail: { kind: "mail_quote_redsys", name: "mail:customer", expires: true },
  redsys_copy: { kind: "mail_quote_redsys_copy", name: "mail:company", expires: true },
} as const;

export type QuoteStep = keyof typeof PLAN;

export async function enqueueQuoteEffects(tx: Runner, quoteId: number, steps: readonly QuoteStep[], now = Date.now()): Promise<void> {
  await enqueueEffects(tx, steps.map((s): NewEffect => ({
    key: `quote:${quoteId}:${PLAN[s].name}`,
    kind: PLAN[s].kind,
    subjectType: "quote",
    subjectId: quoteId,
    deadlineAt: PLAN[s].expires ? now + MAIL_DEADLINE_MS : null,
  })), now);
}
