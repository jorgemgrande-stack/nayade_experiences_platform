/**
 * Pedidos de la tienda online de una pyme (lógica de BD). Un pedido = las líneas de `reservations` con el mismo
 * número de pedido del pago (`merchantOrder`), canal ONLINE_DIRECTO y sin presupuesto. Estados, validación y textos
 * en shared/shopOrders.ts.
 *
 *  - `recordCheckoutDetails`: guarda los datos fiscales del comprador al iniciar el pago.
 *  - `finalizePaidShopOrder`: con el pago confirmado, vincula el cliente del CRM y emite UNA factura para todo el
 *    pedido (idempotente: si alguna línea ya tiene factura, no emite otra).
 *  - `sendShopOrderConfirmation` / `setOnlineOrderStage`: correos al comprador con la plantilla genérica.
 *  - `listOnlineOrders` / `getOnlineOrder`: panel.
 */
import { and, desc, eq, gte, inArray, isNull, like, lt, or, sql } from "drizzle-orm";
import { getDb } from "./db";
import { clients, compensationVouchers, crmActivityLog, discountCodes, discountCodeUses, experiences, invoices, reservations } from "../drizzle/schema";
import { DUPLICATE_WINDOW_MS, discountFromLog, fingerprintFromLog, type OrderDiscount } from "./shopCheckoutRules";
import {
  allowedStageChanges,
  billingFromLog,
  billingLogEntry,
  buyerCommentsFromNotes,
  canChangeStage,
  ORDER_STAGE_LABELS,
  stageEmailText,
  orderStageLabelIn,
  stageOfOrder,
  stageOfRow,
  stagePatch,
  STAGES_NOTIFIED,
  type OrderBilling,
  type OrderStage,
} from "../shared/shopOrders";
import { formatEuros } from "../shared/storefront";
import { siteUiText } from "../shared/siteUiText";
import { consentFromLog, participantsFromLog } from "../shared/checkoutExtras";
import { ensureOrderLocale, resolveBuyerLocale } from "./checkoutExtrasDb";
import { buildVoucherPdf, hasVoucher, lineDate, localizedLineNames, orderViewUrl, orderVoucherUrl } from "./orderDocuments";
import { companyPurchaseLocales, purchaseTextLocale } from "./operationLocale";
import { chargedInvoiceAmounts } from "./invoiceCalc";
import { chosenSessionLines } from "../shared/recurringSessions";
import { issuerSnapshotForNewInvoice } from "./issuerSnapshot";

type Row = typeof reservations.$inferSelect;

const eur = (cents: number | null | undefined) => formatEuros((Number(cents) || 0) / 100) ?? "0,00 €";

/** Condición de las líneas de pedidos de la tienda (pago online directo, sin presupuesto). */
const onlineShop = () => and(eq(reservations.channel, "ONLINE_DIRECTO"), isNull(reservations.quoteId));

// ─── Pago ────────────────────────────────────────────────────────────────────

/** Datos fiscales del comprador en el historial de cada línea del pedido (sin columnas nuevas). */
export async function recordCheckoutDetails(merchantOrder: string, billing: OrderBilling | null): Promise<void> {
  if (!billing) return;
  const db = await getDb();
  if (!db) return;
  const rows = await db.select({ id: reservations.id, changesLog: reservations.changesLog }).from(reservations).where(eq(reservations.merchantOrder, merchantOrder));
  const entry = billingLogEntry(billing, Date.now());
  for (const r of rows) {
    const log = Array.isArray(r.changesLog) ? r.changesLog : [];
    await db.update(reservations).set({ changesLog: [...log, entry] }).where(eq(reservations.id, r.id));
  }
}

export interface FinalizeResult {
  clientId: number | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  created: boolean;
}

/** Cliente del CRM del comprador: el de su correo o uno nuevo; completa NIF y dirección si faltaban. */
async function linkClient(rows: Row[], billing: OrderBilling | null): Promise<number | null> {
  const db = await getDb();
  const first = rows[0];
  const email = (first?.customerEmail ?? "").trim().toLowerCase();
  if (!db || !first || !email) return null;
  let [client] = await db.select().from(clients).where(eq(clients.email, email)).limit(1);
  if (!client) {
    try {
      await db.insert(clients).values({ source: "tienda", name: first.customerName, email, phone: first.customerPhone ?? "", company: billing?.name ?? "", nif: billing?.nif ?? "", address: billing?.address ?? null, tags: [], isConverted: true, totalBookings: 0 });
    } catch {
      /* creado a la vez por otra petición: se lee abajo */
    }
    [client] = await db.select().from(clients).where(eq(clients.email, email)).limit(1);
    if (!client) return null;
  } else {
    const patch: Partial<typeof clients.$inferInsert> = { isConverted: true };
    if (billing && !(client.nif ?? "").trim()) patch.nif = billing.nif;
    if (billing?.address && !(client.address ?? "").trim()) patch.address = billing.address;
    if (billing?.name && !(client.company ?? "").trim()) patch.company = billing.name;
    if (!(client.phone ?? "").trim() && first.customerPhone) patch.phone = first.customerPhone;
    await db.update(clients).set(patch).where(eq(clients.id, client.id));
  }
  await db.update(reservations).set({ clientId: client.id }).where(and(inArray(reservations.id, rows.map((r) => r.id)), isNull(reservations.clientId)));
  return client.id;
}

