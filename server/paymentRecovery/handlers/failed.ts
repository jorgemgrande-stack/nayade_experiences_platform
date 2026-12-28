/**
 * Efectos de un pago DENEGADO (Redsys o Stripe): la marca de fallo y la lista se anotan en la misma transacción, así que un
 * corte ya no pierde el lead de venta perdida, el estado del presupuesto, el registro de actividad, el aviso ni el correo.
 * Si el pedido ha terminado cobrado no se avisa ni se crea nada (solo queda el apunte de actividad, porque la denegación
 * ocurrió). Nada de aquí cobra, devuelve ni llama a una pasarela.
 */
import { asc, eq } from "drizzle-orm";
import { crmActivityLog, quotes, reservations } from "../../../drizzle/schema";
import { createVentaPerdidaLead, getAllReservationsByMerchantOrder, getDb, updateReservationPayment } from "../../db";
import { applyPaymentToInventoryHolds } from "../../inventoryHoldsDb";
import { reservationFailedOwnerNotice, sendReservationFailedCustomer } from "../../reservationEmails";
import { sendShopOrderFailed } from "../../shopOrdersDb";
import { enqueueEffects, type EffectHandler, type EffectRow, type NewEffect } from "../effects";
import { MAIL_DEADLINE_MS } from "../ledger";
import { BLOCKED, confirmMail, madridToday, mailEffect, mailKey, ownerNoticeEffect } from "../mailPolicy";

type Reservation = typeof reservations.$inferSelect;

const isDirectCheckout = (rows: Reservation[]) => rows.length > 0 && rows.every((r) => r.channel === "ONLINE_DIRECTO" && !r.quoteId);

export function planFailedEffects(merchantOrder: string, rows: Reservation[], shop: boolean, now = Date.now()): NewEffect[] {
  const of = (kind: string, name: string, deadlineAt?: number): NewEffect => ({ kind, key: `order:${merchantOrder}:failed:${name}`, subjectType: "order", subjectId: merchantOrder, deadlineAt });
  const out: NewEffect[] = [of("fail_holds", "holds")];
  if (isDirectCheckout(rows)) out.push(of("fail_lead", "lead"));
  if (rows.some((r) => r.quoteId)) out.push(of("fail_quote", "quote"));
  out.push(of("fail_activity", "activity"));
  if (!shop) out.push(of("fail_owner", "owner", now + MAIL_DEADLINE_MS));
  out.push(of(shop ? "fail_mail_shop" : "fail_mail", "mail", now + MAIL_DEADLINE_MS));
  return out;
}

/** Marca fallido el pedido pendiente y anota sus efectos en la misma transacción. 0 = ya no estaba pendiente. */
export async function markFailedWithEffects(merchantOrder: string, responseJson: string, responseCode: string, shop: boolean): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return db.transaction(async (tx) => {
    const { affectedRows } = await updateReservationPayment(merchantOrder, "failed", responseJson, responseCode, 0, tx);
    if (affectedRows > 0) {
      const rows = await tx.select().from(reservations).where(eq(reservations.merchantOrder, merchantOrder)).orderBy(asc(reservations.id));
      await enqueueEffects(tx, planFailedEffects(merchantOrder, rows, shop));
    }
    return affectedRows;
  });
}

const rowsOfOrder = (e: EffectRow) => getAllReservationsByMerchantOrder(e.subjectId);
const PAID = { skip: "el pedido está cobrado" };

/** Líneas del pedido, o `null` si alguna terminó cobrada (entonces no hay fallo que contar). */
async function stillFailed(e: EffectRow): Promise<Reservation[] | null> {
  const rows = await rowsOfOrder(e);
  return rows.length && !rows.some((r) => r.status === "paid") ? rows : null;
}

const step = (run: (rows: Reservation[], e: EffectRow) => Promise<void | { skip: string }>): EffectHandler => ({
  mode: "repeatable",
  run: async (e) => {
    const rows = await stillFailed(e);
    return rows ? run(rows, e) : PAID;
  },
});

/** Motivo por el que ya no procede invitar a reintentar el pago; `null` = procede. */
function invitationBlock(rows: Reservation[]): string | null {
  if (rows.some((r) => r.statusReservation === "ANULADA")) return `${BLOCKED}reserva anulada`;
  const dated = rows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.bookingDate ?? ""));
  return dated.length === rows.length && dated.every((r) => r.bookingDate! < madridToday()) ? `${BLOCKED}fecha del servicio pasada` : null;
}

