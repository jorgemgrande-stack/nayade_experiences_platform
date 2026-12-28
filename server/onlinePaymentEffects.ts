/**
 * Efectos de un cobro en línea de una reserva, sacados de `redsysRoutes.ts` para que los ejecuten igual la ruta y el libro
 * de efectos (`paymentRecovery/handlers`). Cada función es idempotente o lleva su guarda; los fallos se lanzan y decide
 * quien llama. Ninguna cobra ni devuelve.
 */
import { and, eq } from "drizzle-orm";
import { invoices, leads, quotes, reavDocuments, reavExpedients, reservations } from "../drizzle/schema";
import { buildConfirmationHtml } from "./emailTemplates";
import { sendEmail } from "./mailer";
import { sendManagedEmail, logDirectEmail } from "./emailManager";
import { chargedInvoiceAmounts, QUOTE_DISCOUNT_REASON } from "./invoiceCalc";
import { invoiceClientForQuote } from "./invoiceClient";
import { reservationProductFromQuoteItems } from "./reservationUtils";
import { brandName, brandSetting } from "./tenantBrand";
import { attachReavDocument, createReavExpedient, getAllReservationsByMerchantOrder, getGHLCredentials, postConfirmOperation } from "./db";
import { calcularREAVSimple, validarConfiguracionREAV } from "./reav";
import { publicBaseUrl } from "./_core/productIdentity";
import { integrationEnv } from "./_core/tenantConfig";
import { legacyDb } from "./_core/legacyDb";
import { sendCapiEvent } from "./metaCapiRoute";
import { createGHLContact, ghlBlockedInTrial, syncLeadUrlsToGHL, triggerGHLWorkflow } from "./ghl";
import { ensureDocumentCounter, generateDocumentNumberInTx } from "./documentNumbers";
import { issuerSnapshotForNewInvoice } from "./issuerSnapshot";
import { onlineReservationTaxRate, type onlineReservationKind } from "./onlineReservationFiscal";

const _db = legacyDb();
type Reservation = typeof reservations.$inferSelect;

const serviceDateOf = (resv: Reservation) =>
  /^\d{4}-\d{2}-\d{2}$/.test(resv.bookingDate ?? "") ? resv.bookingDate : new Date(resv.paidAt ?? Date.now()).toISOString().split("T")[0];

/** Booking operativo y transacción contable de una línea cobrada. */
export async function postConfirmForReservation(resv: Reservation, provider: "redsys" | "stripe") {
  const isStripe = provider === "stripe";
  return postConfirmOperation({
    reservationId: resv.id,
    productId: resv.productId,
    productName: resv.productName,
    serviceDate: serviceDateOf(resv),
    people: resv.people,
    amountCents: resv.amountPaid ?? resv.amountTotal,
    customerName: resv.customerName,
    customerEmail: resv.customerEmail ?? "",
    customerPhone: resv.customerPhone,
    totalAmount: (resv.amountPaid ?? resv.amountTotal) / 100,
    paymentMethod: isStripe ? "otro" : "tarjeta_redsys",
    saleChannel: "online",
    reservationRef: resv.merchantOrder,
    description: `Pago con tarjeta — ${resv.merchantOrder} — ${resv.productName}`,
    quoteId: resv.quoteId ?? null,
    sourceChannel: isStripe ? "otro" : "redsys",
  });
}

