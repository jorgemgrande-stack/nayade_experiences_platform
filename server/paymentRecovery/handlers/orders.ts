/**
 * Efectos de un pedido o reserva cobrados en línea. Cada uno relee el pedido (la tabla no guarda datos personales), no hace
 * nada si la línea dejó de estar cobrada y comprueba que el resultado quedó: las funciones de siempre absorben fallos.
 */
import { eq } from "drizzle-orm";
import { bookings, clients, crmActivityLog, reservations, transactions } from "../../../drizzle/schema";
import { getAllReservationsByMerchantOrder, getDb, upsertClientFromReservation } from "../../db";
import { hadAdConsent } from "../../../shared/consent";
import { applyPaymentToInventoryHolds } from "../../inventoryHoldsDb";
import { applyOnlineOrderStock } from "../../inventoryDb";
import { applyOnlineOrderPoints } from "../../loyaltyDb";
import { consumeOrderDiscount, finalizePaidShopOrder, paidOrderRows, sendShopOrderBuyerMail, sendShopOrderCompanyCopy } from "../../shopOrdersDb";
import { ensureDirectReavExpedient, issueDirectReservationInvoice, postConfirmForReservation, sendPurchaseCapi, syncOnlinePurchaseToGhl } from "../../onlinePaymentEffects";
import { inventoryKindsOf, onlineReservationKind } from "../../onlineReservationFiscal";
import { reservationPaidOwnerNotice, reservationCopyRecipients, sendReservationPaidCopy, sendReservationPaidCustomer } from "../../reservationEmails";
import type { EffectHandler, EffectRow } from "../effects";
import { confirmMail, mailEffect, mailKey, ownerNoticeEffect, serviceBlock, waitFor } from "../mailPolicy";

type Reservation = typeof reservations.$inferSelect;

export const payMethodOf = (r: Pick<Reservation, "redsysResponse">): "tarjeta_redsys" | "otro" =>
  /"provider"\s*:\s*"stripe"/.test(r.redsysResponse ?? "") ? "otro" : "tarjeta_redsys";

const rowsOfOrder = (e: EffectRow) => getAllReservationsByMerchantOrder(e.subjectId);
const paidOf = async (e: EffectRow) => (await rowsOfOrder(e)).filter((r) => r.status === "paid" && r.statusReservation !== "ANULADA");
const reservationOfKey = async (e: EffectRow) => (await rowsOfOrder(e)).find((r) => r.id === Number(e.key.split(":")[1]));
const notLive = (r: Reservation | undefined) => (!r ? "la reserva ya no existe" : r.status !== "paid" || r.statusReservation === "ANULADA" ? "reserva anulada" : null);

/** Trabajo sobre el pedido entero que solo tiene sentido si sigue cobrado. */
const orderStep = (run: (paid: Reservation[], e: EffectRow) => Promise<unknown>): EffectHandler => ({
  mode: "repeatable",
  run: async (e) => {
    const paid = await paidOf(e);
    if (!paid.length) return { skip: "pedido sin cobro vigente" };
    await run(paid, e);
  },
});

const lineStep = (run: (r: Reservation, e: EffectRow) => Promise<void | { skip: string }>): EffectHandler => ({
  mode: "repeatable",
  run: async (e) => {
    const r = await reservationOfKey(e);
    const gone = notLive(r);
    return gone ? { skip: gone } : run(r!, e);
  },
});

const ownKindOf = async (r: Reservation) => onlineReservationKind({ inventoryKind: (await inventoryKindsOf([r.id])).get(r.id), extrasJson: r.extrasJson });

async function db() {
  const d = await getDb();
  if (!d) throw new Error("Base de datos no disponible");
  return d;
}

function mailData(r: Reservation) {
  return {
    id: r.id,
    merchantOrder: r.merchantOrder,
    productName: r.productName,
    bookingDate: r.bookingDate,
    people: r.people,
    amountTotal: r.amountTotal,
    amountPaid: r.amountPaid ?? 0,
    customerName: r.customerName,
    customerEmail: r.customerEmail ?? "",
    customerPhone: r.customerPhone,
    extrasJson: r.extrasJson,
    status: "paid",
    publicToken: (r as { publicToken?: string | null }).publicToken ?? null,
  };
}

