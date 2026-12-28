/**
 * Efectos del depósito de restaurante cobrado por Redsys: historial, apunte contable y aviso a la empresa. La marca de
 * pago y la lista se anotan en la misma transacción.
 */
import { and, eq } from "drizzle-orm";
import { restaurantBookingLogs, restaurantBookings, transactions } from "../../../drizzle/schema";
import { getDb, logActivity } from "../../db";
import { updateBookingPaymentAtomic } from "../../restaurantsDb";
import { notifyOwner } from "../../_core/notification";
import { ownerNoticeEmail } from "../../adapters/notification";
import { enqueueEffects, type EffectHandler, type EffectRow } from "../effects";
import { MAIL_DEADLINE_MS } from "../ledger";
import type { Runner } from "../common";

/** Marca pagado el depósito pendiente y anota sus efectos. 0 = ya no estaba pendiente. */
export async function markRestaurantPaidWithEffects(bookingId: number, merchantOrder: string, amountCents: number, now = Date.now()): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return db.transaction(async (tx) => {
    const { affectedRows } = await updateBookingPaymentAtomic(bookingId, { paymentStatus: "paid", status: "confirmed", paymentTransactionId: merchantOrder, paidAt: new Date() }, tx);
    if (affectedRows === 0) return 0;
    const of = (kind: string, name: string, deadlineAt?: number) => ({ kind, key: `rest:${bookingId}:${name}:${amountCents}`, subjectType: "restaurant", subjectId: merchantOrder, deadlineAt });
    await enqueueEffects(tx, [of("rest_log", "log"), of("rest_accounting", "accounting"), of("rest_owner", "owner", now + MAIL_DEADLINE_MS)]);
    return affectedRows;
  });
}

const bookingOf = async (runner: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">, e: EffectRow) => {
  const [booking] = await runner.select().from(restaurantBookings).where(eq(restaurantBookings.id, Number(e.key.split(":")[1]))).limit(1);
  return booking;
};
const amountOf = (e: EffectRow) => Number(e.key.split(":")[3]);

export function restaurantHandlers(): Record<string, EffectHandler> {
  return {
    rest_log: {
      mode: "transactional",
      run: async (e: EffectRow, runner: Runner) => {
        const tx = runner as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
        const b = await bookingOf(tx, e);
        if (!b) return { skip: "la reserva ya no existe" };
        await tx.insert(restaurantBookingLogs).values({ bookingId: b.id, action: "payment_confirmed", details: `Pago Redsys confirmado. Importe: ${amountOf(e) / 100}€` });
      },
    },
    rest_accounting: {
      mode: "transactional",
      run: async (e: EffectRow, runner: Runner) => {
        const tx = runner as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
        const b = await bookingOf(tx, e);
        if (!b) return { skip: "la reserva ya no existe" };
        const [existing] = await tx.select({ id: transactions.id }).from(transactions).where(and(eq(transactions.reservationRef, e.subjectId), eq(transactions.type, "ingreso"))).limit(1);
        if (existing) return;
        await tx.insert(transactions).values({
          transactionNumber: `TX-${Date.now()}-${e.subjectId.slice(-4)}`,
          type: "ingreso",
          amount: (amountOf(e) / 100).toFixed(2),
          currency: "EUR",
          paymentMethod: "tarjeta_redsys",
          status: "completado",
          description: `Depósito reserva restaurante ${b.locator} — ${b.guests} pax — ${b.date} ${b.time}`,
          processedAt: new Date(),
          clientName: b.guestName,
          clientEmail: b.guestEmail,
          clientPhone: b.guestPhone ?? null,
          productName: `Depósito restaurante — ${b.guests} pax`,
          saleChannel: "online",
          fiscalRegime: "general",
          operationStatus: "confirmada",
          reservationRef: e.subjectId,
        } as any);
      },
    },
    rest_owner: {
      mode: "at_most_once",
      run: async (e: EffectRow) => {
        const db = await getDb();
        if (!db) throw new Error("Base de datos no disponible");
        const b = await bookingOf(db, e);
        if (!b || b.status === "cancelled") return { skip: "reserva anulada" };
        await logActivity("reservation", b.id, "redsys_restaurant_payment_confirmed", null, "Sistema (Redsys)", { merchantOrder: e.subjectId, amount: amountOf(e) / 100, locator: b.locator }).catch(() => undefined);
        if (!(await ownerNoticeEmail())) return { skip: "sin buzón de avisos" };
        const sent = await notifyOwner({ title: `Pago confirmado: Reserva ${b.locator}`, content: `${b.guestName} — ${b.guests} pax — ${b.date} ${b.time} — ${b.depositAmount}€ pagado` });
        if (!sent) throw new Error("el aviso no se confirmó");
      },
    },
  };
}
