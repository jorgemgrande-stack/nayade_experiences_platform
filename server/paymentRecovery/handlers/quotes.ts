/**
 * Efectos de presupuestos y cuotas. Se rehacen desde la factura YA emitida (mismo número, líneas, datos fiscales y
 * emisor): nunca se emite una segunda factura ni se recalcula con las condiciones comerciales de hoy.
 */
import { and, asc, eq, or } from "drizzle-orm";
import { bookings, clients, crmActivityLog, invoices, leads, paymentInstallments, quotes, reavExpedients, reservations, transactions } from "../../../drizzle/schema";
import { getAllReservationsByMerchantOrder, getDb, getGHLCredentials, upsertClientFromReservation } from "../../db";
import { publicBaseUrl } from "../../_core/productIdentity";
import { getBusinessEmail } from "../../config";
import { ghlBlockedInTrial, syncLeadUrlsToGHL } from "../../ghl";
import { issueRedsysQuoteInvoice, redsysQuoteConfirmationHtml, sendRedsysQuoteCompanyCopy, sendRedsysQuoteCustomerMail } from "../../onlinePaymentEffects";
import type { EffectHandler, EffectRow } from "../effects";
import { recordIncident } from "../ledger";
import { BLOCKED, confirmMail, madridToday, mailEffect, mailKey, serviceBlock, waitFor } from "../mailPolicy";
import { reservationProductFromQuoteItems } from "../../reservationUtils";
import { enqueueQuoteEffects } from "./quotePlan";
import { payMethodOf } from "./orders";

const STRIPE_ACTOR = { id: 0, name: "Sistema (Stripe)", email: null };
const crm = () => import("../../routers/crm");

async function db() {
  const d = await getDb();
  if (!d) throw new Error("Base de datos no disponible");
  return d;
}

/** Presupuesto, cliente, su factura (la primera) y la reserva de la factura. */
async function load(quoteId: number) {
  const d = await db();
  const [quote] = await d.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!quote) return null;
  const [lead] = await d.select().from(leads).where(eq(leads.id, quote.leadId)).limit(1);
  const [invoice] = await d.select().from(invoices).where(eq(invoices.quoteId, quoteId)).orderBy(asc(invoices.id)).limit(1);
  const resId = invoice?.reservationId;
  const [reservation] = resId ? await d.select().from(reservations).where(eq(reservations.id, resId)).limit(1) : [];
  return { d, quote, lead, invoice, reservation };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;
type Line = { description: string; quantity: number; unitPrice: number; total: number; fiscalRegime?: "reav" | "general"; taxRate?: number };
type Invoiced = Loaded & { invoice: NonNullable<Loaded["invoice"]>; lead: NonNullable<Loaded["lead"]> };

const linesOf = (i: { itemsJson: unknown }) => (typeof i.itemsJson === "string" ? JSON.parse(i.itemsJson) : (i.itemsJson ?? [])) as Line[];

const serviceDateOf = (l: Invoiced) =>
  l.quote.activityDate ? String(l.quote.activityDate).slice(0, 10)
    : l.lead.preferredDate ? new Date(l.lead.preferredDate).toISOString().split("T")[0]
      : new Date(l.invoice.issuedAt ?? Date.now()).toISOString().split("T")[0];

const invoiced = (run: (l: Invoiced, e: EffectRow) => Promise<void | { skip: string }>) => async (e: EffectRow) => {
  const l = await load(Number(e.subjectId));
  if (!l?.invoice || !l.lead) return { skip: "presupuesto sin factura" };
  return run(l as Invoiced, e);
};
const step = (run: (l: Invoiced, e: EffectRow) => Promise<void | { skip: string }>): EffectHandler => ({ mode: "repeatable", run: invoiced(run) });

/**
 * La reserva de un presupuesto SIN fecha de servicio lleva de relleno el día (UTC) en que se creó: no es una fecha de
 * servicio y no puede darlo por vencido (entre las 00:00 y las 01:00/02:00 de Madrid ya parecía «pasado»).
 */
