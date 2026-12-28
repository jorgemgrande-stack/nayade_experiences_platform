/**
 * Pedido o reserva cobrados en línea (Redsys o Stripe): el pago y la lista de efectos se anotan en la MISMA transacción.
 */
import { and, asc, eq } from "drizzle-orm";
import { reservations } from "../../../drizzle/schema";
import { getDb, updateReservationPayment } from "../../db";
import { isGenericShopOrder } from "../../shopOrdersDb";
import { enqueueEffects, type NewEffect } from "../effects";
import { MAIL_DEADLINE_MS } from "../ledger";
import type { Runner } from "../common";

type Reservation = typeof reservations.$inferSelect;

export const isQuoteOrder = (r: Pick<Reservation, "quoteSource" | "quoteId">) => r.quoteSource === "presupuesto" && !!r.quoteId;

export function planOrderEffects(merchantOrder: string, paid: Reservation[], shop: boolean, now = Date.now()): NewEffect[] {
  const first = paid[0];
  if (!first) return [];
  const quote = isQuoteOrder(first);
  const of = (kind: string, key: string, deadlineAt?: number): NewEffect => ({ kind, key, subjectType: "order", subjectId: merchantOrder, deadlineAt });
  const order = (kind: string, name: string, deadlineAt?: number) => of(kind, `order:${merchantOrder}:${name}`, deadlineAt);
  const mail = (kind: string, key: string) => of(kind, key, now + MAIL_DEADLINE_MS);
  const out: NewEffect[] = [order("order_holds", "holds"), order("order_stock", "stock"), order("order_discount", "discount")];
  for (const r of paid) out.push(of("resv_client", `resv:${r.id}:client`));
  if (quote) out.push(order("quote_order", "quote"));
  for (const r of paid) {
    out.push(of("resv_booking", `resv:${r.id}:booking_tx`));
    if (!r.quoteId) out.push(of("resv_reav", `resv:${r.id}:reav`));
    if (!r.quoteId && !shop) out.push(of("resv_invoice", `resv:${r.id}:invoice`));
  }
  if (shop) out.push(order("shop_close", "shop_close"), order("shop_recurring", "recurring", now + MAIL_DEADLINE_MS));
  out.push(order("order_activity", "activity"), order("order_points", "points"), order("order_capi", "capi", now + MAIL_DEADLINE_MS), order("order_ghl", "ghl", now + MAIL_DEADLINE_MS));
  if (shop) out.push(mail("mail_shop_customer", `order:${merchantOrder}:mail:customer`), mail("mail_shop_company", `order:${merchantOrder}:mail:company`));
  else if (!quote) out.push(mail("owner_resv", `order:${merchantOrder}:owner_notice`), mail("mail_resv_customer", `order:${merchantOrder}:mail:customer`), mail("mail_resv_company", `order:${merchantOrder}:mail:company`));
  return out;
}

/**
 * Marca pagado el pedido pendiente y anota sus efectos en la misma transacción. Devuelve las líneas afectadas (0 = ya no
 * estaba pendiente: quien llama sigue con su lógica de siempre).
 */
export async function markPaidWithEffects(merchantOrder: string, responseJson: string, responseCode: string, amountCents: number): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  const shop = await isGenericShopOrder(await db.select().from(reservations).where(eq(reservations.merchantOrder, merchantOrder))).catch(() => false);
  return db.transaction(async (tx) => {
    const { affectedRows } = await updateReservationPayment(merchantOrder, "paid", responseJson, responseCode, amountCents, tx);
    if (affectedRows > 0) await enqueuePaidOrder(tx, merchantOrder, amountCents, shop);
    return affectedRows;
  });
}

/** Reparte lo cobrado entre las líneas (suma exacta) y anota los efectos. Dentro de la transacción del cobro. */
export async function enqueuePaidOrder(tx: Runner, merchantOrder: string, amountCents: number, shop: boolean): Promise<void> {
  const paid: Reservation[] = await tx.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), eq(reservations.status, "paid"))).orderBy(asc(reservations.id));
  if (paid.length > 1) {
    const total = paid.reduce((s, r) => s + (r.amountTotal ?? 0), 0);
    let left = amountCents;
    for (let i = 0; i < paid.length; i++) {
      const r = paid[i];
      const share = i === paid.length - 1 ? left : total > 0 ? Math.round((amountCents * (r.amountTotal ?? 0)) / total) : (r.amountTotal ?? 0);
      left -= share;
      await tx.update(reservations).set({ amountPaid: share } as any).where(eq(reservations.id, r.id));
      r.amountPaid = share;
    }
  }
  await enqueueEffects(tx, planOrderEffects(merchantOrder, paid, shop));
}