/** Tipo de IVA de cada producto (21 si no consta). */
async function taxRates(productIds: number[]): Promise<Map<number, number>> {
  const db = await getDb();
  const out = new Map<number, number>();
  if (!db || !productIds.length) return out;
  const rows = await db.select({ id: experiences.id, taxRate: experiences.taxRate, fiscalRegime: experiences.fiscalRegime }).from(experiences).where(inArray(experiences.id, productIds));
  for (const r of rows) {
    const t = Number(r.taxRate ?? 21);
    out.set(r.id, r.fiscalRegime === "reav" ? 0 : Number.isFinite(t) ? t : 21);
  }
  return out;
}

/** Líneas de la factura de un pedido (importes con IVA incluido, como en la tienda). */
export function invoiceLinesFor(rows: Pick<Row, "productId" | "productName" | "people" | "amountTotal">[], rates: Map<number, number>) {
  return rows.map((r) => {
    const total = Math.round(Number(r.amountTotal) || 0) / 100;
    const qty = Math.max(1, Number(r.people) || 1);
    return { description: r.productName, quantity: qty, unitPrice: Math.round((total / qty) * 100) / 100, total, fiscalRegime: "general" as const, taxRate: rates.get(r.productId) ?? 21 };
  });
}

/**
 * Pedido pagado: cliente vinculado y una factura cobrada para todo el pedido. Idempotente: con factura en alguna
 * línea solo completa el vínculo del cliente.
 */
export async function finalizePaidShopOrder(merchantOrder: string, paymentMethod: "tarjeta_redsys" | "otro" = "tarjeta_redsys"): Promise<FinalizeResult> {
  const db = await getDb();
  if (!db) return { clientId: null, invoiceId: null, invoiceNumber: null, created: false };
  const rows = (await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop()))).filter((r) => r.status === "paid");
  if (!rows.length) return { clientId: null, invoiceId: null, invoiceNumber: null, created: false };
  const billing = rows.map((r) => billingFromLog(r.changesLog)).find(Boolean) ?? null;
  const clientId = await linkClient(rows, billing);
  // LMS: con el pago confirmado, las reglas de catálogo matriculan en lo contratado. Idempotente y nunca lanza: se ejecuta
  // también en las pasadas de recuperación (reintento del cobro, aviso repetido), así un fallo parcial se repara solo.
  // Con la licencia exigida (LEARNING_LICENSE_ENFORCED) y sin licencia `learning`, no se concede; el barrido lo recupera al volver la licencia.
  // Incluye las ampliaciones de acceso por módulo compradas desde el aula (idempotente y sin lanzar). Fachada: server/academy/events.ts
  await (await import("./academy/events")).academyEvents.orderPaid(merchantOrder);
  // Sesiones recurrentes de compra permanente (MORNING IMPULSE): derecho de participación y aviso (idempotente y sin lanzar)
  await (await import("./recurringSessionsDb")).grantRecurringFromOrder(merchantOrder);
  const existing = rows.find((r) => r.invoiceId);
  if (existing) return { clientId, invoiceId: existing.invoiceId, invoiceNumber: existing.invoiceNumber, created: false };

  const items = invoiceLinesFor(rows, await taxRates(Array.from(new Set(rows.map((r) => r.productId)))));
  const paidCents = rows.reduce((s, r) => s + (Number(r.amountPaid) || 0), 0);
  const charged = paidCents > 0 ? paidCents / 100 : items.reduce((s, i) => s + i.total, 0);
  const a = chargedInvoiceAmounts(items, charged);
  const { ensureDocumentCounter, generateDocumentNumberInTx } = await import("./documentNumbers");
  const now = new Date();
  const first = rows[0];
  const ids = rows.map((r) => r.id);
  const issuerSnapshot = await issuerSnapshotForNewInvoice();
  await ensureDocumentCounter("factura");
  // Número, factura y vínculo en UNA transacción con las líneas bloqueadas: avisos simultáneos emiten una sola, y un corte
  // a medias no deja factura sin enlazar
  return db.transaction(async (tx): Promise<FinalizeResult> => {
    const locked = await tx.select({ invoiceId: reservations.invoiceId, invoiceNumber: reservations.invoiceNumber }).from(reservations).where(inArray(reservations.id, ids)).for("update");
    const issued = locked.find((r) => r.invoiceId);
    if (issued) return { clientId, invoiceId: issued.invoiceId, invoiceNumber: issued.invoiceNumber, created: false };
    const invoiceNumber = await generateDocumentNumberInTx(tx, "factura", "tienda:pedido", "system", async (candidate) => {
      const [hit] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, candidate)).limit(1);
      return !!hit;
    });
    const [res] = await tx.insert(invoices).values({
      issuerSnapshot,
      invoiceNumber,
      reservationId: first.id,
      clientName: billing?.name || first.customerName || "Cliente",
      clientEmail: first.customerEmail ?? "",
      clientPhone: first.customerPhone ?? null,
      clientNif: billing?.nif ?? null,
      clientAddress: billing?.address ?? null,
      itemsJson: items,
      subtotal: a.subtotal.toFixed(2),
      discount: a.discount.toFixed(2),
      discountReason: a.discount > 0 ? "Código de descuento" : null,
      taxRate: a.taxRate.toFixed(2),
      taxAmount: a.taxAmount.toFixed(2),
      taxBreakdown: a.taxBreakdown.length ? a.taxBreakdown : undefined,
      total: a.total.toFixed(2),
      status: "cobrada",
      paymentMethod,
      issuedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const invoiceId = (res as unknown as { insertId: number }).insertId;
    await tx.update(reservations).set({ invoiceId, invoiceNumber, updatedAt: Date.now() }).where(inArray(reservations.id, ids));
    return { clientId, invoiceId, invoiceNumber, created: true };
  });
}