const serviceRow = <R extends { bookingDate?: string | null }>(l: Loaded, r: R): R =>
  l.quote.activityDate || l.lead?.preferredDate || reservationProductFromQuoteItems(l.quote.items).mainServiceDate ? r : { ...r, bookingDate: null };

/** ¿Se puede confirmar todavía? El presupuesto anulado o la reserva cancelada lo impiden. */
const quoteBlock = (l: Loaded) => {
  if (l.quote.status === "rechazado" || l.quote.status === "perdido") return `${BLOCKED}presupuesto anulado`;
  return l.reservation ? serviceBlock([serviceRow(l, l.reservation)]) : null;
};

const planOf = async (l: Loaded) =>
  (await l.d.select().from(paymentInstallments).where(eq(paymentInstallments.quoteId, l.quote.id)).orderBy(asc(paymentInstallments.installmentNumber))).map((i) => ({
    installmentNumber: i.installmentNumber,
    amountCents: i.amountCents,
    dueDate: i.dueDate ?? "",
    status: i.status ?? "pending",
    isRequiredForConfirmation: i.isRequiredForConfirmation ?? false,
  }));

async function confirmationMail(l: Invoiced, e: EffectRow, extra: Record<string, unknown>) {
  if (!l.lead.email) return { skip: "sin correo de cliente" };
  const key = mailKey(e);
  const sent = await (await crm()).sendConfirmationEmail({
    clientName: l.lead.name,
    clientEmail: l.lead.email,
    reservationRef: l.invoice.invoiceNumber,
    quoteTitle: l.quote.title ?? `Presupuesto ${l.quote.quoteNumber}`,
    items: linesOf(l.invoice),
    total: String(l.invoice.total),
    invoiceUrl: l.invoice.pdfUrl,
    idempotencyKey: key,
    ...extra,
  });
  return sent.skipped ? { skip: "plantilla desactivada" } : confirmMail(key, sent.sent);
}

/** El cobro de una deuda que ya constaba cobrada con OTRA operación: se conserva y se avisa. */
const doubleCharge = (quoteId: number, merchantOrder: string, what: string) =>
  recordIncident({ key: `dbl:quote:${quoteId}:${merchantOrder}`, kind: "double_charge", subjectType: "order", subjectId: merchantOrder, reason: `segundo cobro: ${what}. No se ha devuelto nada` });

/** Reserva de un presupuesto cobrada por Redsys o Stripe: cuota de un plan o pago único. */
async function quoteOrder(e: EffectRow): Promise<void | { skip: string }> {
  const d = await db();
  const rows = await getAllReservationsByMerchantOrder(e.subjectId);
  const resv = rows.find((r) => r.quoteId && r.status === "paid" && r.statusReservation !== "ANULADA");
  if (!resv?.quoteId) return { skip: "reserva sin cobro vigente" };
  const quoteId = resv.quoteId;
  const [inst] = await d.select().from(paymentInstallments)
    .where(and(eq(paymentInstallments.quoteId, quoteId), or(eq(paymentInstallments.reservationId, resv.id), eq(paymentInstallments.merchantOrder, e.subjectId)))).limit(1);

  if (inst) {
    if (inst.status === "paid" && (inst.paidBy !== "redsys" || (inst.merchantOrder && inst.merchantOrder !== e.subjectId))) {
      await doubleCharge(quoteId, e.subjectId, `la cuota ${inst.installmentNumber} ya estaba pagada`);
      return;
    }
    if (inst.status !== "paid") await d.update(paymentInstallments).set({ status: "paid", paidAt: new Date(), paidBy: "redsys", updatedAt: new Date() }).where(eq(paymentInstallments.id, inst.id));
    await (await crm()).checkAndConfirmInstallmentPlan(quoteId, 0, "Sistema (Redsys)");
    return;
  }

  const [quote] = await d.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!quote) return { skip: "el presupuesto ya no existe" };
  const already = async (q: typeof quote) => {
    if (q.redsysOrderId !== e.subjectId) await doubleCharge(quoteId, e.subjectId, `el presupuesto ${q.quoteNumber} ya estaba cobrado`);
  };
  const [plan] = await d.select({ id: paymentInstallments.id }).from(paymentInstallments).where(eq(paymentInstallments.quoteId, quoteId)).limit(1);
  if (plan) {
    // Cobro que no corresponde a ninguna cuota viva de un plan: no se factura el presupuesto entero por él
    await recordIncident({ key: `quote:${quoteId}:unmatched:${e.subjectId}`, kind: "unmatched_charge", subjectType: "order", subjectId: e.subjectId, reason: `cobro de un presupuesto con cuotas sin cuota asociada (${quote.quoteNumber})` });
    return;
  }
  if (quote.paidAt) return already(quote);
  const issued = await issueRedsysQuoteInvoice(resv, quote, e.subjectId, payMethodOf(resv), (tx) => enqueueQuoteEffects(tx, quoteId, ["redsys_mail", "redsys_copy", "ghl"]));
  if (!issued) {
    const [now] = await d.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
    return already(now);
  }
}

