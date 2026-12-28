/**
 * Puerto real hacia los presupuestos de la empresa. Lectura por token y marca de «pagado» reutilizando EXACTAMENTE la
 * lógica de cobro de siempre (`crm.quotes.confirmPayment`: factura, reserva, cliente, correo, operación), llamada como
 * «Sistema (Stripe)». Es idempotente por sí misma (si el presupuesto ya está pagado devuelve la factura existente).
 */
import { and, eq, isNull, like } from "drizzle-orm";
import { invoices, quotes, leads, reservations } from "../../drizzle/schema";
import { getDb, logActivity } from "../db";
import { alertAdmin, INCIDENT_LABEL } from "./incidents";
import { notifyOwner } from "../_core/notification";
import type { QuoteInfo, QuotePort } from "./service";
import { changeLearningAccessForQuote, flagPartialQuoteRefund } from "../learningFlow";

/** Acción sobre los accesos de la reserva según el hecho. El reembolso parcial NO retira nada: queda por decidir (ver learningFlow). */
const QUOTE_ACCESS: Partial<Record<string, { action: "revoke" | "suspend" | "reactivate"; reason: string }>> = {
  refund_full: { action: "revoke", reason: "Stripe: reembolso total del presupuesto" },
  dispute_lost: { action: "revoke", reason: "Stripe: disputa perdida" },
  dispute_opened: { action: "suspend", reason: "Stripe: disputa abierta, acceso en pausa" },
  dispute_won: { action: "reactivate", reason: "Stripe: disputa ganada, acceso restablecido" },
};

export const STRIPE_SYSTEM_ACTOR = "Sistema (Stripe)";

/** Aviso al propietario de un presupuesto pagado por Stripe Connect. Nunca lanza. */
export async function notifyQuotePaid(quoteId: number, reference: string): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    const [q] = await db.select({ quoteNumber: quotes.quoteNumber, title: quotes.title, total: quotes.total, currency: quotes.currency, leadId: quotes.leadId }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
    if (!q) return;
    const [lead] = await db.select({ name: leads.name, email: leads.email }).from(leads).where(eq(leads.id, q.leadId)).limit(1);
    const amount = `${Number(q.total).toFixed(2).replace(".", ",")} ${(q.currency || "EUR").toUpperCase() === "EUR" ? "€" : (q.currency || "").toUpperCase()}`;
    await notifyOwner({
      title: `Presupuesto pagado por Stripe - ${q.quoteNumber}`,
      content: [
        `Presupuesto: ${q.quoteNumber}${q.title ? ` (${q.title})` : ""}`,
        `Importe: ${amount}`,
        `Cliente: ${lead?.name ?? "—"}${lead?.email ? ` <${lead.email}>` : ""}`,
        `Referencia: ${reference}`,
        ``,
        `Accede al panel: CRM > Presupuestos`,
      ].join("\n"),
    });
  } catch (e) {
    console.error("[Stripe] No se pudo avisar al propietario del presupuesto pagado:", (e as Error).message);
  }
}