// ─── Correos al comprador ────────────────────────────────────────────────────

/** ¿Llegan los correos a los compradores? En la prueba gratuita solo salen a los buzones de la empresa. */
export async function buyerEmailsEnabled(): Promise<boolean> {
  try {
    const { currentCommercialState } = await import("./trialRestrictions");
    return !(await currentCommercialState()).restricted;
  } catch {
    return false;
  }
}

/**
 * Datos opcionales por línea que otra pieza puede aportar sin tocar esta (p. ej. la edición y el punto de encuentro
 * cuando el pedido quede ligado a una convocatoria): si no hay dato, el correo no enseña el campo.
 */
export type OrderLineEmailExtras = { edition?: string | null; meetingPoint?: string | null };

async function orderEmail(rows: Row[], o: { title: string; badge: string; intro: string; statusLabel?: string; withTotals: boolean; locale?: string; extras?: Map<number, OrderLineEmailExtras>; manageUrl?: string | null; attachmentNote?: string | null }) {
  const { buildShopOrderEmailHtml } = await import("./emailTemplates");
  const first = rows[0];
  const lineCents = rows.reduce((s, r) => s + (Number(r.amountTotal) || 0), 0);
  const paidCents = rows.reduce((s, r) => s + (Number(r.amountPaid) || 0), 0);
  const discount = paidCents > 0 && paidCents < lineCents ? eur(lineCents - paidCents) : null;
  const names = await localizedLineNames(rows, o.locale ?? "es");
  return buildShopOrderEmailHtml({
    manageUrl: o.manageUrl ?? null,
    attachmentNote: o.attachmentNote ?? null,
    title: o.title,
    badge: o.badge,
    locale: o.locale,
    customerName: first.customerName,
    orderNumber: first.merchantOrder,
    intro: o.intro,
    lines: rows.map((r) => {
      const x = o.extras?.get(r.id);
      return { name: names.get(r.id) ?? r.productName, quantity: r.people ?? 1, total: eur(r.amountTotal), date: lineDate(r.bookingDate, o.locale ?? "es"), edition: x?.edition ?? null, meetingPoint: x?.meetingPoint ?? null, participants: participantsFromLog(r.changesLog), sessions: chosenSessionLines(r.changesLog, o.locale ?? "es") };
    }),
    total: o.withTotals ? eur(paidCents > 0 ? paidCents : lineCents) : null,
    discount: o.withTotals ? discount : null,
    invoiceNumber: first.invoiceNumber ?? null,
    statusLabel: o.statusLabel ?? null,
  });
}

/**
 * Correo con el bono (confirmación, reenvío o recordatorio) en un idioma. Si el PDF no se puede generar, el correo sale
 * igual con el enlace de gestión, desde el que se descarga después.
 */