export function quoteHandlers(): Record<string, EffectHandler> {
  const redsysMail = async (l: Invoiced) => {
    const resv = l.reservation!;
    const contactEmail = await getBusinessEmail("reservations");
    const i = l.invoice;
    const clientName = l.lead.name ?? resv.customerName;
    const html = redsysQuoteConfirmationHtml({ reservation: resv, quote: l.quote, clientName, invoiceNumber: i.invoiceNumber, items: linesOf(i), subtotal: i.subtotal, taxAmount: i.taxAmount ?? "0", total: i.total, contactEmail });
    return { contactEmail, clientName, html, clientEmail: l.lead.email ?? resv.customerEmail };
  };

  return {
    quote_order: { mode: "repeatable", run: quoteOrder },

    quote_pdf: step(async (l) => {
      const i = l.invoice;
      if (i.pdfUrl) return;
      const { generateInvoicePdf } = await crm();
      const pdf = await generateInvoicePdf({
        invoiceNumber: i.invoiceNumber,
        clientName: i.clientName,
        clientEmail: i.clientEmail,
        clientPhone: i.clientPhone,
        clientNif: i.clientNif,
        clientAddress: i.clientAddress,
        itemsJson: linesOf(i),
        subtotal: String(i.subtotal),
        discount: i.discount,
        discountReason: i.discountReason,
        taxRate: String(i.taxRate),
        taxAmount: String(i.taxAmount),
        total: String(i.total),
        taxBreakdown: (i.taxBreakdown as { rate: number; base: number; amount: number }[] | null) ?? undefined,
        issuedAt: i.issuedAt,
      });
      await l.d.update(invoices).set({ pdfUrl: pdf.url, pdfKey: pdf.key, updatedAt: new Date() }).where(eq(invoices.id, i.id));
      await l.d.update(quotes).set({ invoicePdfUrl: pdf.url }).where(eq(quotes.id, l.quote.id));
    }),
    quote_client: step(async (l) => {
      if (!l.lead.email) return { skip: "sin correo de cliente" };
      await upsertClientFromReservation({ name: l.lead.name, email: l.lead.email, phone: l.lead.phone ?? null, source: "presupuesto", leadId: l.lead.id });
      const [c] = await l.d.select({ id: clients.id }).from(clients).where(eq(clients.email, l.lead.email)).limit(1);
      if (!c) throw new Error("no se pudo crear o vincular el cliente");
    }),
    quote_booking: step(async (l) => {
      const r = l.reservation;
      if (!r || r.status !== "paid" || r.statusReservation === "ANULADA") return { skip: "reserva anulada" };
      const lines = linesOf(l.invoice);
      await (await crm()).confirmQuoteOperation({ quote: l.quote, lead: l.lead, items: lines, total: Number(l.invoice.total), reservationId: r.id, productId: r.productId, serviceDate: serviceDateOf(l), invoiceNumber: l.invoice.invoiceNumber, reservationRef: r.merchantOrder, paymentMethod: "otro", actor: STRIPE_ACTOR });
      const [booking] = await l.d.select({ id: bookings.id }).from(bookings).where(eq(bookings.reservationId, r.id)).limit(1);
      const [tx] = await l.d.select({ id: transactions.id }).from(transactions).where(eq((transactions as any).reservationId, r.id)).limit(1);
      if (!booking || !tx) throw new Error(!booking ? "falta la reserva operativa" : "falta el apunte contable");
    }),
    quote_reav: step(async (l) => {
      const lines = linesOf(l.invoice);
      if (!lines.some((i) => i.fiscalRegime === "reav")) return;
      if (!l.reservation || l.reservation.status !== "paid") return { skip: "reserva anulada" };
      const [existing] = await l.d.select({ id: reavExpedients.id }).from(reavExpedients).where(eq(reavExpedients.invoiceId, l.invoice.id)).limit(1);
      if (existing) return;
      await (await crm()).createQuoteReavExpedient({ quote: l.quote, lead: l.lead, items: lines, invoiceId: l.invoice.id, reservationId: l.reservation.id, serviceDate: serviceDateOf(l), invoiceNumber: l.invoice.invoiceNumber, pdfUrl: l.invoice.pdfUrl, actor: STRIPE_ACTOR });
    }),
    // La nota de GoHighLevel no tiene clave (repetirla la duplica): como mucho una vez; sin confirmar, «desconocido»
    quote_ghl: {
      mode: "at_most_once",
      run: invoiced(async (l) => {
        const ghlContactId = (l.lead as { ghlContactId?: string | null }).ghlContactId;
        const credentials = (await getGHLCredentials()) ?? undefined;
        if (!ghlContactId || !credentials) return { skip: "sin contacto o sin GoHighLevel" };
        if (await ghlBlockedInTrial("quote_sync")) return { skip: "GoHighLevel no disponible en la prueba" };
        const ok = await syncLeadUrlsToGHL({
          ghlContactId,
          quoteUrl: l.quote.paymentLinkToken ? `${publicBaseUrl()}/presupuesto/${l.quote.paymentLinkToken}` : undefined,
          invoiceUrl: l.invoice.pdfUrl ?? undefined,
          invoiceNumber: l.invoice.invoiceNumber,
          quoteNumber: l.quote.quoteNumber,
          credentials,
        });
        if (!ok) throw new Error("GoHighLevel no confirmó la actualización del contacto");
      }),
    },
    quote_activity: {
      mode: "transactional",
      run: async (e, tx) => {
        const quoteId = Number(e.subjectId);
        const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
        const [invoice] = await tx.select().from(invoices).where(eq(invoices.quoteId, quoteId)).orderBy(asc(invoices.id)).limit(1);
        if (!quote || !invoice) return { skip: "presupuesto sin factura" };
        const actor = { actorId: STRIPE_ACTOR.id, actorName: STRIPE_ACTOR.name, createdAt: new Date(e.createdAt) };
        await tx.insert(crmActivityLog).values([
          { entityType: "quote", entityId: quoteId, action: "payment_confirmed", details: { invoiceId: invoice.id, reservationId: invoice.reservationId }, ...actor },
          { entityType: "lead", entityId: quote.leadId, action: "opportunity_won", details: { quoteId }, ...actor },
        ]);
      },
    },

    mail_quote_confirm: mailEffect(invoiced(async (l, e) => {
      const blocked = quoteBlock(l);
      if (blocked) return { skip: blocked };
      // El PDF va antes; tras varios intentos el correo sale sin él, como siempre
      if (!l.invoice.pdfUrl && e.attempts < 3) throw waitFor("el PDF de la factura");
      return confirmationMail(l, e, { bookingDate: serviceDateOf(l) });
    })),
    mail_quote_internal: mailEffect(invoiced(async (l, e) => {
      if (!(await getBusinessEmail("reservations"))) return { skip: "sin buzón de reservas" };
      const key = mailKey(e);
      const sent = await (await crm()).sendInternalNotification({ clientName: l.lead.name, clientEmail: l.lead.email, clientPhone: l.lead.phone, reservationRef: l.invoice.invoiceNumber, quoteTitle: l.quote.title, total: String(l.invoice.total), paidAt: l.invoice.issuedAt, reservationId: l.invoice.reservationId ?? 0, idempotencyKey: key });
      return confirmMail(key, sent);
    })),
    mail_quote_phase1: mailEffect(async (e) => {
      const l = await load(Number(e.subjectId));
      if (!l?.lead?.email) return { skip: "sin correo de cliente" };
      if (l.quote.status !== "aceptado") return { skip: `${BLOCKED}el plan ya no está activo` };
      const [r] = await l.d.select().from(reservations).where(eq(reservations.quoteId, l.quote.id)).orderBy(asc(reservations.id)).limit(1);
      const blocked = r ? serviceBlock([serviceRow(l, r)]) : null;
      if (blocked) return { skip: blocked };
      const plan = await planOf(l);
      if (plan.some((i) => i.status === "pending" && i.dueDate && i.dueDate < madridToday())) return { skip: `${BLOCKED}instrucciones de pago caducadas (cuota vencida)` };
      const key = mailKey(e);
      const sent = await (await crm()).sendConfirmationEmail({ clientName: l.lead.name, clientEmail: l.lead.email, reservationRef: l.quote.quoteNumber ?? `PRES-${l.quote.id}`, quoteTitle: l.quote.title ?? `Presupuesto ${l.quote.quoteNumber}`, items: (l.quote.items as Line[]) ?? [], total: String(l.quote.total), invoiceUrl: null, installmentPlan: { installments: plan }, idempotencyKey: key });
      return sent.skipped ? { skip: "plantilla desactivada" } : confirmMail(key, sent.sent);
    }),
    mail_quote_final: mailEffect(invoiced(async (l, e) => {
      const blocked = quoteBlock(l);
      if (blocked) return { skip: blocked };
      if (!l.invoice.pdfUrl && e.attempts < 3) throw waitFor("el PDF de la factura");
      return confirmationMail(l, e, { installmentPlan: { installments: await planOf(l) } });
    })),
    mail_quote_redsys: mailEffect(invoiced(async (l, e) => {
      if (!l.reservation) return { skip: "sin reserva" };
      const blocked = quoteBlock(l);
      if (blocked) return { skip: blocked };
      const m = await redsysMail(l);
      if (!m.clientEmail) return { skip: "sin correo de cliente" };
      const key = mailKey(e);
      const sent = await sendRedsysQuoteCustomerMail({ quote: l.quote, clientEmail: m.clientEmail, html: m.html, contactEmail: m.contactEmail, idempotencyKey: key });
      return sent.skipped ? { skip: "plantilla desactivada" } : confirmMail(key, sent.sent);
    })),
    mail_quote_redsys_copy: mailEffect(invoiced(async (l, e) => {
      if (!l.reservation) return { skip: "sin reserva" };
      const blocked = quoteBlock(l);
      if (blocked) return { skip: blocked };
      const m = await redsysMail(l);
      if (!m.contactEmail) return { skip: "sin buzón de reservas" };
      const key = mailKey(e);
      return confirmMail(key, await sendRedsysQuoteCompanyCopy({ quote: l.quote, clientName: m.clientName, html: m.html, to: m.contactEmail, idempotencyKey: key }));
    })),
  };
}