/** Expediente REAV (y su documento) de una línea directa con régimen REAV. */
export async function ensureDirectReavExpedient(resv: Reservation): Promise<void> {
  const { getExperienceById } = await import("./db");
  // Un expediente ya creado y sin enlazar (aviso cortado a medias) se reutiliza
  const [orphanReav] = await _db.select({ id: reavExpedients.id }).from(reavExpedients).where(eq(reavExpedients.reservationId, resv.id)).limit(1);
  if (orphanReav) {
    await _db.update(reservations).set({ reavExpedientId: orphanReav.id } as any).where(eq(reservations.id, resv.id));
    const [doc] = await _db.select({ id: reavDocuments.id }).from(reavDocuments).where(and(eq(reavDocuments.expedientId, orphanReav.id), eq(reavDocuments.side, "client"))).limit(1);
    if (!doc) await attachOnlineReavDocument(orphanReav.id, resv);
    return;
  }
  const product = await getExperienceById(resv.productId);
  if (!product || (product as any).fiscalRegime !== "reav") return;
  const amountEuros = (resv.amountPaid ?? resv.amountTotal) / 100;

  // P3+P4: validar config antes de crear expediente — nunca usar 60/40 silencioso
  const configErrors = validarConfiguracionREAV(product as any);
  if (configErrors.length > 0) {
    console.error(`[Redsys IPN] Producto ${resv.productId} (${resv.productName}) tiene config REAV inválida — expediente NO creado: ${configErrors.join("; ")}`);
    return;
  }
  const reavProviderPct = parseFloat(String((product as any).providerPercent));
  const reavMargenPct = parseFloat(String((product as any).agencyMarginPercent));
  const reavCalcOnline = calcularREAVSimple(amountEuros, reavProviderPct, reavMargenPct);
  const reavResult = await createReavExpedient({
    reservationId: resv.id,
    serviceDescription: resv.productName,
    serviceDate: serviceDateOf(resv),
    numberOfPax: resv.people,
    saleAmountTotal: String(amountEuros.toFixed(2)),
    providerCostEstimated: String(reavCalcOnline.costeProveedor),
    agencyMarginEstimated: String(reavCalcOnline.margenAgencia),
    clientName: resv.customerName ?? undefined,
    clientEmail: resv.customerEmail ?? undefined,
    clientPhone: resv.customerPhone ?? undefined,
    channel: "online",
    sourceRef: resv.merchantOrder,
    internalNotes: [
      `Expediente creado automáticamente tras pago online Redsys.`,
      `Reserva: ${resv.merchantOrder}`,
      resv.customerName ? `Cliente: ${resv.customerName}` : null,
      resv.customerEmail ? `Email: ${resv.customerEmail}` : null,
      resv.customerPhone ? `Teléfono: ${resv.customerPhone}` : null,
      `Importe: ${amountEuros.toFixed(2)}€`,
    ].filter(Boolean).join(" · "),
  });
  await _db.update(reservations).set({ reavExpedientId: reavResult.id } as any).where(eq(reservations.id, resv.id));
  await attachOnlineReavDocument(reavResult.id, resv);
  console.log(`[Redsys IPN] Expediente REAV ${reavResult.expedientNumber} creado para reserva ${resv.id} (${resv.productName})`);
}

const attachOnlineReavDocument = (expedientId: number, resv: Reservation) =>
  attachReavDocument({
    expedientId,
    side: "client",
    docType: "otro",
    title: `Confirmación de reserva ${resv.merchantOrder}`,
    fileUrl: `/reserva/ok?order=${resv.merchantOrder}`,
    mimeType: "text/html",
    notes: `Confirmación de pago online generada automáticamente. Producto: ${resv.productName}.`,
  });

/**
 * Factura de una compra directa (sin presupuesto). Número, factura y vínculo en UNA transacción con la reserva bloqueada:
 * si ya tiene factura no se emite otra (`null`).
 */
