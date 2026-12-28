/**
 * Efectos del depósito de restaurante cobrado por Redsys: historial, apunte contable y aviso a la empresa. La marca de
 * pago y la lista se anotan en la misma transacción.
 */
import { and, eq } from "drizzle-orm";
import { crmActivityLog, restaurantBookingLogs, restaurantBookings, transactions } from "../../../drizzle/schema";
import { getDb } from "../../db";
import { updateBookingPaymentAtomic } from "../../restaurantsDb";
import { enqueueEffects, type EffectHandler, type EffectRow } from "../effects";
import { MAIL_DEADLINE_MS } from "../ledger";
import type { Runner } from "../common";
import { ownerNoticeEffect } from "../mailPolicy";

/**
 * Depósito DENEGADO: la marca de fallo y su apunte en la misma transacción. Solo sobre un depósito pendiente (0 = ya no
 * lo estaba: no se repite nada).
 */
export async function markRestaurantFailedWithEffects(bookingId: number, merchantOrder: string, responseCode: string): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return db.transaction(async (tx) => {
    const { affectedRows } = await updateBookingPaymentAtomic(bookingId, { paymentStatus: "failed", status: "payment_failed" }, tx);
    if (affectedRows === 0) return 0;
    await enqueueEffects(tx, [{ kind: "rest_failed", key: `rest:${bookingId}:failed:${responseCode}`, subjectType: "restaurant", subjectId: merchantOrder }]);
    return affectedRows;
  });
}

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

const activity = (b: { id: number; locator: string }, action: string, details: Record<string, unknown>, e: EffectRow) =>
  ({ entityType: "reservation" as const, entityId: b.id, action, actorId: null, actorName: "Sistema (Redsys)", details: { ...details, locator: b.locator }, createdAt: new Date(e.createdAt) });

export function restaurantHandlers(): Record<string, EffectHandler> {
  return {
    rest_log: {
      mode: "transactional",
      run: async (e: EffectRow, runner: Runner) => {
        const tx = runner as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
        const b = await bookingOf(tx, e);
        if (!b) return { skip: "la reserva ya no existe" };
        await tx.insert(restaurantBookingLogs).values({ bookingId: b.id, action: "payment_confirmed", details: `Pago Redsys confirmado. Importe: ${amountOf(e) / 100}€` });
        await tx.insert(crmActivityLog).values(activity(b, "redsys_restaurant_payment_confirmed", { merchantOrder: e.subjectId, amount: amountOf(e) / 100 }, e));
      },
    },
    rest_failed: {
      mode: "transactional",
      run: async (e: EffectRow, runner: Runner) => {
        const tx = runner as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>;
        const b = await bookingOf(tx, e);
        if (!b) return { skip: "la reserva ya no existe" };
        const responseCode = e.key.split(":")[3];
        await tx.insert(restaurantBookingLogs).values({ bookingId: b.id, action: "payment_failed", details: `Pago Redsys fallido. Código: ${responseCode}` });
        await tx.insert(crmActivityLog).values(activity(b, "redsys_restaurant_payment_failed", { merchantOrder: e.subjectId, responseCode }, e));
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
    rest_owner: ownerNoticeEffect(async (e: EffectRow) => {
      const db = await getDb();
      if (!db) throw new Error("Base de datos no disponible");
      const b = await bookingOf(db, e);
      if (!b || b.status === "cancelled") return { skip: "reserva anulada" };
      return { title: `Pago confirmado: Reserva ${b.locator}`, content: `${b.guestName} — ${b.guests} pax — ${b.date} ${b.time} — ${b.depositAmount}€ pagado` };
    }),
  };
}