async function voucherEmail(rows: Row[], locale: string, kind: "confirmation" | "reminder") {
  const { brandName } = await import("./tenantBrand");
  const ui = siteUiText(locale);
  const order = rows[0].merchantOrder;
  let attachments: { name: string; url: string; content: Buffer }[] = [];
  try {
    const pdf = await buildVoucherPdf(rows, locale);
    attachments = [{ name: pdf.name, content: pdf.content, url: orderVoucherUrl(order) }];
  } catch (e) {
    console.error("[shopOrders] No se pudo generar el bono:", (e as Error).message);
  }
  const reminder = kind === "reminder";
  const html = await orderEmail(rows, {
    title: reminder ? ui.emReminderTitle : ui.emConfirmedTitle,
    badge: ui.emBadgeOrder,
    intro: reminder ? ui.emReminderIntro : ui.emConfirmedIntro,
    withTotals: true,
    locale,
    manageUrl: orderViewUrl(order),
    attachmentNote: attachments.length ? ui.emVoucherNote : null,
  });
  const subject = `${reminder ? ui.emReminderSubject : ui.emConfirmedSubject} ${order} · ${brandName()}`;
  return { subject, html, attachments };
}

/** Confirmación del pedido pagado al comprador (plantilla «Confirmación de Pedido») y copia a la empresa. */
export async function sendShopOrderConfirmation(merchantOrder: string): Promise<{ sent: boolean }> {
  const db = await getDb();
  if (!db) return { sent: false };
  const rows = await paidOrderRows(merchantOrder);
  const first = rows[0];
  if (!first || first.confirmationEmailSentAt || !first.customerEmail) return { sent: false };
  // Se reserva el envío ANTES de generar el bono (tarda segundos): un reintento del pago que llegue entretanto no manda
  // otro correo. Si falla, se libera para que pueda reintentarse.
  const ids = rows.map((x) => x.id);
  const claim = await db.update(reservations).set({ confirmationEmailSentAt: new Date() }).where(and(inArray(reservations.id, ids), isNull(reservations.confirmationEmailSentAt)));
  if ((claim as unknown as Array<{ affectedRows?: number }> | undefined)?.[0]?.affectedRows === 0) return { sent: false };
  let mail: Awaited<ReturnType<typeof sendShopOrderBuyerMail>>;
  try {
    mail = await sendShopOrderBuyerMail(rows);
  } catch (e) {
    await db.update(reservations).set({ confirmationEmailSentAt: null }).where(inArray(reservations.id, ids));
    throw e;
  }
  // Copia a la empresa (buzón de pedidos): así se entera de la venta aunque el comprador no reciba el correo
  try {
    await sendShopOrderCompanyCopy(rows, mail.html);
  } catch {
    /* sin buzón de la empresa: solo el del comprador */
  }
  return { sent: !!mail.result.sent };
}

/** Líneas cobradas de un pedido de la tienda. */
export async function paidOrderRows(merchantOrder: string): Promise<Row[]> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return (await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop()))).filter((r) => r.status === "paid");
}

/** El correo del comprador con su bono (se genera al enviar; no se guarda). */
export async function sendShopOrderBuyerMail(rows: Row[], idempotencyKey?: string) {
  const first = rows[0];
  const { sendManagedEmail } = await import("./emailManager");
  const { locale } = await ensureOrderLocale(first.merchantOrder);
  const { subject, html, attachments } = await voucherEmail(rows, locale, "confirmation");
  const result = await sendManagedEmail({ templateKey: "reservation_confirm", triggerEvent: "shop_order_paid", recipientEmail: first.customerEmail!, subject, html, attachments, relatedEntityType: "reservation", relatedEntityId: first.id, reservationId: first.id, isAutomatic: true, ...(idempotencyKey ? { idempotencyKey } : {}) });
  return { result, html };
}

/** Copia del pedido a la empresa. `false` = no salió; `null` = no tiene buzón de pedidos. */
export async function sendShopOrderCompanyCopy(rows: Row[], html?: string, idempotencyKey?: string): Promise<boolean | null> {
  const first = rows[0];
  const { getBusinessEmail } = await import("./config");
  const copy = await getBusinessEmail("reservations");
  if (!copy) return null;
  const body = html ?? (await voucherEmail(rows, (await ensureOrderLocale(first.merchantOrder)).locale, "confirmation")).html;
  const { sendEmail } = await import("./mailer");
  const { logDirectEmail } = await import("./emailManager");
  const subject = `[Copia] Pedido ${first.merchantOrder} · ${first.customerName}`;
  const ok = await sendEmail({ to: copy, subject, html: body, category: "operational", ...(idempotencyKey ? { idempotencyKey } : {}) }).catch(() => false);
  logDirectEmail({ templateKey: "reservation_confirm", triggerEvent: "shop_order_paid_copy", recipientEmail: copy, subject, sent: !!ok, isAutomatic: true }).catch(() => {});
  return !!ok;
}

export interface ResendResult { sent: boolean; to: string; locale: string; orderLocale: string; attached: boolean }

/**
 * Reenvío de la confirmación con el bono, o recordatorio, desde el panel. Sale en el idioma del PEDIDO; si la persona
 * elige otro para este envío, queda registrado y el del pedido no cambia.
 */
