/**
 * Acceso por sede fuera del TPV (CRM y Anulaciones). Solo las ventas de caja tienen sede: lo que nace de una
 * (reserva, factura, cobro pendiente, solicitud de anulación, bono) exige trabajar en la sede de esa venta.
 */
import { eq, or, sql } from "drizzle-orm";
import { cancellationRequests, compensationVouchers, invoices, pendingPayments, reavCosts, reavDocuments, reavExpedients, tpvSales } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
import { assertUserSite, userSiteScope } from "./sitesDb";
import { assertOwnExpense, assertSaleSiteAccess, assertSessionSiteAccess } from "./tpvSiteAccess";

type User = { id: number; role: string };
type Kind = "reservation" | "invoice" | "request" | "voucher" | "pendingPayment" | "reav" | "reavDocument" | "reavCost";
type Ref = [Kind, string];

const many = (router: string, kind: Kind, key: string, names: string[]): Record<string, Ref[]> =>
  Object.fromEntries(names.map((n) => [`${router}.${n}`, [[kind, key] as Ref]]));

/** Procedimiento → dato al que accede y campo de su entrada que lo identifica. */
export const SITE_GUARDED: Record<string, Ref[]> = {
  ...many("crm.reservations", "reservation", "id", ["get", "update", "updateStatuses", "changeDate", "resendConfirmation", "delete", "downloadPdf"]),
  ...many("crm.reservations", "reservation", "ids", ["bulkDelete", "bulkUpdateStatus"]),
  ...many("crm.reservations", "reservation", "reservationId", ["setInvoiceExempt", "invoiceRecipient", "generateInvoice"]),
  ...many("crm.invoices", "invoice", "id", ["get"]),
  ...many("crm.invoices", "invoice", "invoiceId", ["downloadPdf", "regeneratePdf", "confirmManualPayment", "createCreditNote", "creditNotePreview", "resend", "void", "delete"]),
  ...many("crm.pendingPayments", "reservation", "reservationId", ["create"]),
  ...many("crm.pendingPayments", "pendingPayment", "id", ["confirm", "cancel", "resendReminder", "markIncident", "delete"]),
  ...many("cancellations", "request", "id", [
    "getRequest", "updateNotes", "assignUser", "rejectRequest", "acceptRequest", "requestDocumentation", "markIncidence",
    "updateOperationalStatus", "markRefundExecuted", "markVoucherSent", "closeRequest", "updateFinancialStatus",
    "revertResolution", "deleteRequest", "getImpact", "addClientReclamation", "resendRequestEmails",
  ]),
  ...many("cancellations", "voucher", "id", ["getVoucherById", "deleteVoucher"]),
  ...many("cancellations", "voucher", "voucherId", ["uploadVoucherPdf", "resendVoucherEmail", "extendVoucherExpiry", "cancelVoucher"]),
  ...many("reav", "reav", "id", ["get", "update", "recalculate", "exportZip", "deleteExpedient"]),
  ...many("reav", "reav", "expedientId", ["addDocument", "addCost"]),
  ...many("reav", "reavDocument", "id", ["deleteDocument"]),
  ...many("reav", "reavCost", "id", ["updateCost", "deleteCost"]),
  "reav.create": [["reservation", "reservationId"], ["invoice", "invoiceId"]],
  "cancellations.cancelReservationDirect": [["reservation", "reservationId"]],
  "cancellations.markVoucherSent": [["request", "id"], ["voucher", "voucherId"]],
  "cancellations.createManualRequest": [["reservation", "linkedReservationId"]],
  "cancellations.linkToReservation": [["request", "requestId"], ["reservation", "reservationId"]],
};

async function assertSales(user: User, where: ReturnType<typeof eq>): Promise<void> {
  const sales = await legacyDb().select({ sessionId: tpvSales.sessionId }).from(tpvSales).where(where);
  for (const s of sales) await assertSessionSiteAccess(user, s.sessionId);
}

const assertReservation = (user: User, id: number) => assertSales(user, eq(tpvSales.reservationId, id));

async function assertInvoice(user: User, id: number): Promise<void> {
  const [inv] = await legacyDb().select({ reservationId: invoices.reservationId }).from(invoices).where(eq(invoices.id, id));
  await assertSales(user, inv?.reservationId ? (or(eq(tpvSales.invoiceId, id), eq(tpvSales.reservationId, inv.reservationId)) as ReturnType<typeof eq>) : eq(tpvSales.invoiceId, id));
}

async function assertRequest(user: User, id: number): Promise<void> {
  const [r] = await legacyDb()
    .select({ reservationId: cancellationRequests.linkedReservationId, invoiceId: cancellationRequests.linkedInvoiceId })
    .from(cancellationRequests).where(eq(cancellationRequests.id, id));
  if (r?.reservationId) await assertReservation(user, r.reservationId);
  if (r?.invoiceId) await assertInvoice(user, r.invoiceId);
}