export function orderHandlers(): Record<string, EffectHandler> {
  return {
    order_holds: orderStep((_p, e) => applyPaymentToInventoryHolds(e.subjectId, true)),
    order_stock: orderStep((_p, e) => applyOnlineOrderStock(e.subjectId)),
    order_discount: orderStep((paid, e) => consumeOrderDiscount(e.subjectId, paid.reduce((s, r) => s + (r.amountPaid ?? 0), 0))),
    order_points: orderStep((_p, e) => applyOnlineOrderPoints(e.subjectId)),

    resv_client: lineStep(async (r) => {
      if (!r.customerName || !r.customerEmail) return { skip: "sin correo de cliente" };
      await upsertClientFromReservation({ name: r.customerName, email: r.customerEmail, phone: r.customerPhone ?? null, source: "redsys" });
      const [client] = await (await db()).select({ id: clients.id }).from(clients).where(eq(clients.email, r.customerEmail)).limit(1);
      if (!client) throw new Error("no se pudo crear o vincular el cliente");
    }),
    resv_booking: lineStep(async (r) => {
      await postConfirmForReservation(r, payMethodOf(r) === "otro" ? "stripe" : "redsys");
      const d = await db();
      const [booking] = await d.select({ id: bookings.id }).from(bookings).where(eq(bookings.reservationId, r.id)).limit(1);
      const [tx] = await d.select({ id: transactions.id }).from(transactions).where(eq((transactions as any).reservationId, r.id)).limit(1);
      if (!booking || !tx) throw new Error(!booking ? "falta la reserva operativa" : "falta el apunte contable");
    }),
    resv_reav: lineStep(async (r) => {
      if (r.quoteId || r.reavExpedientId || (await ownKindOf(r))) return;
      await ensureDirectReavExpedient(r);
    }),
    resv_invoice: lineStep(async (r) => {
      if (r.quoteId || r.invoiceId) return;
      await issueDirectReservationInvoice(r, payMethodOf(r), await ownKindOf(r));
    }),

    shop_close: orderStep(async (paid, e) => {
      const fin = await finalizePaidShopOrder(e.subjectId, payMethodOf(paid[0]));
      if (!fin.invoiceId) throw new Error("el pedido quedó sin factura");
    }),

    order_capi: orderStep(async (paid, e) => {
      if (hadAdConsent(paid[0] as { fbp?: string | null; fbc?: string | null })) await sendPurchaseCapi(paid[0], e.subjectId);
    }),
    // GoHighLevel no admite clave de idempotencia: como mucho una vez; lo que no confirme queda «desconocido» a revisar
    order_ghl: {
      mode: "at_most_once",
      run: async (e) => {
        const failed = await syncOnlinePurchaseToGhl(e.subjectId);
        if (failed.length) throw new Error(`GoHighLevel no confirmó: ${failed.join(", ")}`);
      },
    },

    // Registro de actividad del cobro: apunte en la misma transacción que la marca de hecho (exactamente una vez)
    order_activity: {
      mode: "transactional",
      run: async (e, tx) => {
        const [r] = await tx.select().from(reservations).where(eq(reservations.merchantOrder, e.subjectId)).limit(1);
        if (!r) return { skip: "la reserva ya no existe" };
        const stripe = payMethodOf(r) === "otro";
        await tx.insert(crmActivityLog).values({
          entityType: "reservation",
          entityId: r.id,
          action: stripe ? "stripe_payment_confirmed" : "redsys_payment_confirmed",
          actorId: null,
          actorName: stripe ? "Sistema (Stripe)" : "Sistema (Redsys)",
          details: { merchantOrder: r.merchantOrder, amount: (r.amountPaid ?? r.amountTotal) / 100, productName: r.productName, customerName: r.customerName, responseCode: r.redsysDsResponse },
          createdAt: new Date(e.createdAt),
        });
      },
    },

    owner_resv: ownerNoticeEffect(async (e) => {
      const rows = await rowsOfOrder(e);
      const blocked = serviceBlock(rows);
      return blocked ? { skip: blocked } : reservationPaidOwnerNotice(mailData(rows[0]));
    }),
    mail_resv_customer: mailEffect(async (e) => {
      const rows = await rowsOfOrder(e);
      const blocked = serviceBlock(rows);
      if (blocked) return { skip: blocked };
      const r = rows.find((x) => x.status === "paid")!;
      if (r.confirmationEmailSentAt) return;
      if (!r.customerEmail) return { skip: "sin correo de cliente" };
      const key = mailKey(e);
      const sent = await sendReservationPaidCustomer(mailData(r), key);
      if (sent.skipped) return { skip: "plantilla desactivada" };
      const outcome = await confirmMail(key, sent.sent);
      if (!outcome) await (await db()).update(reservations).set({ confirmationEmailSentAt: new Date() } as any).where(eq(reservations.id, r.id));
      return outcome;
    }),
    mail_resv_company: mailEffect(async (e) => {
      const rows = await rowsOfOrder(e);
      const blocked = serviceBlock(rows);
      if (blocked) return { skip: blocked };
      const data = mailData(rows.find((x) => x.status === "paid")!);
      let outcome: { skip: string } | undefined;
      const recipients = await reservationCopyRecipients();
      for (let i = 0; i < recipients.length; i++) {
        const key = mailKey(e, i);
        outcome = (await confirmMail(key, await sendReservationPaidCopy(data, recipients[i], key))) || outcome;
      }
      return outcome;
    }),

    mail_shop_customer: mailEffect(async (e) => {
      const rows = await paidOrderRows(e.subjectId);
      const blocked = serviceBlock(await rowsOfOrder(e));
      if (blocked) return { skip: blocked };
      const first = rows[0];
      if (!first || first.confirmationEmailSentAt) return;
      if (!first.customerEmail) return { skip: "sin correo de cliente" };
      // El bono lleva el número de factura: primero se cierra el pedido
      if (!first.invoiceId && e.attempts < 3) throw waitFor("la factura del pedido");
      const key = mailKey(e);
      const { result } = await sendShopOrderBuyerMail(rows, key);
      if (result.skipped) return { skip: "plantilla desactivada" };
      const outcome = await confirmMail(key, result.sent);
      if (!outcome) await (await db()).update(reservations).set({ confirmationEmailSentAt: new Date() }).where(eq(reservations.merchantOrder, e.subjectId));
      return outcome;
    }),
    mail_shop_company: mailEffect(async (e) => {
      const blocked = serviceBlock(await rowsOfOrder(e));
      if (blocked) return { skip: blocked };
      const key = mailKey(e);
      const sent = await sendShopOrderCompanyCopy(await paidOrderRows(e.subjectId), undefined, key);
      return sent === null ? { skip: "sin buzón de pedidos" } : confirmMail(key, sent);
    }),
  };
}