export async function resendShopOrderEmail(merchantOrder: string, o: { kind: "confirmation" | "reminder"; locale?: string | null }, actor: { id: number; name: string | null }): Promise<ResendResult> {
  const db = await getDb();
  if (!db) throw new OrderStageError("No se puede acceder a los pedidos ahora mismo.");
  const all = await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop())).orderBy(reservations.id);
  if (!all.length) throw new OrderStageError("No se encuentra el pedido.");
  if (!hasVoucher(all)) throw new OrderStageError("Solo se puede enviar con el pedido pagado y sin cancelar.");
  const first = all[0];
  if (!first.customerEmail) throw new OrderStageError("El pedido no tiene correo del comprador.");
  const order = await ensureOrderLocale(merchantOrder);
  let locale = order.locale;
  if (o.locale) {
    const chosen = purchaseTextLocale(o.locale);
    if (!chosen || !(chosen === order.locale || (await companyPurchaseLocales()).allowed.includes(chosen))) throw new OrderStageError("Ese idioma no está publicado en tu empresa.");
    locale = chosen;
  }
  const rows = await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop())).orderBy(reservations.id);
  const { subject, html, attachments } = await voucherEmail(rows, locale, o.kind);
  const { sendManagedEmail } = await import("./emailManager");
  // Repetir el envío (doble clic, reintento) en el mismo minuto no duplica el correo; pasado ese minuto, sale de nuevo
  const idempotencyKey = `shop-resend:${merchantOrder}:${o.kind}:${locale}:${Math.floor(Date.now() / 60_000)}`;
  const r = await sendManagedEmail({ idempotencyKey, templateKey: "reservation_confirm", triggerEvent: o.kind === "reminder" ? "shop_order_reminder" : "shop_order_resend", recipientEmail: first.customerEmail, subject, html, attachments, relatedEntityType: "reservation", relatedEntityId: first.id, reservationId: first.id, sentByUserId: actor.id, forceCustomer: true });
  await db.insert(crmActivityLog).values({
    entityType: "reservation",
    entityId: first.id,
    action: "email_resent",
    actorId: actor.id,
    actorName: actor.name,
    details: { merchantOrder, kind: o.kind, to: first.customerEmail, subject, locale, orderLocale: order.locale, localeSource: locale === order.locale ? order.source : "operator", sent: !!r.sent },
    createdAt: new Date(),
  });
  return { sent: !!r.sent, to: first.customerEmail, locale, orderLocale: order.locale, attached: attachments.length > 0 };
}

// ─── Panel ───────────────────────────────────────────────────────────────────

export interface OnlineOrderSummary {
  merchantOrder: string;
  createdAt: number;
  customerName: string;
  customerEmail: string | null;
  items: number;
  productNames: string[];
  totalCents: number;
  stage: OrderStage;
  stageLabel: string;
  invoiceNumber: string | null;
}

function summarize(rows: Row[]): OnlineOrderSummary {
  const first = rows[0];
  const stage = stageOfOrder(rows);
  const lineCents = rows.reduce((s, r) => s + (Number(r.amountTotal) || 0), 0);
  const paidCents = rows.reduce((s, r) => s + (Number(r.amountPaid) || 0), 0);
  return {
    merchantOrder: first.merchantOrder,
    createdAt: Math.min(...rows.map((r) => Number(r.createdAt) || 0)),
    customerName: first.customerName,
    customerEmail: first.customerEmail ?? null,
    items: rows.reduce((s, r) => s + (r.people ?? 1), 0),
    productNames: rows.map((r) => r.productName),
    totalCents: paidCents > 0 ? paidCents : lineCents,
    stage,
    stageLabel: ORDER_STAGE_LABELS[stage],
    invoiceNumber: rows.find((r) => r.invoiceNumber)?.invoiceNumber ?? null,
  };
}

/** Pedidos online, más recientes primero. Se agrupan en memoria las últimas líneas (volumen de una pyme). */
export async function listOnlineOrders(f: { stage?: OrderStage | "all"; search?: string; limit?: number; offset?: number }): Promise<{ items: OnlineOrderSummary[]; total: number; counts: Record<OrderStage, number> }> {
  const db = await getDb();
  const counts = { pending_payment: 0, paid: 0, prepared: 0, delivered: 0, cancelled: 0, failed: 0 } as Record<OrderStage, number>;
  if (!db) return { items: [], total: 0, counts };
  const q = (f.search ?? "").trim();
  const where = q
    ? and(onlineShop(), or(like(reservations.merchantOrder, `%${q}%`), like(reservations.customerName, `%${q}%`), like(reservations.customerEmail, `%${q}%`), like(reservations.productName, `%${q}%`)))
    : onlineShop();
  const rows = await db.select().from(reservations).where(where).orderBy(desc(reservations.createdAt)).limit(2000);
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const g = groups.get(r.merchantOrder);
    if (g) g.push(r);
    else groups.set(r.merchantOrder, [r]);
  }
  const all = Array.from(groups.values()).map(summarize);
  for (const o of all) counts[o.stage]++;
  const filtered = f.stage && f.stage !== "all" ? all.filter((o) => o.stage === f.stage) : all;
  const offset = f.offset ?? 0;
  return { items: filtered.slice(offset, offset + (f.limit ?? 50)), total: filtered.length, counts };
}