export function realQuotePort(): QuotePort {
  return {
    async byToken(token) {
      const db = await getDb();
      if (!db) throw new Error("Base de datos no disponible");
      const [q] = await db.select().from(quotes).where(eq(quotes.paymentLinkToken, token)).limit(1);
      if (!q) return null;
      const [lead] = await db.select({ email: leads.email }).from(leads).where(eq(leads.id, q.leadId)).limit(1);
      const info: QuoteInfo = {
        id: q.id,
        total: String(q.total),
        status: q.status,
        paidAt: q.paidAt ?? null,
        validUntil: q.validUntil ?? null,
        hasPaymentPlan: q.paymentPlanId != null,
        title: q.title ?? null,
        email: lead?.email ?? null,
        currency: q.currency || "EUR",
      };
      return info;
    },
    async noteIncident(quoteId, i) {
      // El reembolso o la disputa han llegado antes de que el cobro conste en el presupuesto: Stripe lo reenviará
      const database = await getDb();
      if (!database) throw new Error("Base de datos no disponible");
      const [charged] = await database.select({ paidAt: quotes.paidAt }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
      if (charged && !charged.paidAt) throw new Error("Cobro aún sin registrar en el presupuesto: Stripe reintentará el aviso");
      // Primero la protección del acceso (idempotente; si falla, el evento se reintenta y no queda abierto en silencio)
      const access = QUOTE_ACCESS[i.kind];
      if (access) await changeLearningAccessForQuote(quoteId, access.action, access.reason);
      else if (i.kind === "refund_partial") await flagPartialQuoteRefund(quoteId, { key: i.eventId, refundedCents: i.refundedCents, chargedCents: i.chargedCents, source: "Stripe: reembolso parcial" });
      // Solo constancia y aviso: el presupuesto, su factura y sus reservas no se tocan (decisión fiscal de la administración)
      await logActivity("quote", quoteId, `stripe_${i.kind}`, null, STRIPE_SYSTEM_ACTOR, { label: INCIDENT_LABEL[i.kind], ...i });
      await alertAdmin(`presupuesto ${quoteId}`, i);
    },
    async markPaid(quoteId, reference) {
      // Un presupuesto que ya estaba pagado (en efectivo, por transferencia, por Redsys o por otra sesión de Stripe) NO se
      // vuelve a facturar: el cargo de Stripe es un cobro duplicado y queda trazado en la ficha para su reembolso manual.
      const dbPaid = await getDb();
      if (!dbPaid) throw new Error("Base de datos no disponible");
      const [current] = await dbPaid.select({ paidAt: quotes.paidAt }).from(quotes).where(eq(quotes.id, quoteId)).limit(1);
      // ¿Lo pagó ESTA misma referencia en una llamada anterior que falló a medias (p. ej. tras confirmPayment)? Entonces no es un
      // duplicado: se completan los pasos pendientes. La referencia queda en la nota de la reserva que crea confirmPayment.
      let appliedByThisReference = false;
      if (current?.paidAt) {
        const [mine] = await dbPaid.select({ id: reservations.id }).from(reservations).where(like(reservations.notes, `%Referencia ${reference}%`)).limit(1);
        appliedByThisReference = !!mine;
      }
      if (current?.paidAt && !appliedByThisReference) {
        await logActivity("quote", quoteId, "duplicate_payment_detected", 0, STRIPE_SYSTEM_ACTOR, { reference, message: "Cobro de Stripe sobre un presupuesto ya pagado: sin nueva factura; revisar el reembolso" }).catch(() => undefined);
        const { recordIncident } = await import("../paymentRecovery/ledger");
        await recordIncident({ key: `dbl:quote:${quoteId}:${reference}`, kind: "double_charge", subjectType: "quote", subjectId: quoteId, reason: `segundo cobro: Stripe (${reference}) sobre un presupuesto ya pagado. No se ha devuelto nada` });
        return { alreadyPaid: true as const };
      }
      if (!appliedByThisReference) {
        // Import tardío: crm.ts es enorme y arrastra medio servidor
        const { crmRouter } = await import("../routers/crm");
        const caller = crmRouter.createCaller({
          req: { headers: {}, ip: "stripe-connect" } as any,
          res: {} as any,
          user: { id: 0, role: "admin", name: STRIPE_SYSTEM_ACTOR, email: null, openId: "system:stripe" } as any,
        });
        await caller.quotes.confirmPayment({
          quoteId,
          paymentMethod: "otro",
          paymentNote: `Pago con tarjeta en Stripe (cuenta de la empresa). Referencia ${reference}`,
        });
      }
      // `confirmPayment` no pone método a la factura (queda el valor por defecto de la tabla, «redsys», también en los cobros
      // manuales): un cobro de Stripe no puede figurar como Redsys. Se anota «otro» (la referencia queda en la reserva y en
      // payment_checkouts); idempotente.
      const db = await getDb();
      if (!db) throw new Error("Base de datos no disponible");
      await db.update(invoices).set({ paymentMethod: "otro" }).where(eq(invoices.quoteId, quoteId));
      await db.update(quotes).set({ paymentMethod: "otro" }).where(and(eq(quotes.id, quoteId), isNull(quotes.paymentMethod)));
      // Aviso al propietario (fila 115): el pago ya está aplicado; un fallo del aviso nunca afecta al cobro
      await notifyQuotePaid(quoteId, reference);
    },
  };
}