export const assertOwnReservation = (user: User, reservationId: number) => assertReservation(user, reservationId);

/** Filas de una consulta directa (bonos de sesiones). */
async function raw(query: ReturnType<typeof sql>): Promise<Array<Record<string, unknown>>> {
  const out = (await legacyDb().execute(query)) as unknown as [Array<Record<string, unknown>>];
  return out[0] ?? [];
}

/** Reserva del formato antiguo: su sede es la de la reserva de la que procede; las creadas a mano no la tienen. */
export async function assertBookingSite(user: User, bookingId: number): Promise<void> {
  const [b] = await raw(sql`SELECT reservationId FROM bookings WHERE id = ${bookingId}`);
  if (b?.reservationId != null) await assertReservation(user, Number(b.reservationId));
}

export async function assertPurchaseSite(user: User, purchaseId: number): Promise<void> {
  const [p] = await raw(sql`SELECT site_id, tpv_sale_id FROM care_pack_purchases WHERE id = ${purchaseId}`);
  // Sin venta de caja todavía no tiene sede: es de toda la empresa
  if (p && (p.site_id != null || p.tpv_sale_id != null)) await assertUserSite(user, (p.site_id as string | null) ?? null, "El bono se vendió en una sede en la que no trabajas");
}

export async function assertConsumptionSite(user: User, consumptionId: number): Promise<void> {
  const [c] = await raw(sql`SELECT reservation_id FROM care_pack_consumptions WHERE id = ${consumptionId}`);
  if (c?.reservation_id != null) await assertReservation(user, Number(c.reservation_id));
}

async function assertReav(user: User, id: number): Promise<void> {
  const [e] = await legacyDb()
    .select({ reservationId: reavExpedients.reservationId, invoiceId: reavExpedients.invoiceId, saleId: reavExpedients.tpvSaleId })
    .from(reavExpedients).where(eq(reavExpedients.id, id));
  if (e?.saleId) await assertSaleSiteAccess(user, e.saleId);
  if (e?.reservationId) await assertReservation(user, e.reservationId);
  if (e?.invoiceId) await assertInvoice(user, e.invoiceId);
}

const CHECK: Record<Kind, (user: User, id: number) => Promise<void>> = {
  reav: assertReav,
  reavDocument: async (user, id) => {
    const [d] = await legacyDb().select({ expedientId: reavDocuments.expedientId }).from(reavDocuments).where(eq(reavDocuments.id, id));
    if (d) await assertReav(user, d.expedientId);
  },
  reavCost: async (user, id) => {
    const [c] = await legacyDb().select({ expedientId: reavCosts.expedientId }).from(reavCosts).where(eq(reavCosts.id, id));
    if (c) await assertReav(user, c.expedientId);
  },
  reservation: assertReservation,
  invoice: assertInvoice,
  request: assertRequest,
  voucher: async (user, id) => {
    const [v] = await legacyDb().select({ requestId: compensationVouchers.requestId }).from(compensationVouchers).where(eq(compensationVouchers.id, id));
    if (v) await assertRequest(user, v.requestId);
  },
  pendingPayment: async (user, id) => {
    const [p] = await legacyDb().select({ reservationId: pendingPayments.reservationId }).from(pendingPayments).where(eq(pendingPayments.id, id));
    if (p?.reservationId) await assertReservation(user, p.reservationId);
  },
};

/** Comprueba la entrada sin validar de un procedimiento protegido (lo que no sea un número lo rechaza la validación). */
export async function assertSalesSiteInput(user: { id: number; role: unknown }, path: string, input: unknown): Promise<void> {
  const refs = SITE_GUARDED[path];
  if (!refs) return;
  const u = { id: user.id, role: String(user.role) };
  if (!(await userSiteScope(u))) return;
  for (const [kind, key] of refs) {
    const value = (input as Record<string, unknown> | undefined)?.[key];
    for (const id of Array.isArray(value) ? value : [value]) {
      if (typeof id === "number") await CHECK[kind](u, id);
    }
  }
}

/** Dueño de un fichero privado: factura (por número), reserva o bono. */
export async function assertFileSite(user: { id: number; role: unknown }, ownerType: string | null, ownerId: string | null): Promise<void> {
  if (!ownerType || !ownerId) return;
  const u = { id: user.id, role: String(user.role) };
  if (ownerType === "expense") return assertOwnExpense(u, Number(ownerId));
  if (ownerType !== "invoice" && ownerType !== "reservation" && ownerType !== "voucher") return;
  if (!(await userSiteScope(u))) return;
  if (ownerType === "reservation") return assertReservation(u, Number(ownerId));
  if (ownerType === "voucher") return CHECK.voucher(u, Number(ownerId));
  const [inv] = await legacyDb().select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, ownerId));
  if (inv) await assertInvoice(u, inv.id);
}