export async function getOnlineOrder(merchantOrder: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop())).orderBy(reservations.id);
  if (!rows.length) return null;
  const s = summarize(rows);
  const first = rows[0];
  const lineCents = rows.reduce((sum, r) => sum + (Number(r.amountTotal) || 0), 0);
  const paidCents = rows.reduce((sum, r) => sum + (Number(r.amountPaid) || 0), 0);
  let clientId = rows.find((r) => r.clientId)?.clientId ?? null;
  if (!clientId && first.customerEmail) {
    const [c] = await db.select({ id: clients.id }).from(clients).where(eq(clients.email, first.customerEmail.toLowerCase())).limit(1);
    clientId = c?.id ?? null;
  }
  const invIds = Array.from(new Set(rows.map((r) => r.invoiceId).filter((x): x is number => !!x)));
  const invs = invIds.length ? await db.select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, status: invoices.status, total: invoices.total, pdfUrl: invoices.pdfUrl }).from(invoices).where(inArray(invoices.id, invIds)) : [];
  const history = rows
    .flatMap((r) => (Array.isArray(r.changesLog) ? r.changesLog : []))
    .filter((e) => e && e.action === "order_stage")
    .sort((a, b) => a.ts - b.ts)
    .filter((e, i, arr) => i === 0 || arr[i - 1].ts !== e.ts || arr[i - 1].to !== e.to);
  return {
    ...s,
    stageChanges: allowedStageChanges(s.stage),
    buyerEmails: await buyerEmailsEnabled(),
    customerPhone: first.customerPhone ?? null,
    billing: rows.map((r) => billingFromLog(r.changesLog)).find(Boolean) ?? null,
    comments: buyerCommentsFromNotes(first.notes),
    buyerLocale: await resolveBuyerLocale(first.changesLog),
    resendLocales: (await companyPurchaseLocales()).allowed,
    canResend: hasVoucher(rows),
    manageUrl: orderViewUrl(merchantOrder),
    voucherUrl: hasVoucher(rows) ? orderVoucherUrl(merchantOrder) : null,
    consent: rows.map((r) => consentFromLog(r.changesLog)).find(Boolean) ?? null,
    lines: rows.map((r) => ({ id: r.id, sessions: chosenSessionLines(r.changesLog, "es"), participants: participantsFromLog(r.changesLog), productName: r.productName, quantity: r.people ?? 1, amountCents: Number(r.amountTotal) || 0, date: /^\d{4}-\d{2}-\d{2}$/.test(r.bookingDate ?? "") ? r.bookingDate : null, stage: stageOfRow(r) })),
    lineCents,
    paidCents,
    discountCents: paidCents > 0 && paidCents < lineCents ? lineCents - paidCents : 0,
    paidAt: rows.find((r) => r.paidAt)?.paidAt ?? null,
    clientId,
    invoices: invs,
    firstLineId: first.id,
    history: history.map((e) => ({ ts: e.ts, actor: e.actor, from: e.from ?? null, to: e.to ?? null })),
  };
}

export class OrderStageError extends Error {}

