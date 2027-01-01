/**
 * Acceso por sede fuera del TPV (CRM y Anulaciones). Solo las ventas de caja tienen sede: lo que nace de una
 * (reserva, factura, cobro pendiente, solicitud de anulación, bono) exige trabajar en la sede de esa venta.
 */
import { eq, or } from "drizzle-orm";
import { cancellationRequests, compensationVouchers, invoices, pendingPayments, tpvSales } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
import { userSiteScope } from "./sitesDb";
import { assertSessionSiteAccess } from "./tpvSiteAccess";

type User = { id: number; role: string };
type Kind = "reservation" | "invoice" | "request" | "voucher" | "pendingPayment";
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

const CHECK: Record<Kind, (user: User, id: number) => Promise<void>> = {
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