export async function issueDirectReservationInvoice(resv: Reservation, payMethod: "tarjeta_redsys" | "otro", ownKind: ReturnType<typeof onlineReservationKind>): Promise<string | null> {
  const { getExperienceById } = await import("./db");
  const productForInv = ownKind ? null : await getExperienceById(resv.productId);
  const totalEur = (resv.amountPaid ?? resv.amountTotal) / 100;
  const productTaxRate = ownKind
    ? await onlineReservationTaxRate(ownKind, resv.id)
    : productForInv ? parseFloat(String((productForInv as any).taxRate ?? "21")) : 21;
  const isReavProduct = !ownKind && !!productForInv && (productForInv as any).fiscalRegime === "reav";
  const effectiveTaxRate = isReavProduct ? 0 : productTaxRate;
  const subtotal = effectiveTaxRate > 0 ? totalEur / (1 + effectiveTaxRate / 100) : totalEur;
  const taxAmount = totalEur - subtotal;

  const peopleLabel = (resv.people ?? 0) > 1 ? ` (${resv.people} personas)` : "";
  const now = new Date();
  const issuerSnap = await issuerSnapshotForNewInvoice();
  await ensureDocumentCounter("factura");
  // Número, factura y vínculo en UNA transacción con la reserva bloqueada: avisos simultáneos emiten una sola, y un
  // corte a medias no deja factura sin enlazar
  return _db.transaction(async (tx) => {
    const [locked] = await tx.select({ invoiceId: reservations.invoiceId }).from(reservations).where(eq(reservations.id, resv.id)).for("update");
    if (!locked || locked.invoiceId) return null;
    const invoiceNumber = await generateDocumentNumberInTx(tx, "factura", "redsys:online", "system", async (candidate) => {
      const [hit] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, candidate)).limit(1);
      return !!hit;
    });
    const [invResult] = await tx.insert(invoices).values({
      issuerSnapshot: issuerSnap,
      invoiceNumber,
      reservationId: resv.id,
      clientName: resv.customerName ?? "Cliente",
      clientEmail: resv.customerEmail ?? "",
      clientPhone: resv.customerPhone ?? null,
      itemsJson: [{
        description: `${resv.productName}${peopleLabel}`,
        quantity: 1,
        unitPrice: parseFloat(totalEur.toFixed(2)),
        total: parseFloat(totalEur.toFixed(2)),
        fiscalRegime: isReavProduct ? "reav" : "general",
        taxRate: effectiveTaxRate,
      }] as any,
      subtotal: subtotal.toFixed(2),
      taxRate: effectiveTaxRate.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      total: totalEur.toFixed(2),
      status: "cobrada",
      paymentMethod: payMethod,
      issuedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const invoiceId = (invResult as { insertId: number }).insertId;

    await tx.update(reservations)
      .set({ invoiceId, invoiceNumber, updatedAt: Date.now() } as any)
      .where(eq(reservations.id, resv.id));
    return invoiceNumber;
  });
}

/** Purchase de Meta CAPI (Meta lo deduplica por `event_id`). Quien llama comprueba el consentimiento. */
export async function sendPurchaseCapi(reservation: Reservation, merchantOrder: string): Promise<void> {
  const resv = reservation as any;
  // Separar nombre en firstName/lastName para mejor EMQ
  const nameParts = (reservation.customerName ?? "").trim().split(/\s+/);
  const firstName = nameParts[0] ?? undefined;
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : undefined;
  await sendCapiEvent({
    event_name: 'Purchase',
    event_id: `purchase_${merchantOrder}`,
    event_source_url: publicBaseUrl(),
    custom_data: {
      content_ids: [String(reservation.productId ?? reservation.id)],
      content_name: resv.productName ?? undefined,
      content_type: 'product',
      value: (reservation.amountTotal ?? 0) / 100,
      currency: 'EUR',
      order_id: merchantOrder,
      num_items: resv.people ?? 1,
    },
    // IP y UA del usuario original (capturados al crear la reserva, no los de Redsys)
    client_ip: resv.clientIpAddress ?? undefined,
    client_user_agent: resv.clientUserAgent ?? undefined,
    user_data: {
      email: reservation.customerEmail ?? undefined,
      phone: reservation.customerPhone ?? undefined,
      firstName,
      lastName,
      country: 'ES',
      // fbp/fbc persistidos al crear la reserva (con consent del usuario)
      fbp: resv.fbp ?? undefined,
      fbc: resv.fbc ?? undefined,
      // external_id = merchantOrder hasheado — permite matching y conversiones offline
      external_id: merchantOrder,
    },
  });
  console.log(`[Meta CAPI] Purchase enviado para ${merchantOrder} — fbp=${!!resv.fbp} fbc=${!!resv.fbc} ip=${!!resv.clientIpAddress}`);
}

/**
 * Contacto y flujo de GoHighLevel de una compra directa. El flujo no tiene clave: repetirlo lo dispara otra vez.
 * Devuelve lo que GHL no confirmó (vacío = todo aceptado o no había nada que enviar).
 */