/** Cambia el estado de todo el pedido y, si toca, avisa al comprador. */
export async function setOnlineOrderStage(merchantOrder: string, to: OrderStage, actor: { id: number; name: string | null }): Promise<{ stage: OrderStage; emailed: boolean }> {
  const db = await getDb();
  if (!db) throw new OrderStageError("No se puede acceder a los pedidos ahora mismo.");
  const rows = await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop()));
  if (!rows.length) throw new OrderStageError("No se encuentra el pedido.");
  const from = stageOfOrder(rows);
  if (from === to) return { stage: to, emailed: false };
  if (!canChangeStage(from, to)) throw new OrderStageError(`Un pedido «${ORDER_STAGE_LABELS[from].toLowerCase()}» no puede pasar a «${ORDER_STAGE_LABELS[to].toLowerCase()}».`);
  const patch = stagePatch(to);
  if (!patch) throw new OrderStageError("Ese estado no se puede fijar a mano.");
  const now = Date.now();
  const entry = { ts: now, actor: actor.name ?? String(actor.id), action: "order_stage", from, to };
  for (const r of rows) {
    if (stageOfRow(r) === "cancelled" || stageOfRow(r) === "failed") continue;
    const log = Array.isArray(r.changesLog) ? r.changesLog : [];
    await db.update(reservations).set({ ...patch, updatedAt: now, changesLog: [...log, entry] }).where(eq(reservations.id, r.id));
  }
  await db.insert(crmActivityLog).values({ entityType: "reservation", entityId: rows[0].id, action: "status_updated", actorId: actor.id, actorName: actor.name ?? null, details: { from, to, merchantOrder } });

  let emailed = false;
  const first = rows[0];
  const { locale } = await ensureOrderLocale(merchantOrder);
  const ui = siteUiText(locale);
  const text = stageEmailText(to, locale);
  if (text && STAGES_NOTIFIED.includes(to) && first.customerEmail) {
    try {
      const fresh = await db.select().from(reservations).where(eq(reservations.merchantOrder, merchantOrder));
      const { brandName } = await import("./tenantBrand");
      const { sendManagedEmail } = await import("./emailManager");
      const html = await orderEmail(fresh, { title: text.title, badge: ui.emBadgeOrder, intro: text.paragraph, statusLabel: orderStageLabelIn(to, ui), withTotals: to !== "cancelled", locale, manageUrl: orderViewUrl(merchantOrder) });
      const r = await sendManagedEmail({ templateKey: "reservation_confirm", triggerEvent: `shop_order_${to}`, recipientEmail: first.customerEmail, subject: `${text.subject} · ${first.merchantOrder} · ${brandName()}`, html, relatedEntityType: "reservation", relatedEntityId: first.id, reservationId: first.id, isAutomatic: true });
      emailed = !!r.sent;
    } catch (e) {
      console.error("[shopOrders] No se pudo avisar al comprador:", (e as Error).message);
    }
  }
  return { stage: to, emailed };
}

/** Pago no completado: aviso genérico al comprador (plantilla «Pago No Completado»). */
export async function sendShopOrderFailed(merchantOrder: string, idempotencyKey?: string): Promise<{ sent: boolean; skipped?: boolean }> {
  const db = await getDb();
  if (!db) return { sent: false };
  const rows = await db.select().from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop()));
  const first = rows[0];
  if (!first?.customerEmail) return { sent: false };
  const { brandName } = await import("./tenantBrand");
  const { sendManagedEmail } = await import("./emailManager");
  const locale = await resolveBuyerLocale(first.changesLog);
  const ui = siteUiText(locale);
  const html = await orderEmail(rows, { title: ui.emFailedTitle, badge: ui.emBadgeOrder, intro: ui.emFailedIntro, withTotals: true, locale });
  const r = await sendManagedEmail({ templateKey: "reservation_failed", triggerEvent: "shop_order_payment_failed", recipientEmail: first.customerEmail, subject: `${ui.emFailedSubject} · ${first.merchantOrder} · ${brandName()}`, html, relatedEntityType: "reservation", relatedEntityId: first.id, reservationId: first.id, isAutomatic: true, ...(idempotencyKey ? { idempotencyKey } : {}) });
  return { sent: !!r.sent, skipped: !!r.skipped };
}

/** ¿El pago es de un pedido de la tienda genérica (pyme)? Solo pedidos web directos, sin presupuesto. */
export async function isGenericShopOrder(rows: Array<{ channel?: string | null; quoteId?: number | null }>): Promise<boolean> {
  if (!rows.length || !rows.every((r) => r.channel === "ONLINE_DIRECTO" && !r.quoteId)) return false;
  const { getStorefront } = await import("./storefront");
  return (await getStorefront()).kind === "generic";
}

// ─── Idempotencia del checkout y descuentos (cartCheckout / pago confirmado) ─────────────────────────────────────

/** Añade entradas al historial de TODAS las líneas del pedido (huella, descuento…; sin columnas nuevas). */
export async function appendOrderLogEntries(merchantOrder: string, entries: Array<{ ts: number; actor: string; action: string; to?: string }>): Promise<void> {
  const db = await getDb();
  if (!db || !entries.length) return;
  const rows = await db.select({ id: reservations.id, changesLog: reservations.changesLog }).from(reservations).where(eq(reservations.merchantOrder, merchantOrder));
  for (const r of rows) {
    const log = Array.isArray(r.changesLog) ? r.changesLog : [];
    await db.update(reservations).set({ changesLog: [...log, ...entries] }).where(eq(reservations.id, r.id));
  }
}

/**
 * Pedido pendiente de pago equivalente (mismo comprador y misma huella) creado hace menos de la ventana: se reutiliza en
 * lugar de crear otro. Un pedido pagado, fallido o cancelado ya no está en `pending_payment`, así que un reintento tras un
 * fallo o una caducidad crea un pedido nuevo con normalidad.
 */
export async function findPendingOrderByFingerprint(email: string, fingerprint: string, now = Date.now()): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select({ merchantOrder: reservations.merchantOrder, changesLog: reservations.changesLog }).from(reservations)
    .where(and(onlineShop(), eq(reservations.status, "pending_payment"), eq(reservations.customerEmail, email), gte(reservations.createdAt, now - DUPLICATE_WINDOW_MS)));
  const hit = rows.find((r) => fingerprintFromLog(r.changesLog) === fingerprint);
  return hit?.merchantOrder ?? null;
}