const mailData = (r: Reservation) => ({
  id: r.id, merchantOrder: r.merchantOrder, productName: r.productName, bookingDate: r.bookingDate, people: r.people, amountTotal: r.amountTotal,
  amountPaid: 0, customerName: r.customerName, customerEmail: r.customerEmail ?? "", customerPhone: r.customerPhone, extrasJson: r.extrasJson, status: "failed",
});

export function failedPaymentHandlers(): Record<string, EffectHandler> {
  return {
    fail_holds: step((_r, e) => applyPaymentToInventoryHolds(e.subjectId, false).then(() => undefined)),
    fail_lead: step(async (rows) => {
      await createVentaPerdidaLead(rows as Parameters<typeof createVentaPerdidaLead>[0]);
    }),
    fail_quote: {
      mode: "transactional",
      run: async (e, tx) => {
        const rows: Reservation[] = await tx.select().from(reservations).where(eq(reservations.merchantOrder, e.subjectId));
        const quoteId = rows.find((r) => r.quoteId)?.quoteId;
        if (!quoteId || rows.some((r) => r.status === "paid")) return PAID;
        const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).for("update").limit(1);
        if (!quote) return { skip: "el presupuesto ya no existe" };
        // Cobrado, rechazado o perdido entretanto: no se le cambia el estado
        if (quote.paidAt || quote.status === "rechazado" || quote.status === "perdido") return { skip: `presupuesto ${quote.status}` };
        await tx.update(quotes).set({ status: "pago_fallido", viewedAt: quote.viewedAt ?? new Date(e.createdAt), updatedAt: new Date() }).where(eq(quotes.id, quoteId));
        await tx.insert(crmActivityLog).values({
          entityType: "quote", entityId: quoteId, action: "payment_failed_redsys", actorId: null, actorName: "Sistema (Redsys)",
          details: { merchantOrder: e.subjectId, responseCode: rows[0].redsysDsResponse }, createdAt: new Date(e.createdAt),
        });
      },
    },
    fail_activity: {
      mode: "transactional",
      run: async (e, tx) => {
        const [r]: Reservation[] = await tx.select().from(reservations).where(eq(reservations.merchantOrder, e.subjectId)).orderBy(asc(reservations.id)).limit(1);
        if (!r) return { skip: "la reserva ya no existe" };
        const stripe = /"provider"\s*:\s*"stripe"/.test(r.redsysResponse ?? "");
        await tx.insert(crmActivityLog).values({
          entityType: "reservation", entityId: r.id, action: stripe ? "stripe_payment_failed" : "redsys_payment_failed", actorId: null,
          actorName: stripe ? "Sistema (Stripe)" : "Sistema (Redsys)",
          details: { merchantOrder: r.merchantOrder, amount: r.amountTotal / 100, productName: r.productName, customerName: r.customerName, responseCode: r.redsysDsResponse },
          createdAt: new Date(e.createdAt),
        });
      },
    },
    fail_owner: ownerNoticeEffect(async (e) => {
      const rows = await stillFailed(e);
      return rows ? reservationFailedOwnerNotice(mailData(rows[0]), rows[0].redsysDsResponse ?? "") : PAID;
    }),
    fail_mail: mailEffect(async (e) => {
      const rows = await stillFailed(e);
      if (!rows) return PAID;
      const blocked = invitationBlock(rows);
      if (blocked) return { skip: blocked };
      if (!rows[0].customerEmail) return { skip: "sin correo de cliente" };
      const key = mailKey(e);
      const sent = await sendReservationFailedCustomer(mailData(rows[0]), rows[0].redsysDsResponse ?? "", key);
      return sent.skipped ? { skip: "plantilla desactivada" } : confirmMail(key, sent.sent);
    }),
    fail_mail_shop: mailEffect(async (e) => {
      const rows = await stillFailed(e);
      if (!rows) return PAID;
      const blocked = invitationBlock(rows);
      if (blocked) return { skip: blocked };
      if (!rows[0].customerEmail) return { skip: "sin correo de cliente" };
      const key = mailKey(e);
      const sent = await sendShopOrderFailed(e.subjectId, key);
      return sent.skipped ? { skip: "plantilla desactivada" } : confirmMail(key, sent.sent);
    }),
  };
}