export async function syncOnlinePurchaseToGhl(merchantOrder: string): Promise<string[]> {
  const failed: string[] = [];
  const ghlCreds = await getGHLCredentials();
  if (!ghlCreds || (await ghlBlockedInTrial("sync_online_purchase"))) {
    console.log("[Redsys IPN] GHL no disponible — saltando integración GHL para compra online");
    return failed;
  }
  const allOnlineReservations = await getAllReservationsByMerchantOrder(merchantOrder);
  for (const resv of allOnlineReservations) {
    if ((resv as any).channel !== "ONLINE_DIRECTO" || resv.quoteId) continue;
    const ghlContactId = await createGHLContact({
      name: resv.customerName ?? "Cliente",
      email: resv.customerEmail ?? undefined,
      phone: resv.customerPhone ?? undefined,
      tags: ["reserva_confirmada", "compra_online"],
    }, ghlCreds);
    if (!ghlContactId) {
      failed.push("contacto");
      continue;
    }
    console.log(`[Redsys IPN] GHL contacto upserted para ${resv.customerEmail}: ${ghlContactId}`);
    // Sincronizar presupuesto_url (público) en el contacto para que el
    // workflow WhatsApp pueda usar {{contact.presupuesto_url}}.
    const publicToken = (resv as any).publicToken;
    if (publicToken) {
      syncLeadUrlsToGHL({
        ghlContactId,
        quoteUrl: `${publicBaseUrl()}/presupuesto/${publicToken}`,
        email: resv.customerEmail ?? undefined,
        phone: resv.customerPhone ?? undefined,
        credentials: ghlCreds,
      });
    }
    const webhookUrl = integrationEnv("GHL_RESERVATION_WEBHOOK_URL");
    if (webhookUrl) {
      const triggered = await triggerGHLWorkflow(webhookUrl, {
        contactId: ghlContactId,
        reservationId: resv.id,
        reservationNumber: (resv as any).reservationNumber,
        merchantOrder: resv.merchantOrder,
        productName: resv.productName,
        bookingDate: resv.bookingDate,
        people: resv.people,
        amountPaid: resv.amountPaid ?? resv.amountTotal,
        customerName: resv.customerName,
        customerEmail: resv.customerEmail,
        customerPhone: resv.customerPhone,
      });
      if (!triggered) failed.push("flujo");
      else console.log(`[Redsys IPN] GHL workflow disparado para ${resv.merchantOrder}`);
    }
  }
  return failed;
}

type Quote = typeof quotes.$inferSelect;
type QuoteItem = { description: string; quantity: number; unitPrice: number; total: number; fiscalRegime?: string; taxRate?: number };
type Tx = Parameters<Parameters<typeof _db.transaction>[0]>[0];

/**
 * Factura del presupuesto pagado de una vez por Redsys. `null` = otro camino ya lo cobró o lo facturó: no se emite otra.
 * `inTx` corre en la misma transacción que la factura y el cambio de estado.
 */
export async function issueRedsysQuoteInvoice(reservation: Reservation, quote: Quote, merchantOrder: string, payMethod: "tarjeta_redsys" | "otro", inTx?: (tx: Tx) => Promise<void>) {
  const [lead] = await _db.select().from(leads).where(eq(leads.id, quote.leadId)).limit(1);
  const now = new Date();
  const items = (quote.items as QuoteItem[]) ?? [];
  // La factura es lo cobrado: el descuento del presupuesto reduce base e IVA de cada tipo
  const charged = (reservation.amountPaid ?? 0) > 0 ? Number(reservation.amountPaid) / 100 : Number(quote.total);
  const amounts = chargedInvoiceAmounts(items, charged);
  const { total, subtotal, taxAmount } = amounts;
  const breakdown = amounts.taxBreakdown;

  // Producto principal + actividades extra del presupuesto. Garantiza
  // que una reserva multi-línea conserve TODAS sus actividades en
  // Operaciones (calendario y actividades del día).
  const product = reservationProductFromQuoteItems(
    items, (items as { productId?: number }[]).find((i) => i.productId)?.productId ?? reservation.productId ?? 0);

  // Datos fiscales del cliente vinculado al presupuesto (NIF, nombre fiscal y dirección)
  const billTo = await invoiceClientForQuote(_db, quote, { name: lead?.name ?? reservation.customerName, email: lead?.email ?? reservation.customerEmail, phone: lead?.phone ?? reservation.customerPhone });
  // Número, factura, vínculo con la reserva y estado del presupuesto en UNA transacción con el presupuesto bloqueado:
  // si otro camino (cobro manual, Stripe, recuperación) ya lo cobró o lo facturó, aquí NO se emite una segunda factura.
  const issuerSnapshot = await issuerSnapshotForNewInvoice();
  await ensureDocumentCounter("factura");
  const issued = await _db.transaction(async (tx) => {
    const [locked] = await tx.select().from(quotes).where(eq(quotes.id, quote.id)).for("update");
    if (!locked || locked.paidAt) return null;
    const [already] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.quoteId, quote.id)).limit(1);
    if (already) return null;
    const invoiceNumber = await generateDocumentNumberInTx(tx, "factura", "redsys:ipn", "system", async (candidate) => {
      const [hit] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, candidate)).limit(1);
      return !!hit;
    });
    const [res] = await tx.insert(invoices).values({
      issuerSnapshot,
      invoiceNumber,
      quoteId: quote.id,
      reservationId: reservation.id,
      ...billTo,
      itemsJson: items as any,
      subtotal: String(subtotal),
      discount: String(amounts.discount),
      discountReason: amounts.discount > 0 ? QUOTE_DISCOUNT_REASON : null,
      taxRate: String(amounts.taxRate),
      taxAmount: String(taxAmount),
      taxBreakdown: breakdown.length > 0 ? breakdown : undefined,
      total: String(total),
      status: "cobrada",
      paymentMethod: payMethod,
      issuedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const invoiceId = (res as { insertId: number }).insertId;
    await tx.update(reservations).set({
      productId: product.productId,
      extrasJson: product.extrasJson,
      invoiceId,
      invoiceNumber,
      updatedAt: Date.now(),
    } as any).where(eq(reservations.id, reservation.id));
    await tx.update(quotes).set({
      status: "aceptado",
      paidAt: now,
      redsysOrderId: merchantOrder,
      invoiceNumber,
      // El enlace se conserva: al volver a abrirlo se ve «pagado» (paidAt impide cobrarlo dos veces)
      updatedAt: now,
    }).where(eq(quotes.id, quote.id));
    if (lead) {
      await tx.update(leads).set({ opportunityStatus: "ganada", status: "convertido", updatedAt: now }).where(eq(leads.id, lead.id));
    }
    await inTx?.(tx);
    return { invoiceNumber, invoiceId };
  });
  return issued && { ...issued, lead, items, subtotal, taxAmount, total };
}