/** Pedidos pendientes recientes que ya «sostienen» un uso de este código (para códigos de usos limitados). */
export async function countPendingDiscountHolds(discountCodeId: number, excludeMerchantOrder: string | null = null, now = Date.now()): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select({ merchantOrder: reservations.merchantOrder, changesLog: reservations.changesLog }).from(reservations)
    .where(and(onlineShop(), eq(reservations.status, "pending_payment"), gte(reservations.createdAt, now - DUPLICATE_WINDOW_MS)));
  const orders = new Set<string>();
  for (const r of rows) {
    if (r.merchantOrder === excludeMerchantOrder) continue;
    if (discountFromLog(r.changesLog)?.id === discountCodeId) orders.add(r.merchantOrder);
  }
  return orders.size;
}

export type DiscountConsumeResult = "none" | "already" | "consumed" | "overused";

/**
 * Consume el uso del código del pedido cuando el pago se CONFIRMA. Idempotente por pedido (una sola fila de uso por
 * reserva y código; todo en una transacción) y a prueba de pagos simultáneos: el contador solo sube si todavía quedan
 * usos (`current_uses < max_uses`, condicional en la propia sentencia). Si dos pagos de un código de un solo uso se
 * confirman a la vez, el segundo YA está cobrado y no se puede rechazar: se registra el uso (trazabilidad) SIN pasar
 * del límite y se deja un aviso en el historial de la reserva para que el equipo decida (p. ej. reembolso del descuento).
 */
export async function consumeOrderDiscount(merchantOrder: string, paidCents: number): Promise<DiscountConsumeResult> {
  const db = await getDb();
  if (!db) return "none";
  const rows = await db.select({ id: reservations.id, changesLog: reservations.changesLog }).from(reservations).where(and(eq(reservations.merchantOrder, merchantOrder), onlineShop()));
  if (!rows.length) return "none";
  const d: OrderDiscount | null = rows.map((r) => discountFromLog(r.changesLog)).find(Boolean) ?? null;
  if (!d) return "none";
  const reservationId = rows[0].id;
  return db.transaction(async (tx) => {
    const [dup] = await tx.select({ id: discountCodeUses.id }).from(discountCodeUses).where(and(eq(discountCodeUses.discountCodeId, d.id), eq(discountCodeUses.reservationId, reservationId))).limit(1);
    if (dup) return "already" as const;
    const upd = await tx.update(discountCodes).set({ currentUses: sql`current_uses + 1` })
      .where(and(eq(discountCodes.id, d.id), or(isNull(discountCodes.maxUses), lt(discountCodes.currentUses, discountCodes.maxUses))));
    const counted = ((upd as unknown as [{ affectedRows?: number }])[0]?.affectedRows ?? 0) > 0;
    await tx.insert(discountCodeUses).values({
      discountCodeId: d.id,
      code: d.code,
      discountPercent: d.percent.toFixed(2) as unknown as any,
      discountAmount: (d.discountCents / 100).toFixed(2) as unknown as any,
      originalAmount: (d.originalCents / 100).toFixed(2) as unknown as any,
      finalAmount: ((Number.isFinite(paidCents) ? paidCents : d.finalCents) / 100).toFixed(2) as unknown as any,
      channel: "online",
      reservationId,
      tpvSaleId: null,
      appliedByUserId: null,
    });
    if (!counted) {
      const log = Array.isArray(rows[0].changesLog) ? rows[0].changesLog : [];
      await tx.update(reservations).set({ changesLog: [...log, { ts: Date.now(), actor: "Sistema", action: "descuento_agotado_en_pago", to: `El código ${d.code} ya había alcanzado su límite de usos cuando se confirmó este pago (pagos simultáneos). El pago es válido; revisar si procede ajustar el descuento.` }] }).where(eq(reservations.id, reservationId));
      console.error(`[discounts] Código ${d.code} agotado al confirmar el pedido ${merchantOrder}: uso registrado sin superar el límite`);
      return "overused" as const;
    }
    // Bono compensatorio: al agotar sus usos pasa a «canjeado» (como en el resto de canales)
    const [after] = await tx.select({ origin: discountCodes.origin, voucherId: discountCodes.compensationVoucherId, currentUses: discountCodes.currentUses, maxUses: discountCodes.maxUses }).from(discountCodes).where(eq(discountCodes.id, d.id)).limit(1);
    if (after?.origin === "voucher" && after.voucherId && after.maxUses !== null && after.currentUses >= after.maxUses) {
      await tx.update(compensationVouchers).set({ status: "canjeado", redeemedAt: new Date() }).where(eq(compensationVouchers.id, after.voucherId));
    }
    return "consumed" as const;
  });
}