export function redsysQuoteConfirmationHtml(p: { reservation: Reservation; quote: Quote; clientName: string; invoiceNumber: string; items: QuoteItem[]; subtotal: number | string; taxAmount: number | string; total: number | string; contactEmail: string }): string {
  // Preferir el token de la reserva (todos los canales), fallback al token del presupuesto.
  const token = (p.reservation as any).publicToken ?? p.quote.paymentLinkToken;
  return buildConfirmationHtml({
    clientName: p.clientName,
    reservationRef: p.invoiceNumber,
    quoteNumber: p.quote.quoteNumber,
    quoteTitle: p.quote.title ?? `Presupuesto ${p.quote.quoteNumber}`,
    items: p.items,
    subtotal: String(p.subtotal),
    taxAmount: String(p.taxAmount),
    total: String(p.total),
    bookingDate: p.reservation.bookingDate ?? undefined,
    selectedTime: (p.reservation as any).selectedTime ?? undefined,
    contactEmail: p.contactEmail,
    contactPhone: brandSetting("brand_support_phone", ""),
    reservationUrl: token ? `${publicBaseUrl()}/presupuesto/${token}` : undefined,
  });
}

export async function sendRedsysQuoteCustomerMail(p: { quote: Quote; clientEmail: string; html: string; contactEmail: string; idempotencyKey?: string }) {
  return sendManagedEmail({
    templateKey: "confirmation",
    triggerEvent: "redsys_payment_confirmed",
    recipientEmail: p.clientEmail,
    subject: `? Reserva confirmada — ${p.quote.quoteNumber} — ${brandName()}`,
    html: p.html,
    relatedEntityType: "quote",
    relatedEntityId: p.quote.id,
    quoteId: p.quote.id,
    extraCc: p.contactEmail,
    ...(p.idempotencyKey ? { idempotencyKey: p.idempotencyKey } : {}),
  });
}

export async function sendRedsysQuoteCompanyCopy(p: { quote: Quote; clientName: string; html: string; to: string; idempotencyKey?: string }): Promise<boolean> {
  const subject = `[COPIA] Reserva confirmada — ${p.quote.quoteNumber} — ${p.clientName}`;
  const sent = await sendEmail({ to: p.to, subject, html: p.html, category: "operational", ...(p.idempotencyKey ? { idempotencyKey: p.idempotencyKey } : {}) });
  logDirectEmail({ templateKey: "confirmation", triggerEvent: "redsys_payment_confirmed_admin_copy", recipientEmail: p.to, subject, sent: !!sent, isAutomatic: true }).catch(() => {});
  return !!sent;
}
