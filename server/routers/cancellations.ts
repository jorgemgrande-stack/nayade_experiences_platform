/**
 * Router: Solicitudes de Anulación
 * Módulo CRM para gestión completa del pipeline de anulaciones.
 */
import { appendLog, cancelEntry, CANCEL_BY_PERSON } from "../paymentRevival";
import { z } from "zod";
import { companyName } from "../tenantBrand";
import { router, publicProcedure, protectedProcedure, permissionProcedure } from "../_core/trpc";
import { assertSalesSiteInput } from "../salesSiteGuard";
import { tpvSiteFilters } from "../tpvSiteAccess";
import { TRPCError } from "@trpc/server";
import { assertModuleEnabled } from "../_core/flagGuard";
import {
  cancellationRequests,
  cancellationLogs,
  compensationVouchers,
  reservations,
  transactions,
  reservationOperational,
  reavExpedients,
  couponRedemptions,
  discountCodes,
  invoices,
  documentCounters,
  quotes,
  tpvSales,
  type CancellationRequest,
} from "../../drizzle/schema";
import { eq, desc, and, like, or, sql, lt, inArray } from "drizzle-orm";
import { madridYear } from "../utils/timezone";
import { sendEmail } from "../mailer";
import { sendManagedEmail, logDirectEmail } from "../emailManager";
import {
  buildCancellationReceivedHtml,
  buildCancellationRejectedHtml,
  buildCancellationAcceptedRefundHtml,
  buildCancellationAcceptedVoucherHtml,
  buildCancellationDocumentationHtml,
  buildCancellationRefundExecutedHtml,
} from "../emailTemplates";
import { storagePut } from "../storage";
import { ensureDocumentCounter, generateDocumentNumberInTx } from "../documentNumbers";
import { isDeadlock } from "../creditNoteNumber";
import { logActivity, getGHLCredentials, voidConfirmedOperation } from "../db";
import { createGHLContact, updateGHLContact } from "../ghl";
import { getBusinessEmail } from "../config";
import { legacyDb, legacyPool } from "../_core/legacyDb";
import { releaseInventoryHold } from "../inventoryHoldsDb";
import { restockReservations } from "../inventoryDb";
import { reverseReservationPoints } from "../loyaltyDb";
import { issuerSnapshotForNewInvoice } from "../issuerSnapshot";
const _pool = legacyPool();
const db = legacyDb();

const getCopyEmail = () => getBusinessEmail('cancellations');

// --- Helpers -----------------------------------------------------------------

function generateVoucherCode(): string {
  const year = new Date().getFullYear();
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `BON-${year}-${rand}`;
}

async function addLog(
  requestId: number,
  actionType: string,
  payload: Record<string, unknown> = {},
  adminUserId?: number,
  adminUserName?: string,
  oldStatus?: string,
  newStatus?: string
) {
  await db.insert(cancellationLogs).values({
    requestId,
    actionType,
    oldStatus,
    newStatus,
    payload,
    adminUserId,
    adminUserName,
  });
}

// --- Anulación atómica e idempotente ------------------------------------------
//
// P0 fiscal: UNA operación de anulación produce UNA consecuencia fiscal (un DEV, un abono, un efecto contable)
// aunque lleguen varias llamadas a la vez o se reintente. Reglas:
//  - Todo (reclamo de la solicitud, bloqueo de reserva y factura, números ANU/ABN/DEV y escrituras) ocurre en UNA
//    transacción. Los números se emiten DENTRO de ella (`generateDocumentNumberInTx`): si algo falla se deshacen con ella
//    y no queda ni número gastado ni documento a medias; las llamadas perdedoras no consumen números.
//  - La solicitud se «reclama» con `UPDATE … WHERE resolution_status = 'sin_resolver'` y se comprueba la fila afectada: solo
//    una llamada puede ganar; las demás esperan el bloqueo de fila y reciben PRECONDITION_FAILED.
//  - Orden de bloqueo fijo (solicitud → reserva → factura → contadores ANU, ABN, DEV) para evitar interbloqueos; si MySQL
//    resolviera alguno, la transacción entera (revertida) se repite.
//  - Dentro de la transacción no se usa ninguna otra conexión del pool (los efectos externos van después de confirmar).

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withDeadlockRetry<T>(fn: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts || !isDeadlock(err)) throw err;
      await sleepMs(10 + Math.random() * 30 * i);
    }
  }
}

/** Las series deben existir ANTES de abrir la transacción (se crean con su propia conexión). */
async function ensureCancellationCounters(): Promise<void> {
  await ensureDocumentCounter("anulacion");
  await ensureDocumentCounter("abono");
  await ensureDocumentCounter("devolucion");
}

/**
 * Número de la transacción de devolución (DEV-AAAA-NNNN) de su serie PROPIA «devolucion» (no consume la de facturas), emitido
 * DENTRO de la transacción con su misma conexión (no se usa `nextRefundTransactionNumber`: pediría otra conexión y con muchas
 * solicitudes simultáneas podría agotar el pool). Antes de emitir, el contador se adelanta con GREATEST (nunca retrocede) al
 * mayor DEV del año que ya exista, sin renumerar históricos; `existsCheck` es la red de seguridad.
 */
async function refundTransactionNumberInTx(tx: Tx, context: string, adminUserId: number): Promise<string> {
  const year = madridYear();
  const [top] = await tx
    .select({ n: sql<number>`MAX(CAST(SUBSTRING(${transactions.transactionNumber}, 10) AS UNSIGNED))` })
    .from(transactions)
    .where(sql`${transactions.transactionNumber} REGEXP ${`^DEV-${year}-[0-9]+$`}`);
  const floor = Number(top?.n ?? 0);
  if (Number.isSafeInteger(floor) && floor > 0) {
    await tx
      .update(documentCounters)
      .set({ currentNumber: sql`GREATEST(${documentCounters.currentNumber}, ${floor})` })
      .where(and(eq(documentCounters.documentType, "devolucion"), eq(documentCounters.year, year)));
  }
  return generateDocumentNumberInTx(tx, "devolucion", context, String(adminUserId), async (candidate) => {
    const [hit] = await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.transactionNumber, candidate)).limit(1);
    return !!hit;
  });
}

async function addLogIn(
  tx: Tx,
  requestId: number,
  actionType: string,
  payload: Record<string, unknown>,
  adminUserId?: number,
  adminUserName?: string,
  oldStatus?: string,
  newStatus?: string
) {
  await tx.insert(cancellationLogs).values({ requestId, actionType, oldStatus, newStatus, payload, adminUserId, adminUserName });
}

const ALREADY_RESOLVED = "Esta solicitud ya tiene resolución (o se está resolviendo en otra operación). No se puede aceptar de nuevo.";

/** Reclama la solicitud de forma atómica: solo una llamada pasa de «sin_resolver» a resuelta. */
async function claimRequestInTx(tx: Tx, requestId: number, fields: Partial<typeof cancellationRequests.$inferInsert>): Promise<CancellationRequest> {
  const [upd] = await tx.update(cancellationRequests).set(fields)
    .where(and(eq(cancellationRequests.id, requestId), eq(cancellationRequests.resolutionStatus, "sin_resolver")));
  if (Number((upd as { affectedRows?: number })?.affectedRows ?? 0) !== 1) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: ALREADY_RESOLVED });
  }
  const [row] = await tx.select().from(cancellationRequests).where(eq(cancellationRequests.id, requestId)).limit(1);
  return row;
}

type EffectsResult = {
  cancellationNumber: string;
  creditNoteNumber?: string;
  originalInvoiceNumber?: string | null;
  refundTransactionCreated: boolean;
  scope: "total" | "lineas";
};

/**
 * Propaga una anulación TOTAL a todos los módulos, dentro de la transacción del llamador (ya con la solicitud reclamada):
 * 1. Reserva → cancelled; 2. transacción de devolución DEV (importe negativo) si hay devolución; 3. Operaciones → anulado;
 * 4. REAV → anulado; 5. abono de la factura vinculada (si sigue viva); 6. número ANU en la solicitud.
 */
async function totalEffectsInTx(tx: Tx, params: {
  requestId: number;
  req: CancellationRequest;
  refundAmount?: number;
  compensationType: "devolucion" | "bono" | "ninguna";
  adminUserId: number;
  adminUserName: string;
  issuerSnapshot: Awaited<ReturnType<typeof issuerSnapshotForNewInvoice>>;
}): Promise<EffectsResult> {
  const { requestId, req, refundAmount, compensationType, adminUserId, adminUserName, issuerSnapshot } = params;
  const reservationId = req.linkedReservationId;
  const hasRefund = compensationType === "devolucion" && refundAmount != null && refundAmount > 0;

  // -- Bloqueos (reserva → factura) y comprobaciones con el estado ACTUAL --------
  let originalInvoice: typeof invoices.$inferSelect | null = null;
  if (reservationId) {
    const [resRow] = await tx.select({ id: reservations.id, status: reservations.status, invoiceId: reservations.invoiceId })
      .from(reservations).where(eq(reservations.id, reservationId)).limit(1).for("update");
    if (resRow?.invoiceId) {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, resRow.invoiceId as number)).limit(1).for("update");
      if (inv && inv.status !== "abonada" && inv.status !== "anulada") originalInvoice = inv;
    }
    // Una reserva ya anulada con una devolución registrada no admite otra devolución (p. ej. al revertir la resolución y
    // aceptar de nuevo, o dos solicitudes sobre la misma reserva): sería un segundo DEV de la misma operación.
    if (resRow?.status === "cancelled" && hasRefund) {
      const [prev] = await tx.select({ n: transactions.transactionNumber }).from(transactions)
        .where(and(eq(transactions.reservationId, reservationId), eq(transactions.type, "reembolso"))).limit(1);
      if (prev) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `La reserva ya está anulada y tiene registrada la devolución ${prev.n}. No se crea otra devolución para la misma operación.`,
        });
      }
    }
  }

  // -- Números, en el orden fijo ANU → ABN → DEV (se deshacen con la transacción) --
  const cancellationNumber = await generateDocumentNumberInTx(tx, "anulacion", `cancellations:acceptRequest:${compensationType}`, String(adminUserId));
  let creditNoteNumber: string | undefined;
  if (originalInvoice) {
    creditNoteNumber = await generateDocumentNumberInTx(tx, "abono", `cancellations:creditNote:${requestId}`, String(adminUserId));
  }

  await tx.update(cancellationRequests).set({ cancellationNumber }).where(eq(cancellationRequests.id, requestId));

  if (reservationId) {
    await tx.update(reservations)
      .set({ status: "cancelled", statusReservation: "ANULADA" })
      .where(eq(reservations.id, reservationId));

    // Cancelar venta TPV vinculada (si la reserva nació de un TPV); sin esto la venta seguía «paid» e inflaba el control diario.
    await tx.update(tpvSales).set({ status: "cancelled" }).where(eq(tpvSales.reservationId, reservationId));

    // Ingreso original reversado y estado operativo anulado (misma lógica que las cancelaciones de la Venta multicanal)
    await voidConfirmedOperation(tx, reservationId, { refunded: hasRefund, updatedBy: adminUserId });

    const [reavExp] = await tx.select({ id: reavExpedients.id }).from(reavExpedients)
      .where(eq(reavExpedients.reservationId, reservationId)).limit(1);
    if (reavExp) {
      await tx.update(reavExpedients)
        .set({
          fiscalStatus: "anulado",
          operativeStatus: "anulado",
          closedAt: new Date(),
          internalNotes: `Anulado por expediente ${cancellationNumber} el ${new Date().toLocaleDateString("es-ES")}`,
        })
        .where(eq(reavExpedients.id, reavExp.id));
    }

    // Factura rectificativa (abono): siempre que exista factura válida, con independencia del tipo de compensación.
    // Importe = resolvedAmount (parcial) o total de la factura (total).
    if (originalInvoice && creditNoteNumber) {
      const creditAmount = refundAmount && refundAmount > 0
        ? String(refundAmount.toFixed(2))
        : String(Math.abs(Number(originalInvoice.total)).toFixed(2));

      const taxRate = Number(originalInvoice.taxRate ?? 0);
      const creditSubtotal = taxRate > 0
        ? String((Number(creditAmount) / (1 + taxRate / 100)).toFixed(2))
        : creditAmount;
      const creditTax = taxRate > 0
        ? String((Number(creditAmount) - Number(creditSubtotal)).toFixed(2))
        : "0";

      await tx.insert(invoices).values({
        issuerSnapshot,
        invoiceNumber: creditNoteNumber,
        reservationId,
        clientName: originalInvoice.clientName,
        clientEmail: originalInvoice.clientEmail,
        clientPhone: originalInvoice.clientPhone ?? undefined,
        clientNif: originalInvoice.clientNif ?? undefined,
        clientAddress: originalInvoice.clientAddress ?? undefined,
        itemsJson: [{
          description: `Abono por anulación ${cancellationNumber} — ${originalInvoice.invoiceNumber}`,
          quantity: 1,
          unitPrice: -Number(creditAmount),
          total: -Number(creditAmount),
        }],
        subtotal: `-${creditSubtotal}`,
        taxRate: String(taxRate),
        taxAmount: `-${creditTax}`,
        total: `-${creditAmount}`,
        currency: originalInvoice.currency ?? "EUR",
        invoiceType: "abono",
        creditNoteForId: originalInvoice.id,
        creditNoteReason: `Anulación de reserva. Expediente ${cancellationNumber}.`,
        isAutomatic: false,
        status: "generada",
      } as any);

      await tx.update(invoices).set({ status: "abonada" }).where(eq(invoices.id, originalInvoice.id));
    }
  }

  // Transacción contable de devolución (solo si hay importe a devolver)
  if (hasRefund) {
    const refundTxNumber = await refundTransactionNumberInTx(tx, `cancellations:refundTransaction:${requestId}`, adminUserId);
    await tx.insert(transactions).values({
      transactionNumber: refundTxNumber,
      type: "reembolso",
      amount: String(-Math.abs(refundAmount!)),
      currency: "EUR",
      paymentMethod: "transferencia",
      status: "completado",
      description: `Devolución por anulación ${cancellationNumber} — ${req.fullName}`,
      processedAt: new Date(),
      clientName: req.fullName,
      clientEmail: req.email ?? undefined,
      clientPhone: req.phone ?? undefined,
      saleChannel: (req.saleChannel as any) ?? "admin",
      operationStatus: "anulada",
      reservationId: req.linkedReservationId ?? undefined,
      invoiceNumber: creditNoteNumber ?? (req.invoiceRef ?? cancellationNumber),
      sellerUserId: adminUserId,
      sellerName: adminUserName,
    } as any);
  }

  return { cancellationNumber, creditNoteNumber, originalInvoiceNumber: originalInvoice?.invoiceNumber ?? null, refundTransactionCreated: hasRefund, scope: "total" };
}

type CancelledLineItem = { index: number; name: string; priceCents: number; quantity: number };

/** Anulación PARCIAL de líneas dentro de la transacción del llamador (solicitud ya reclamada). La reserva NO se anula. */
async function lineEffectsInTx(tx: Tx, params: {
  requestId: number;
  req: CancellationRequest;
  cancelledItems: CancelledLineItem[];
  refundAmount?: number;
  compensationType: "devolucion" | "bono" | "ninguna";
  adminUserId: number;
  adminUserName: string;
}): Promise<EffectsResult> {
  const { requestId, req, cancelledItems, refundAmount, compensationType, adminUserId, adminUserName } = params;
  const hasRefund = compensationType === "devolucion" && refundAmount != null && refundAmount > 0;

  let resRow: { extrasJson: string | null; amountTotal: number; status: string } | undefined;
  if (req.linkedReservationId) {
    [resRow] = await tx
      .select({ extrasJson: reservations.extrasJson, amountTotal: reservations.amountTotal, status: reservations.status })
      .from(reservations).where(eq(reservations.id, req.linkedReservationId)).limit(1).for("update");
  }

  const parseExtras = (json: string | null): any[] => { try { return JSON.parse(json ?? "[]"); } catch { return []; } };

  if (resRow) {
    if (resRow.status === "cancelled") {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La reserva ya está anulada: no se pueden anular líneas sueltas." });
    }
    // Las líneas se validan con el estado ACTUAL de la reserva (ya bloqueada): una línea ya anulada por otra solicitud no
    // existe o tiene menos unidades, y no se descuenta ni se devuelve dos veces.
    const extras = parseExtras(resRow.extrasJson);
    for (const item of cancelledItems) {
      const extra = extras[item.index];
      const available = extra ? Number(extra.quantity ?? 1) : 0;
      if (!extra || item.quantity > available || (typeof extra.name === "string" && item.name && extra.name !== item.name)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `La línea «${item.name}» ya no está disponible en la reserva (posiblemente ya anulada). Recarga la solicitud.`,
        });
      }
    }
  }

  const cancellationNumber = await generateDocumentNumberInTx(tx, "anulacion", `cancellations:partialLine:${requestId}`, String(adminUserId));
  await tx.update(cancellationRequests).set({ cancellationNumber }).where(eq(cancellationRequests.id, requestId));

  if (resRow) {
    const extras = parseExtras(resRow.extrasJson);
    const cancelledByIndex = new Map(cancelledItems.map((i) => [i.index, i.quantity]));
    const remainingExtras = extras
      .map((extra, idx) => {
        const cancelQty = cancelledByIndex.get(idx);
        if (cancelQty == null) return extra; // no tocada
        const remaining = (extra.quantity ?? 1) - cancelQty;
        if (remaining <= 0) return null; // anulada entera
        return { ...extra, quantity: remaining }; // anulada en parte: baja la cantidad
      })
      .filter(Boolean);
    const cancelledCents = cancelledItems.reduce((s, i) => s + i.priceCents * i.quantity, 0);
    const newAmountTotal = Math.max(0, resRow.amountTotal - cancelledCents);

    await tx.update(reservations)
      .set({ extrasJson: JSON.stringify(remainingExtras), amountTotal: newAmountTotal })
      .where(eq(reservations.id, req.linkedReservationId!));

    if (hasRefund) {
      const refundTxNumber = await refundTransactionNumberInTx(tx, `cancellations:partialLineRefund:${requestId}`, adminUserId);
      await tx.insert(transactions).values({
        transactionNumber: refundTxNumber,
        type: "reembolso",
        amount: String(-Math.abs(refundAmount!)),
        currency: "EUR",
        paymentMethod: "transferencia",
        status: "completado",
        description: `Devolución línea anulada ${cancellationNumber} — ${req.fullName}`,
        processedAt: new Date(),
        clientName: req.fullName,
        clientEmail: req.email ?? undefined,
        clientPhone: req.phone ?? undefined,
        saleChannel: (req.saleChannel as any) ?? "admin",
        operationStatus: "reembolsada",
        reservationId: req.linkedReservationId ?? undefined,
        invoiceNumber: req.invoiceRef ?? cancellationNumber,
        sellerUserId: adminUserId,
        sellerName: adminUserName,
      } as any);
    }
  }

  return { cancellationNumber, refundTransactionCreated: hasRefund && !!resRow, scope: "lineas" };
}

/** Efectos posteriores a la confirmación (idempotentes y no críticos): solo los ejecuta la llamada que ganó. */
async function afterCancellationCommitted(params: {
  requestId: number;
  req: CancellationRequest;
  result: EffectsResult;
  adminUserId: number;
  adminUserName: string;
  cancelledItems?: CancelledLineItem[];
}) {
  const { requestId, req, result, adminUserId, adminUserName } = params;
  const reservationId = req.linkedReservationId;
  if (result.scope === "total" && reservationId) {
    // Liberar la plaza de spa/hotel retenida (idempotente; un fallo aquí lo corrige la sincronización de retenciones)
    await releaseInventoryHold(reservationId, "cancelada").catch((err) =>
      console.error(`[Cancellations] Error liberando la plaza de la reserva ${reservationId}:`, err?.message));
    // Inventario (Business): se reponen las unidades vendidas, una sola vez
    await restockReservations([reservationId], { id: adminUserId, name: adminUserName }, `Anulación ${result.cancellationNumber}`);
    // Tokens internos: se anulan los puntos que generó la compra, una sola vez
    await reverseReservationPoints([reservationId], { id: adminUserId, name: adminUserName }, `Anulación ${result.cancellationNumber}`);
  }
  await addLog(
    requestId,
    "system_propagation",
    result.scope === "total"
      ? {
          cancellationNumber: result.cancellationNumber,
          reservationCancelled: !!reservationId,
          reavClosed: !!reservationId,
          creditNoteGenerated: !!result.creditNoteNumber,
          creditNoteNumber: result.creditNoteNumber ?? null,
          originalInvoiceNumber: result.originalInvoiceNumber ?? null,
          refundTransactionCreated: result.refundTransactionCreated,
        }
      : {
          cancellationNumber: result.cancellationNumber,
          scope: "lineas",
          cancelledItems: params.cancelledItems,
          reservationUpdated: !!reservationId,
          refundTransactionCreated: result.refundTransactionCreated,
        },
    adminUserId,
    adminUserName
  );
}

/**
 * Aceptación de una solicitud: reclamo atómico + efectos en UNA transacción. `claimFields` son los campos de resolución que
 * se guardan en la solicitud al reclamarla; `afterClaim` (bono) crea el voucher y el código dentro de la misma transacción.
 */
async function acceptWithClaim(params: {
  requestId: number;
  claimFields: Partial<typeof cancellationRequests.$inferInsert>;
  afterClaim?: (tx: Tx, req: CancellationRequest) => Promise<{ voucherId?: number; code?: string } | void>;
  scope: "total" | "lineas";
  cancelledItems?: CancelledLineItem[];
  refundAmount?: number;
  compensationType: "devolucion" | "bono" | "ninguna";
  adminUserId: number;
  adminUserName: string;
}): Promise<EffectsResult & { req: CancellationRequest; voucherId?: number; voucherCode?: string }> {
  const { requestId, claimFields, afterClaim, scope, cancelledItems, refundAmount, compensationType, adminUserId, adminUserName } = params;
  await ensureCancellationCounters();
  const issuerSnapshot = await issuerSnapshotForNewInvoice();

  const out = await withDeadlockRetry(() => db.transaction(async (tx) => {
    const req = await claimRequestInTx(tx, requestId, claimFields);
    const extra = (await afterClaim?.(tx, req)) ?? {};
    const result = scope === "lineas"
      ? await lineEffectsInTx(tx, { requestId, req, cancelledItems: cancelledItems!, refundAmount, compensationType, adminUserId, adminUserName })
      : await totalEffectsInTx(tx, { requestId, req, refundAmount, compensationType, adminUserId, adminUserName, issuerSnapshot });
    return { req, result, voucherId: extra.voucherId, voucherCode: extra.code };
  }));

  await afterCancellationCommitted({ requestId, req: out.req, result: out.result, adminUserId, adminUserName, cancelledItems });
  return { ...out.result, req: out.req, voucherId: out.voucherId, voucherCode: out.voucherCode };
}

/**
 * Anulación directa desde el CRM: bloquea la reserva, comprueba que sigue viva y sin expediente, crea la solicitud ya
 * cerrada y propaga, todo en UNA transacción (antes eran pasos sueltos: dos llamadas simultáneas creaban dos expedientes).
 */
async function cancelDirectAtomic(params: {
  reservationId: number;
  reason: "meteorologicas" | "accidente" | "enfermedad" | "desistimiento" | "otra";
  reasonDetail?: string;
  compensationType: "devolucion" | "bono" | "ninguna";
  refundAmount?: number;
  adminNotes?: string;
  adminUserId: number;
  adminUserName: string;
}): Promise<EffectsResult & { requestId: number; customerEmail: string | null; customerName: string }> {
  const { reservationId, compensationType, refundAmount, adminUserId, adminUserName } = params;
  await ensureCancellationCounters();
  const issuerSnapshot = await issuerSnapshotForNewInvoice();

  const out = await withDeadlockRetry(() => db.transaction(async (tx) => {
    const [res] = await tx.select({
      id: reservations.id,
      customerName: reservations.customerName,
      customerEmail: reservations.customerEmail,
      customerPhone: reservations.customerPhone,
      bookingDate: reservations.bookingDate,
      status: reservations.status,
      cancellationRequestId: sql<number | null>`${reservations.cancellationRequestId}`,
    }).from(reservations).where(eq(reservations.id, reservationId)).limit(1).for("update");

    if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Reserva no encontrada" });
    if (res.status === "cancelled") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "La reserva ya está anulada" });
    }
    if (res.cancellationRequestId) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `La reserva ya tiene el expediente de anulación #${res.cancellationRequestId} abierto. Gestiona la anulación desde el módulo de Anulaciones.`,
      });
    }

    const financialStatus = compensationType === "devolucion"
      ? "pendiente_devolucion"
      : compensationType === "bono" ? "compensada_bono" : "sin_compensacion";

    const [ins] = await tx.insert(cancellationRequests).values({
      fullName: res.customerName,
      email: res.customerEmail ?? undefined,
      phone: res.customerPhone ?? undefined,
      activityDate: res.bookingDate,
      reason: params.reason,
      reasonDetail: params.reasonDetail,
      termsChecked: true,
      source: "admin_crm",
      locator: undefined,
      adminNotes: params.adminNotes,
      operationalStatus: "cerrada",
      resolutionStatus: "aceptada_total",
      financialStatus,
      compensationType: compensationType === "ninguna" ? "ninguna" : compensationType,
      resolvedAmount: refundAmount ? String(refundAmount) : undefined,
      linkedReservationId: reservationId,
      assignedUserId: adminUserId,
      closedAt: new Date(),
    });
    const requestId = (ins as { insertId: number }).insertId;

    await tx.update(reservations).set({ cancellationRequestId: requestId } as any).where(eq(reservations.id, reservationId));
    await addLogIn(tx, requestId, "created", { source: "admin_crm", adminUserId, reservationId }, adminUserId, adminUserName);

    const [reqRecord] = await tx.select().from(cancellationRequests).where(eq(cancellationRequests.id, requestId)).limit(1);
    const result = await totalEffectsInTx(tx, {
      requestId, req: reqRecord, refundAmount: compensationType === "devolucion" ? refundAmount : undefined,
      compensationType, adminUserId, adminUserName, issuerSnapshot,
    });
    return { requestId, reqRecord, result, customerEmail: res.customerEmail ?? null, customerName: res.customerName };
  }));

  await afterCancellationCommitted({ requestId: out.requestId, req: out.reqRecord, result: out.result, adminUserId, adminUserName });
  return { ...out.result, requestId: out.requestId, customerEmail: out.customerEmail, customerName: out.customerName };
}


// --- Email templates ----------------------------------------------------------

function emailAcuseRecibo(fullName: string, requestId: number, locator?: string, reason?: string): string {
  return buildCancellationReceivedHtml({ fullName, requestId, locator, reason });
}

function emailRechazo(fullName: string, requestId: number, adminText?: string): string {
  return buildCancellationRejectedHtml({ fullName, requestId, adminText });
}
function emailAceptacionDevolucion(fullName: string, requestId: number, amount: string, isPartial: boolean): string {
  return buildCancellationAcceptedRefundHtml({ fullName, requestId, amount, isPartial });
}
function emailAceptacionBono(fullName: string, requestId: number, voucherCode: string, activityName: string, value: string, expiresAt: string, isPartial: boolean): string {
  return buildCancellationAcceptedVoucherHtml({ fullName, requestId, voucherCode, activityName, value, expiresAt, isPartial });
}
function emailSolicitudDocumentacion(fullName: string, requestId: number, adminText: string): string {
  return buildCancellationDocumentationHtml({ fullName, requestId, adminText });
}
// --- Admin procedure helper ---------------------------------------------------

const adminProcedure = permissionProcedure("crm.reservations.manage", ["admin"]).use(async ({ ctx, path, getRawInput, next }) => {
  await assertModuleEnabled("cancellations_module_enabled");
  // Varias sedes: lo nacido de una venta de caja de otra sede no se consulta ni se toca
  await assertSalesSiteInput(ctx.user, path, await getRawInput());
  return next({ ctx });
});

/** Solicitudes visibles según las sedes del usuario (`undefined` = todas). */
async function ownRequests(user: { id: number; role: unknown }) {
  const own = await tpvSiteFilters({ id: user.id, role: String(user.role) });
  return {
    reservation: own.reservation,
    requests: own.reservation
      ? and(own.reservation.id(cancellationRequests.linkedReservationId), sql`(${cancellationRequests.linkedInvoiceId} IS NULL OR ${own.reservation.invoice(cancellationRequests.linkedInvoiceId)})`)
      : undefined,
  };
}

// --- Router -------------------------------------------------------------------

export const cancellationsRouter = router({
  // -- Crear solicitud (público — desde landing) -----------------------------
  createRequest: publicProcedure
    .input(
      z.object({
        fullName: z.string().min(2),
        email: z.string().email().optional(),
        phone: z.string().optional(),
        activityDate: z.string().min(1),
        reason: z.enum(["meteorologicas", "accidente", "enfermedad", "desistimiento", "otra"]),
        reasonDetail: z.string().optional(),
        termsChecked: z.boolean(),
        locator: z.string().optional(),
        originUrl: z.string().optional(),
        ipAddress: z.string().optional(),
      })
    )
    .mutation(async ({ input }) => {
      if (!input.termsChecked) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Debes aceptar los términos" });
      }
      if (input.reason === "otra" && !input.reasonDetail?.trim()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "El campo explicativo es obligatorio para 'Otra'" });
      }

      const [result] = await db.insert(cancellationRequests).values({
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        activityDate: input.activityDate,
        reason: input.reason,
        reasonDetail: input.reasonDetail,
        termsChecked: input.termsChecked,
        source: "landing_publica",
        locator: input.locator,
        originUrl: input.originUrl,
        ipAddress: input.ipAddress,
        operationalStatus: "recibida",
        resolutionStatus: "sin_resolver",
        financialStatus: "sin_compensacion",
        compensationType: "ninguna",
      });

      const requestId = (result as { insertId: number }).insertId;

      // -- Auto-vinculación: buscar reserva por localizador -----------------
      // Si el cliente proporcionó un localizador que coincide con una reserva real,
      // vinculamos automáticamente para que la propagación no quede huérfana.
      if (input.locator?.trim()) {
        try {
          const loc = input.locator.trim();
          const [matchedRes] = await db
            .select({ id: reservations.id, reservationNumber: reservations.reservationNumber })
            .from(reservations)
            .where(
              and(
                or(
                  eq(reservations.reservationNumber, loc),
                  eq(reservations.merchantOrder, loc),
                ),
                sql`${reservations.status} != 'cancelled'`
              )
            )
            .limit(1);

          if (matchedRes) {
            await db.update(cancellationRequests)
              .set({ linkedReservationId: matchedRes.id })
              .where(eq(cancellationRequests.id, requestId));

            await db.update(reservations)
              .set({ cancellationRequestId: requestId } as any)
              .where(eq(reservations.id, matchedRes.id));

            await addLog(requestId, "linked_reservation", {
              source: "auto_locator",
              reservationId: matchedRes.id,
              reservationNumber: matchedRes.reservationNumber,
            });
          }
        } catch (linkErr) {
          console.error("[cancellations] Error en auto-vinculación por localizador:", linkErr);
        }
      }

      // Log de creación
      await addLog(requestId, "created", {
        source: "landing_publica",
        reason: input.reason,
      });

      // Email acuse de recibo al cliente
      if (input.email) {
        await sendManagedEmail({
          templateKey: "cancellation_received",
          triggerEvent: "cancellation_request_submitted",
          recipientEmail: input.email,
          subject: `Solicitud de anulación recibida — Ref. #${requestId}`,
          html: emailAcuseRecibo(input.fullName, requestId),
          relatedEntityType: "cancellation_request",
          relatedEntityId: requestId,
          extraCc: await getCopyEmail(),
        });
      }

      // Notificación interna a reservas
      const cancAdminEmail = await getCopyEmail();
      const cancAdminSubject = `Nueva solicitud de anulación #${requestId} — ${input.fullName}`;
      await sendEmail({
        to: cancAdminEmail,
        subject: cancAdminSubject,
        html: `<p>Nueva solicitud de anulación recibida desde la landing pública.</p>
               <p><strong>Cliente:</strong> ${input.fullName} (${input.email ?? "sin email"})</p>
               <p><strong>Motivo:</strong> ${input.reason}</p>
               <p><strong>Fecha actividad:</strong> ${input.activityDate}</p>`,
        category: "cancellation",
      }).catch(() => {});
      logDirectEmail({ templateKey: "cancellation_received", triggerEvent: "cancellation_admin_notification", recipientEmail: cancAdminEmail, subject: cancAdminSubject, sent: true, isAutomatic: true }).catch(() => {});

      // Registrar en el log de actividad del dashboard
      await logActivity(
        "reservation",
        requestId,
        "cancellation_request_received",
        null,
        "Sistema (web pública)",
        {
          fullName: input.fullName,
          reason: input.reason,
          activityDate: input.activityDate,
          locator: input.locator ?? null,
        }
      ).catch(() => {});

      // GHL — fire and forget
      if (input.email) {
        setImmediate(async () => {
          try {
            const creds = await getGHLCredentials();
            if (!creds) return;
            const ghlId = await createGHLContact({ name: input.fullName, email: input.email!, phone: input.phone }, creds);
            if (ghlId) {
              await db.update(cancellationRequests).set({ ghlContactId: ghlId }).where(eq(cancellationRequests.id, requestId));
              await updateGHLContact(ghlId, { tags: ["anulacion_recibida"] }, creds);
            }
          } catch { /* silent */ }
        });
      }

      return { success: true, requestId };
    }),

  // -- Listado (admin) -----------------------------------------------------------------------------
  listRequests: adminProcedure
    .input(
      z.object({
        search: z.string().optional(),
        operationalStatus: z.string().optional(),
        resolutionStatus: z.string().optional(),
        financialStatus: z.string().optional(),
        reason: z.string().optional(),
        hasVoucher: z.boolean().optional(),
        limit: z.number().default(50),
        offset: z.number().default(0),
      })
    )
    .query(async ({ ctx, input }) => {
      const own = await ownRequests(ctx.user);
      const conditions = [];
      if (own.requests) conditions.push(own.requests);

      if (input.search) {
        conditions.push(
          or(
            like(cancellationRequests.fullName, `%${input.search}%`),
            like(cancellationRequests.email ?? sql`''`, `%${input.search}%`),
            like(cancellationRequests.locator ?? sql`''`, `%${input.search}%`)
          )
        );
      }
      if (input.operationalStatus && input.operationalStatus !== "all") {
        conditions.push(eq(cancellationRequests.operationalStatus, input.operationalStatus as "recibida" | "en_revision" | "pendiente_documentacion" | "pendiente_decision" | "resuelta" | "cerrada" | "incidencia"));
      }
      if (input.resolutionStatus && input.resolutionStatus !== "all") {
        conditions.push(eq(cancellationRequests.resolutionStatus, input.resolutionStatus as "sin_resolver" | "rechazada" | "aceptada_total" | "aceptada_parcial"));
      }
      if (input.financialStatus && input.financialStatus !== "all") {
        conditions.push(eq(cancellationRequests.financialStatus, input.financialStatus as "sin_compensacion" | "pendiente_devolucion" | "devuelta_economicamente" | "pendiente_bono" | "compensada_bono" | "compensacion_mixta" | "incidencia_economica"));
      }
      if (input.reason && input.reason !== "all") {
        conditions.push(eq(cancellationRequests.reason, input.reason as "meteorologicas" | "accidente" | "enfermedad" | "desistimiento" | "otra"));
      }
      if (input.hasVoucher === true) {
        conditions.push(sql`${cancellationRequests.voucherId} IS NOT NULL`);
      } else if (input.hasVoucher === false) {
        conditions.push(sql`${cancellationRequests.voucherId} IS NULL`);
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
      const [rows, [{ total }]] = await Promise.all([
        db
          .select({
            id: cancellationRequests.id,
            fullName: cancellationRequests.fullName,
            email: cancellationRequests.email,
            phone: cancellationRequests.phone,
            activityDate: cancellationRequests.activityDate,
            reason: cancellationRequests.reason,
            reasonDetail: cancellationRequests.reasonDetail,
            locator: cancellationRequests.locator,
            linkedReservationId: cancellationRequests.linkedReservationId,
            reservationNumber: reservations.reservationNumber,
            operationalStatus: cancellationRequests.operationalStatus,
            resolutionStatus: cancellationRequests.resolutionStatus,
            financialStatus: cancellationRequests.financialStatus,
            compensationType: cancellationRequests.compensationType,
            resolvedAmount: cancellationRequests.resolvedAmount,
            cancellationNumber: cancellationRequests.cancellationNumber,
            voucherId: cancellationRequests.voucherId,
            assignedUserId: cancellationRequests.assignedUserId,
            createdAt: cancellationRequests.createdAt,
            updatedAt: cancellationRequests.updatedAt,
            closedAt: cancellationRequests.closedAt,
          })
          .from(cancellationRequests)
          .leftJoin(reservations, eq(cancellationRequests.linkedReservationId, reservations.id))
          .where(whereClause)
          .orderBy(desc(cancellationRequests.createdAt))
          .limit(input.limit)
          .offset(input.offset),
        db
          .select({ total: sql<number>`COUNT(*)` })
          .from(cancellationRequests)
          .leftJoin(reservations, eq(cancellationRequests.linkedReservationId, reservations.id))
          .where(whereClause),
      ]);

      // KPIs — agregados en BD con COUNT GROUP BY, sin cargar toda la tabla en memoria
      const [kpiByOpStatus, kpiByResStatus, kpiByFinStatus] = await Promise.all([
        db.select({ status: cancellationRequests.operationalStatus, count: sql<number>`COUNT(*)` })
          .from(cancellationRequests).where(own.requests).groupBy(cancellationRequests.operationalStatus),
        db.select({ status: cancellationRequests.resolutionStatus, count: sql<number>`COUNT(*)` })
          .from(cancellationRequests).where(own.requests).groupBy(cancellationRequests.resolutionStatus),
        db.select({ status: cancellationRequests.financialStatus, count: sql<number>`COUNT(*)` })
          .from(cancellationRequests).where(own.requests).groupBy(cancellationRequests.financialStatus),
      ]);
      const opCount = (s: string) => Number(kpiByOpStatus.find(r => r.status === s)?.count ?? 0);
      const resCount = (s: string) => Number(kpiByResStatus.find(r => r.status === s)?.count ?? 0);
      const finCount = (s: string) => Number(kpiByFinStatus.find(r => r.status === s)?.count ?? 0);
      const kpis = {
        total: kpiByOpStatus.reduce((s, r) => s + Number(r.count), 0),
        recibidas: opCount("recibida"),
        enRevision: opCount("en_revision"),
        pendienteDocumentacion: opCount("pendiente_documentacion"),
        resueltasTotal: resCount("aceptada_total"),
        resueltasParcial: resCount("aceptada_parcial"),
        rechazadas: resCount("rechazada"),
        devueltas: finCount("devuelta_economicamente"),
        compensadasBono: finCount("compensada_bono"),
        cerradas: opCount("cerrada"),
        incidencias: opCount("incidencia"),
      };

      return { rows, kpis, total: Number(total) };
    }),

  // -- Detalle de una solicitud ----------------------------------------------
  getRequest: adminProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const [req] = await db
        .select()
        .from(cancellationRequests)
        .where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      const logs = await db
        .select()
        .from(cancellationLogs)
        .where(eq(cancellationLogs.requestId, input.id))
        .orderBy(desc(cancellationLogs.createdAt));

      let voucher = null;
      if (req.voucherId) {
        const [v] = await db
          .select()
          .from(compensationVouchers)
          .where(eq(compensationVouchers.id, req.voucherId));
        voucher = v ?? null;
      }

      let linkedReservation: {
        id: number;
        reservationNumber: string | null;
        productName: string;
        bookingDate: string;
        people: number;
        amountTotal: number;
        amountPaid: number | null;
        status: string;
        extrasJson: string | null;
        pricingType: string | null;
        unitsBooked: number | null;
        unitCapacity: number | null;
        cancellableItemsJson: string | null;
      } | null = null;
      if (req.linkedReservationId) {
        const [r] = await db
          .select({
            id: reservations.id,
            reservationNumber: reservations.reservationNumber,
            productName: reservations.productName,
            bookingDate: reservations.bookingDate,
            people: reservations.people,
            amountTotal: reservations.amountTotal,
            amountPaid: reservations.amountPaid,
            status: reservations.status,
            extrasJson: reservations.extrasJson,
            pricingType: reservations.pricingType,
            unitsBooked: reservations.unitsBooked,
            unitCapacity: reservations.unitCapacity,
            quoteId: reservations.quoteId,
          })
          .from(reservations)
          .where(eq(reservations.id, req.linkedReservationId));

        if (r) {
          // Si extrasJson está vacío pero la reserva viene de un presupuesto,
          // usamos las líneas del presupuesto como items cancelables
          let cancellableItemsJson: string | null = null;
          const hasExtras = (() => { try { return JSON.parse(r.extrasJson ?? "[]").length > 0; } catch { return false; } })();

          if (!hasExtras) {
            // Resolver quoteId por varios caminos cuando reservations.quoteId es NULL
            let quoteId: number | null = r.quoteId ?? null;

            // Fallback 1: linkedQuoteId en la propia solicitud de anulación
            if (!quoteId && req.linkedQuoteId) {
              quoteId = req.linkedQuoteId;
            }

            // Fallback 2: buscar en invoices por reservationId (siempre almacena quoteId + reservationId)
            if (!quoteId) {
              const [inv] = await db
                .select({ quoteId: invoices.quoteId })
                .from(invoices)
                .where(eq(invoices.reservationId, r.id))
                .limit(1);
              quoteId = inv?.quoteId ?? null;
            }

            if (quoteId) {
              const [q] = await db
                .select({ items: quotes.items })
                .from(quotes)
                .where(eq(quotes.id, quoteId))
                .limit(1);
              if (q?.items && Array.isArray(q.items) && q.items.length > 0) {
                const normalized = q.items.map((item: any) => ({
                  name: item.description ?? "Línea",
                  price: Math.round((item.unitPrice ?? 0) * 100),
                  quantity: item.quantity ?? 1,
                }));
                cancellableItemsJson = JSON.stringify(normalized);
              }
            }
          }

          linkedReservation = { ...r, cancellableItemsJson };
        }
      }

      return { request: req, logs, voucher, linkedReservation };
    }),

  // -- Actualizar notas internas ---------------------------------------------
  updateNotes: adminProcedure
    .input(z.object({ id: z.number(), adminNotes: z.string() }))
    .mutation(async ({ input, ctx }) => {
      await db
        .update(cancellationRequests)
        .set({ adminNotes: input.adminNotes })
        .where(eq(cancellationRequests.id, input.id));
      await addLog(input.id, "note_added", { notes: input.adminNotes }, ctx.user.id, ctx.user.name ?? "Admin");
      return { success: true };
    }),

  // -- Asignar responsable ---------------------------------------------------
  assignUser: adminProcedure
    .input(z.object({ id: z.number(), userId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await db
        .update(cancellationRequests)
        .set({ assignedUserId: input.userId })
        .where(eq(cancellationRequests.id, input.id));
      await addLog(input.id, "assigned", { userId: input.userId }, ctx.user.id, ctx.user.name ?? "Admin");
      return { success: true };
    }),

  // -- ACCIÓN: Rechazar solicitud --------------------------------------------
  rejectRequest: adminProcedure
    .input(
      z.object({
        id: z.number(),
        adminText: z.string().optional(),
        sendEmail: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      // Al rechazar cerramos directamente el expediente — no hay pasos pendientes.
      await db.update(cancellationRequests).set({
        operationalStatus: "cerrada",
        resolutionStatus: "rechazada",
        financialStatus: "sin_compensacion",
        compensationType: "ninguna",
        closedAt: new Date(),
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(
        input.id, "rejected",
        { adminText: input.adminText, emailSent: input.sendEmail && !!req.email },
        ctx.user.id, ctx.user.name ?? "Admin",
        req.operationalStatus, "cerrada"
      );

      if (input.sendEmail && req.email) {
        await sendManagedEmail({
          templateKey: "cancellation_rejected",
          triggerEvent: "cancellation_rejected",
          recipientEmail: req.email,
          subject: `Resolución de tu solicitud de anulación #${input.id}`,
          html: emailRechazo(req.fullName, input.id, input.adminText),
          relatedEntityType: "cancellation_request",
          relatedEntityId: input.id,
          extraCc: await getCopyEmail(),
        });
        await addLog(input.id, "email_sent", { type: "rechazo", to: req.email }, ctx.user.id, ctx.user.name ?? "Admin");
      }

      // GHL — fire and forget
      if (req.email) {
        setImmediate(async () => {
          try {
            const creds = await getGHLCredentials();
            if (!creds) return;
            let ghlId = req.ghlContactId ?? null;
            if (!ghlId) {
              ghlId = await createGHLContact({ name: req.fullName, email: req.email!, phone: req.phone ?? undefined }, creds);
              if (ghlId) await db.update(cancellationRequests).set({ ghlContactId: ghlId }).where(eq(cancellationRequests.id, input.id));
            }
            if (ghlId) await updateGHLContact(ghlId, { tags: ["anulacion_rechazada"] }, creds);
          } catch { /* silent */ }
        });
      }

      return { success: true };
    }),

  // -- ACCIÓN: Aceptar solicitud (total o parcial) ---------------------------
  acceptRequest: adminProcedure
    .input(
      z.object({
        id: z.number(),
        isPartial: z.boolean().default(false),
        compensationType: z.enum(["devolucion", "bono"]),
        // Scope: "total" = cancel whole reservation, "lineas" = cancel specific extras only
        cancellationScope: z.enum(["total", "lineas"]).default("total"),
        cancelledItems: z.array(z.object({
          index: z.number(),
          name: z.string(),
          priceCents: z.number(),
          quantity: z.number(),
        })).optional(),
        // Devolución
        refundAmount: z.number().optional(),
        refundNote: z.string().optional(),
        refundDate: z.string().optional(),
        // Bono
        activityName: z.string().optional(),
        voucherValue: z.number().optional(),
        voucherExpiresAt: z.string().optional(),
        voucherConditions: z.string().optional(),
        voucherNotes: z.string().optional(),
        sendEmail: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      // Rechazo rápido (informativo): la garantía real es el reclamo atómico dentro de la transacción (acceptWithClaim).
      if (req.resolutionStatus !== "sin_resolver") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Esta solicitud ya tiene resolución: "${req.resolutionStatus}". No se puede aceptar de nuevo.`,
        });
      }

      // «Por líneas» sin líneas NO se convierte en anulación total: se rechaza sin ejecutar nada.
      const byLines = input.cancellationScope === "lineas";
      if (byLines && !input.cancelledItems?.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Has elegido anular por líneas pero no hay ninguna línea seleccionada. No se ha ejecutado nada: selecciona al menos una línea o cambia el ámbito a anulación total.",
        });
      }

      const resolutionStatus = input.isPartial ? "aceptada_parcial" : "aceptada_total";
      const common = {
        operationalStatus: "resuelta" as const,
        resolutionStatus: resolutionStatus as "aceptada_parcial" | "aceptada_total",
        cancellationScope: input.cancellationScope,
        cancelledItemsJson: input.cancelledItems ? JSON.stringify(input.cancelledItems) : null,
      };
      const adminUserName = ctx.user.name ?? "Admin";

      let result;
      if (input.compensationType === "devolucion") {
        if (!input.refundAmount || input.refundAmount <= 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "El importe de devolución es obligatorio" });
        }
        result = await acceptWithClaim({
          requestId: input.id,
          claimFields: { ...common, financialStatus: "pendiente_devolucion", compensationType: "devolucion", resolvedAmount: String(input.refundAmount) },
          scope: byLines ? "lineas" : "total",
          cancelledItems: input.cancelledItems,
          refundAmount: input.refundAmount,
          compensationType: "devolucion",
          adminUserId: ctx.user.id,
          adminUserName,
        });

        await addLog(
          input.id, input.isPartial ? "accepted_partial" : "accepted_total",
          { type: "devolucion", amount: input.refundAmount, note: input.refundNote, date: input.refundDate },
          ctx.user.id, adminUserName,
          req.operationalStatus, "resuelta"
        );

        if (input.sendEmail && req.email) {
          await sendManagedEmail({
            templateKey: "cancellation_accepted_refund",
            triggerEvent: "cancellation_accepted_refund",
            recipientEmail: req.email,
            subject: `Aceptación de tu solicitud de anulación #${input.id}`,
            html: emailAceptacionDevolucion(req.fullName, input.id, String(input.refundAmount), input.isPartial),
            relatedEntityType: "cancellation_request",
            relatedEntityId: input.id,
            extraCc: await getCopyEmail(),
          });
          await addLog(input.id, "email_sent", { type: "aceptacion_devolucion", to: req.email }, ctx.user.id, adminUserName);
        }

      } else {
        // Bono
        if (!input.voucherValue || input.voucherValue <= 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "El valor del bono es obligatorio" });
        }
        const code = generateVoucherCode();

        result = await acceptWithClaim({
          requestId: input.id,
          claimFields: { ...common, financialStatus: "compensada_bono", compensationType: "bono", resolvedAmount: String(input.voucherValue) },
          // El bono y su código de descuento se crean DENTRO de la misma transacción: una llamada perdedora no los crea.
          afterClaim: async (tx) => {
            const [vResult] = await tx.insert(compensationVouchers).values({
              requestId: input.id,
              code,
              type: "actividad",
              activityName: input.activityName ?? `Actividad ${companyName()}`,
              value: String(input.voucherValue),
              expiresAt: input.voucherExpiresAt ? new Date(input.voucherExpiresAt) : undefined,
              conditions: input.voucherConditions,
              notes: input.voucherNotes,
              status: "enviado",
              sentAt: new Date(),
            });
            const voucherId = (vResult as { insertId: number }).insertId;

            // Registrar en discount_codes para que sea canjeable en reservas (importe fijo, uso único, vinculado al cliente y al voucher).
            const discountName = `Bono compensatorio #${input.id} — ${input.activityName ?? companyName()}`;
            const discountDescription = [
              `Bono emitido como compensación por anulación de reserva.`,
              input.activityName ? `Actividad: ${input.activityName}.` : null,
              input.voucherConditions ? `Condiciones: ${input.voucherConditions}` : null,
            ].filter(Boolean).join(" ");
            await tx.insert(discountCodes).values({
              code,
              name: discountName,
              description: discountDescription,
              discountType: "fixed",
              discountPercent: "0",
              discountAmount: String(input.voucherValue!.toFixed(2)),
              expiresAt: input.voucherExpiresAt ? new Date(input.voucherExpiresAt) : undefined,
              status: "active",
              maxUses: 1,
              currentUses: 0,
              observations: `Generado automáticamente desde anulación #${input.id}. Voucher ID: ${voucherId}.`,
              origin: "voucher",
              compensationVoucherId: voucherId,
              clientEmail: req.email ?? undefined,
              clientName: req.fullName ?? undefined,
            } as any);
            await tx.update(cancellationRequests).set({ voucherId }).where(eq(cancellationRequests.id, input.id));
            return { voucherId, code };
          },
          scope: byLines ? "lineas" : "total",
          cancelledItems: input.cancelledItems,
          refundAmount: undefined,
          compensationType: "bono",
          adminUserId: ctx.user.id,
          adminUserName,
        });

        await addLog(
          input.id, input.isPartial ? "accepted_partial" : "accepted_total",
          { type: "bono", voucherCode: code, value: input.voucherValue, activityName: input.activityName },
          ctx.user.id, adminUserName,
          req.operationalStatus, "resuelta"
        );
        await addLog(input.id, "voucher_generated", { code, voucherId: result.voucherId, discountCodeCreated: true }, ctx.user.id, adminUserName);

        if (input.sendEmail && req.email) {
          const expiresStr = input.voucherExpiresAt
            ? new Date(input.voucherExpiresAt).toLocaleDateString("es-ES")
            : "Sin caducidad";
          await sendManagedEmail({
            templateKey: "cancellation_accepted_voucher",
            triggerEvent: "cancellation_accepted_voucher",
            recipientEmail: req.email,
            subject: `Bono de compensación — Solicitud #${input.id}`,
            html: emailAceptacionBono(
              req.fullName, input.id, code,
              input.activityName ?? `Actividad ${companyName()}`,
              String(input.voucherValue), expiresStr, input.isPartial
            ),
            relatedEntityType: "cancellation_request",
            relatedEntityId: input.id,
            extraCc: await getCopyEmail(),
          });
          await addLog(input.id, "email_sent", { type: "aceptacion_bono", to: req.email }, ctx.user.id, adminUserName);
        }
      }

      // GHL — fire and forget
      if (req.email) {
        setImmediate(async () => {
          try {
            const creds = await getGHLCredentials();
            if (!creds) return;
            let ghlId = req.ghlContactId ?? null;
            if (!ghlId) {
              ghlId = await createGHLContact({ name: req.fullName, email: req.email!, phone: req.phone ?? undefined }, creds);
              if (ghlId) await db.update(cancellationRequests).set({ ghlContactId: ghlId }).where(eq(cancellationRequests.id, input.id));
            }
            if (ghlId) {
              const tag = input.compensationType === "devolucion" ? "anulacion_aceptada_devolucion" : "anulacion_aceptada_bono";
              await updateGHLContact(ghlId, { tags: [tag] }, creds);
            }
          } catch { /* silent */ }
        });
      }

      return { success: true, voucherId: result.voucherId, cancellationNumber: result.cancellationNumber, creditNoteNumber: result.creditNoteNumber };
    }),

  // -- ACCIÓN: Solicitar documentación --------------------------------------
  requestDocumentation: adminProcedure
    .input(
      z.object({
        id: z.number(),
        text: z.string().min(10),
        sendEmail: z.boolean().default(true),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      await db.update(cancellationRequests).set({
        operationalStatus: "pendiente_documentacion",
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(
        input.id, "doc_requested",
        { text: input.text, emailSent: input.sendEmail && !!req.email },
        ctx.user.id, ctx.user.name ?? "Admin",
        req.operationalStatus, "pendiente_documentacion"
      );

      let emailSent = false;
      if (input.sendEmail && req.email) {
        const docResult = await sendManagedEmail({
          templateKey: "cancellation_documentation",
          triggerEvent: "cancellation_docs_requested",
          recipientEmail: req.email,
          subject: `Documentación requerida — Solicitud #${input.id}`,
          html: emailSolicitudDocumentacion(req.fullName, input.id, input.text),
          relatedEntityType: "cancellation_request",
          relatedEntityId: input.id,
          extraCc: await getCopyEmail(),
        });
        emailSent = docResult.sent;
        if (emailSent) {
          await addLog(input.id, "email_sent", { type: "solicitud_documentacion", to: req.email }, ctx.user.id, ctx.user.name ?? "Admin");
        } else {
          console.error(`[Cancellations] requestDocumentation email FAILED for request #${input.id} ? ${req.email}`);
          await addLog(input.id, "email_failed", { type: "solicitud_documentacion", to: req.email }, ctx.user.id, ctx.user.name ?? "Admin");
        }
      }

      return { success: true, emailSent };
    }),

  // -- ACCIÓN: Marcar incidencia ---------------------------------------------
  markIncidence: adminProcedure
    .input(
      z.object({
        id: z.number(),
        note: z.string().optional(),
        economicIncidence: z.boolean().default(false),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      await db.update(cancellationRequests).set({
        operationalStatus: "incidencia",
        financialStatus: input.economicIncidence ? "incidencia_economica" : req.financialStatus,
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(
        input.id, "incidence",
        { note: input.note, economicIncidence: input.economicIncidence },
        ctx.user.id, ctx.user.name ?? "Admin",
        req.operationalStatus, "incidencia"
      );

      return { success: true };
    }),

  // -- ACCIÓN: Cambiar estado operativo -------------------------------------
  updateOperationalStatus: adminProcedure
    .input(
      z.object({
        id: z.number(),
        status: z.enum(["recibida", "en_revision", "pendiente_documentacion", "pendiente_decision", "resuelta", "cerrada", "incidencia"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      await db.update(cancellationRequests).set({
        operationalStatus: input.status,
        closedAt: input.status === "cerrada" ? new Date() : req.closedAt,
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(
        input.id, "status_change",
        { field: "operationalStatus" },
        ctx.user.id, ctx.user.name ?? "Admin",
        req.operationalStatus, input.status
      );

      return { success: true };
    }),

  // -- ACCIÓN: Marcar devolución ejecutada ----------------------------------
  markRefundExecuted: adminProcedure
    .input(z.object({
      id: z.number(),
      note: z.string().optional(),
      executedAt: z.string().optional(),
      proofUrl: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });
      if (req.compensationType !== "devolucion") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Este expediente tiene compensación "${req.compensationType}", no una devolución económica.`,
        });
      }
      if (req.financialStatus === "devuelta_economicamente") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "La devolución ya fue marcada como ejecutada anteriormente.",
        });
      }
      if (req.financialStatus !== "pendiente_devolucion") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `El estado financiero actual es "${req.financialStatus}". Solo se puede marcar como ejecutada cuando está en "pendiente_devolucion".`,
        });
      }

      const executedAt = input.executedAt ? new Date(input.executedAt) : new Date();
      // Transición condicional: dos marcas simultáneas no pueden ganar las dos (ni enviar dos correos).
      const [marked] = await db.update(cancellationRequests).set({
        financialStatus: "devuelta_economicamente",
        refundExecutedAt: executedAt,
        refundProofUrl: input.proofUrl ?? null,
      }).where(and(eq(cancellationRequests.id, input.id), eq(cancellationRequests.financialStatus, "pendiente_devolucion")));
      if (Number((marked as { affectedRows?: number })?.affectedRows ?? 0) !== 1) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La devolución ya fue marcada como ejecutada anteriormente." });
      }

      await addLog(input.id, "refund_executed", { note: input.note, proofUrl: input.proofUrl, executedAt: executedAt.toISOString(), oldStatus: req.financialStatus }, ctx.user.id, ctx.user.name ?? "Admin");

      if (req.email) {
        const amount = req.resolvedAmount != null ? Number(req.resolvedAmount).toFixed(2) : "—";
        const executedAtFormatted = executedAt.toLocaleDateString("es-ES", { day: "2-digit", month: "long", year: "numeric" });
        const refundResult = await sendManagedEmail({
          templateKey: "cancellation_refund_executed",
          triggerEvent: "cancellation_refund_executed",
          recipientEmail: req.email,
          subject: `Devolución realizada — Solicitud #${input.id}`,
          html: buildCancellationRefundExecutedHtml({
            fullName: req.fullName,
            requestId: input.id,
            amount,
            executedAt: executedAtFormatted,
          }),
          relatedEntityType: "cancellation_request",
          relatedEntityId: input.id,
          extraCc: await getCopyEmail(),
        });
        const emailSent = refundResult.sent;
        if (emailSent) {
          await addLog(input.id, "email_sent", { type: "refund_executed_notification", to: req.email }, ctx.user.id, ctx.user.name ?? "Admin");
        } else {
          console.error(`[Cancellations] markRefundExecuted email FAILED for request #${input.id} ? ${req.email}`);
        }
      }

      return { success: true };
    }),

  // -- ACCIÓN: Marcar bono enviado -------------------------------------------
  markVoucherSent: adminProcedure
    .input(z.object({ id: z.number(), voucherId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await db.update(compensationVouchers).set({
        status: "enviado",
        sentAt: new Date(),
      }).where(eq(compensationVouchers.id, input.voucherId));

      await db.update(cancellationRequests).set({
        financialStatus: "compensada_bono",
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(input.id, "voucher_sent", { voucherId: input.voucherId }, ctx.user.id, ctx.user.name ?? "Admin");
      return { success: true };
    }),

  // -- ACCIÓN: Cerrar expediente ---------------------------------------------
  closeRequest: adminProcedure
    .input(z.object({ id: z.number(), note: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      // Validar que hay resolución antes de cerrar
      if (req.resolutionStatus === "sin_resolver") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "No se puede cerrar un expediente sin resolución. Rechaza o acepta primero la solicitud.",
        });
      }

      await db.update(cancellationRequests).set({
        operationalStatus: "cerrada",
        closedAt: new Date(),
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(
        input.id, "closed",
        { note: input.note },
        ctx.user.id, ctx.user.name ?? "Admin",
        req.operationalStatus, "cerrada"
      );

      return { success: true };
    }),

  // -- Actualizar estado financiero manualmente ------------------------------
  updateFinancialStatus: adminProcedure
    .input(
      z.object({
        id: z.number(),
        financialStatus: z.enum(["sin_compensacion", "pendiente_devolucion", "devuelta_economicamente", "pendiente_bono", "compensada_bono", "compensacion_mixta", "incidencia_economica"]),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      await db.update(cancellationRequests).set({ financialStatus: input.financialStatus }).where(eq(cancellationRequests.id, input.id));
      await addLog(input.id, "status_change", { field: "financialStatus" }, ctx.user.id, ctx.user.name ?? "Admin", req.financialStatus, input.financialStatus);
      return { success: true };
    }),

  // -- ACCIÓN: Revertir resolución (deshacer aceptación o rechazo) -------------
  revertResolution: adminProcedure
    .input(z.object({ id: z.number(), reason: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });
      if (req.resolutionStatus === "sin_resolver") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Esta solicitud no tiene resolución que revertir." });
      }

      const oldResolution = req.resolutionStatus;
      const oldOperational = req.operationalStatus;
      const oldFinancial = req.financialStatus;

      await db.update(cancellationRequests).set({
        resolutionStatus: "sin_resolver",
        operationalStatus: "en_revision",
        financialStatus: "sin_compensacion",
        compensationType: null,
        resolvedAmount: null,
        closedAt: null,
      }).where(eq(cancellationRequests.id, input.id));

      await addLog(
        input.id, "resolution_reverted",
        { reason: input.reason, oldResolution, oldOperational, oldFinancial },
        ctx.user.id, ctx.user.name ?? "Admin",
        oldResolution, "sin_resolver"
      );

      return { success: true };
    }),

  // -- Enviar todos los templates de email a una dirección (test/auditoría) ----
  sendTestEmails: adminProcedure
    .input(z.object({ to: z.string().email() }))
    .mutation(async ({ input }) => {
      const SAMPLE_NAME = "Carlos García López";
      const SAMPLE_ID = 99;
      const SAMPLE_LOCATOR = "NYD-2026-TEST";
      const SAMPLE_DATE = "20 de abril de 2026";

      const templates: { subject: string; html: string }[] = [
        {
          subject: `[1/8] Solicitud de anulación recibida — Ref. #${SAMPLE_ID}`,
          html: buildCancellationReceivedHtml({
            fullName: SAMPLE_NAME,
            requestId: SAMPLE_ID,
            locator: SAMPLE_LOCATOR,
            reason: "meteorologicas",
          }),
        },
        {
          subject: `[2/8] Documentación requerida — Solicitud #${SAMPLE_ID}`,
          html: emailSolicitudDocumentacion(
            SAMPLE_NAME,
            SAMPLE_ID,
            "Por favor, adjunta el parte meteorológico oficial de AEMET correspondiente al día de la actividad, o cualquier justificante oficial que acredite las condiciones adversas."
          ),
        },
        {
          subject: `[3/8] Resolución de tu solicitud de anulación #${SAMPLE_ID} — RECHAZADA`,
          html: emailRechazo(
            SAMPLE_NAME,
            SAMPLE_ID,
            "Según nuestras condiciones generales, las cancelaciones por condiciones meteorológicas deben solicitarse con un mínimo de 24h de antelación a la actividad."
          ),
        },
        {
          subject: `[4/8] Aceptación de tu solicitud #${SAMPLE_ID} — Devolución TOTAL`,
          html: emailAceptacionDevolucion(SAMPLE_NAME, SAMPLE_ID, "405.00", false),
        },
        {
          subject: `[5/8] Aceptación de tu solicitud #${SAMPLE_ID} — Devolución PARCIAL`,
          html: emailAceptacionDevolucion(SAMPLE_NAME, SAMPLE_ID, "135.00", true),
        },
        {
          subject: `[6/8] Bono de compensación TOTAL — Solicitud #${SAMPLE_ID}`,
          html: emailAceptacionBono(
            SAMPLE_NAME,
            SAMPLE_ID,
            "BON-2026-TEST1",
            "Experiencia de ejemplo",
            "405.00",
            "31 de diciembre de 2026",
            false
          ),
        },
        {
          subject: `[7/8] Bono de compensación PARCIAL — Solicitud #${SAMPLE_ID}`,
          html: emailAceptacionBono(
            SAMPLE_NAME,
            SAMPLE_ID,
            "BON-2026-TEST2",
            "Experiencia de ejemplo",
            "135.00",
            "31 de diciembre de 2026",
            true
          ),
        },
        {
          subject: `[8/8] Devolución realizada — Solicitud #${SAMPLE_ID}`,
          html: buildCancellationRefundExecutedHtml({
            fullName: SAMPLE_NAME,
            requestId: SAMPLE_ID,
            amount: "405.00",
            executedAt: SAMPLE_DATE,
          }),
        },
      ];

      const results: { subject: string; sent: boolean }[] = [];
      for (const t of templates) {
        const sent = await sendEmail({ to: input.to, subject: t.subject, html: t.html });
        results.push({ subject: t.subject, sent });
      }

      const failed = results.filter(r => !r.sent).length;
      return { total: templates.length, failed, results };
    }),

  // -- Eliminar solicitud ----------------------------------------------------
  deleteRequest: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      await db.delete(cancellationLogs).where(eq(cancellationLogs.requestId, input.id));
      await db.delete(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      return { success: true };
    }),

  // -- Contadores para sidebar badge ------------------------------------------
  getCounters: adminProcedure
    .query(async ({ ctx }) => {
      const own = await ownRequests(ctx.user);
      const rows = await db
        .select({
          status: cancellationRequests.operationalStatus,
          count: sql<number>`COUNT(*)`,
          totalRefundable: sql<number>`COALESCE(SUM(CAST(resolved_amount AS DECIMAL(10,2))), 0)`,
        })
        .from(cancellationRequests)
        .where(own.requests)
        .groupBy(cancellationRequests.operationalStatus);
      const get = (s: string) => Number(rows.find(r => r.status === s)?.count ?? 0);
      const val = (s: string) => Number(rows.find(r => r.status === s)?.totalRefundable ?? 0);
      const pendingStatuses = ["recibida", "en_revision", "pendiente_documentacion", "pendiente_decision"];
      return {
        total: rows.reduce((s, r) => s + Number(r.count), 0),
        pending: get("recibida") + get("en_revision") + get("pendiente_documentacion") + get("pendiente_decision"),
        incidencias: get("incidencia"),
        importePendiente: pendingStatuses.reduce((s, st) => s + val(st), 0),
        importeIncidencias: val("incidencia"),
        importeTotal: rows.reduce((s, r) => s + Number(r.totalRefundable), 0),
      };
    }),

  // -- Subir PDF de bono a S3 ------------------------------------------------
  uploadVoucherPdf: adminProcedure
    .input(
      z.object({
        voucherId: z.number(),
        pdfBase64: z.string(),
        filename: z.string(),
      })
    )
    .mutation(async ({ input }) => {
      const buffer = Buffer.from(input.pdfBase64, "base64");
      const key = `vouchers/${input.voucherId}-${input.filename}`;
      const { url } = await storagePut(key, buffer, "application/pdf", { category: "voucher", originalName: input.filename, owner: { type: "voucher", id: input.voucherId } });

      await db.update(compensationVouchers).set({ pdfUrl: url }).where(eq(compensationVouchers.id, input.voucherId));
      return { url };
    }),

  // -- Consultar impacto de una anulación (preview antes de aprobar) ------------
  getImpact: adminProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      let reservation = null;
      let reservationOp = null;
      let reavExpedient = null;

      if (req.linkedReservationId) {
        const [r] = await db.select().from(reservations).where(eq(reservations.id, req.linkedReservationId));
        reservation = r ?? null;

        const [op] = await db.select().from(reservationOperational)
          .where(eq(reservationOperational.reservationId, req.linkedReservationId))
          .limit(1);
        reservationOp = op ?? null;

        const [exp] = await db.select().from(reavExpedients)
          .where(eq(reavExpedients.reservationId, req.linkedReservationId))
          .limit(1);
        reavExpedient = exp ?? null;
      }

      return {
        request: req,
        propagation: {
          willCancelReservation: !!reservation && reservation.status !== "cancelled",
          willUpdateOperational: !!reservationOp && reservationOp.opStatus !== "anulado",
          willCloseReav: !!reavExpedient && reavExpedient.operativeStatus !== "anulado",
          willCreateRefundTransaction: !!req.resolvedAmount && parseFloat(String(req.resolvedAmount)) > 0,
          reservationRef: reservation ? (reservation as any).reservationRef ?? null : null,
          reavExpedientNumber: reavExpedient ? reavExpedient.expedientNumber : null,
        },
      };
    }),

  // -- Crear solicitud manual (admin) -----------------------------------------
  createManualRequest: adminProcedure
    .input(
      z.object({
        fullName: z.string().min(2),
        email: z.string().email().optional(),
        phone: z.string().optional(),
        activityDate: z.string().min(1),
        reason: z.enum(["meteorologicas", "accidente", "enfermedad", "desistimiento", "otra"]),
        reasonDetail: z.string().optional(),
        locator: z.string().optional(),
        adminNotes: z.string().optional(),
        linkedReservationId: z.number().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [result] = await db.insert(cancellationRequests).values({
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        activityDate: input.activityDate,
        reason: input.reason,
        reasonDetail: input.reasonDetail,
        termsChecked: true,
        source: "admin_manual",
        locator: input.locator,
        adminNotes: input.adminNotes,
        operationalStatus: "recibida",
        resolutionStatus: "sin_resolver",
        financialStatus: "sin_compensacion",
        compensationType: "ninguna",
        linkedReservationId: input.linkedReservationId,
        assignedUserId: ctx.user.id,
      });
      const requestId = (result as { insertId: number }).insertId;

      // Si viene con reserva vinculada, actualizar el FK inverso
      if (input.linkedReservationId) {
        await db.update(reservations)
          .set({ cancellationRequestId: requestId } as any)
          .where(eq(reservations.id, input.linkedReservationId));
      }

      await addLog(requestId, "created", {
        source: "admin_manual",
        adminUserId: ctx.user.id,
        linkedReservationId: input.linkedReservationId,
      }, ctx.user.id, ctx.user.name ?? "Admin");

      await logActivity(
        "reservation",
        requestId,
        "cancellation_request_created_manual",
        ctx.user.id,
        ctx.user.name ?? "Admin",
        { fullName: input.fullName, reason: input.reason, activityDate: input.activityDate }
      ).catch(() => {});

      // Email acuse de recibo al cliente (mismo que en la landing pública)
      if (input.email) {
        await sendManagedEmail({
          templateKey: "cancellation_received",
          triggerEvent: "cancellation_request_submitted_admin",
          recipientEmail: input.email,
          subject: `Solicitud de anulación recibida — Ref. #${requestId}`,
          html: emailAcuseRecibo(input.fullName, requestId, input.locator, input.reason),
          relatedEntityType: "cancellation_request",
          relatedEntityId: requestId,
          extraCc: await getCopyEmail(),
          sentByUserId: (ctx.user as any).id,
        });
        await addLog(requestId, "email_sent", { type: "acuse_recibo", to: input.email }, ctx.user.id, ctx.user.name ?? "Admin");
      }

      return { success: true, requestId };
    }),

  // -- Vincular solicitud a reserva existente (admin) --------------------------
  linkToReservation: adminProcedure
    .input(
      z.object({
        requestId: z.number(),
        reservationId: z.number(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.requestId));
      if (!req) throw new TRPCError({ code: "NOT_FOUND", message: "Solicitud no encontrada" });

      const [res] = await db.select().from(reservations).where(eq(reservations.id, input.reservationId));
      if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Reserva no encontrada" });

      // Desvincula la solicitud anterior de la reserva (si la hubiera)
      if (req.linkedReservationId && req.linkedReservationId !== input.reservationId) {
        await db.update(reservations)
          .set({ cancellationRequestId: null } as any)
          .where(eq(reservations.id, req.linkedReservationId));
      }

      await db.update(cancellationRequests)
        .set({ linkedReservationId: input.reservationId, locator: (res as any).reservationNumber ?? req.locator })
        .where(eq(cancellationRequests.id, input.requestId));

      await db.update(reservations)
        .set({ cancellationRequestId: input.requestId } as any)
        .where(eq(reservations.id, input.reservationId));

      await addLog(
        input.requestId, "linked_reservation",
        { reservationId: input.reservationId, reservationNumber: (res as any).reservationNumber },
        ctx.user.id, ctx.user.name ?? "Admin"
      );

      return { success: true };
    }),

  // -- Buscar reservas para vinculación (admin) ---------------------------------
  searchReservations: adminProcedure
    .input(z.object({ query: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const own = await ownRequests(ctx.user);
      const q = `%${input.query}%`;
      const rows = await db
        .select({
          id: reservations.id,
          reservationNumber: reservations.reservationNumber,
          customerName: reservations.customerName,
          customerEmail: reservations.customerEmail,
          productName: reservations.productName,
          bookingDate: reservations.bookingDate,
          status: reservations.status,
          cancellationRequestId: sql<number | null>`${reservations.cancellationRequestId}`,
        })
        .from(reservations)
        .where(
          and(
            sql`${reservations.status} != 'cancelled'`,
            own.reservation?.id(reservations.id),
            or(
              like(reservations.reservationNumber, q),
              like(reservations.customerName, q),
              like(reservations.customerEmail, q),
              like(reservations.merchantOrder, q),
            )
          )
        )
        .orderBy(desc(reservations.createdAt))
        .limit(10);
      return rows;
    }),

  // -- Anular reserva directamente desde CRM (atajo ejecutivo) -----------------
  // Crea la solicitud ya cerrada y ejecuta propagateCancellation en un solo paso.
  cancelReservationDirect: adminProcedure
    .input(
      z.object({
        reservationId: z.number(),
        reason: z.enum(["meteorologicas", "accidente", "enfermedad", "desistimiento", "otra"]),
        reasonDetail: z.string().optional(),
        compensationType: z.enum(["devolucion", "bono", "ninguna"]),
        refundAmount: z.number().optional(),   // solo si compensationType = devolucion
        adminNotes: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Todo en UNA transacción (reserva bloqueada, guardias, solicitud, números, abono y DEV): ver cancelDirectAtomic.
      const done = await cancelDirectAtomic({
        reservationId: input.reservationId,
        reason: input.reason,
        reasonDetail: input.reasonDetail,
        compensationType: input.compensationType,
        refundAmount: input.refundAmount,
        adminNotes: input.adminNotes,
        adminUserId: ctx.user.id,
        adminUserName: ctx.user.name ?? "Admin",
      });
      const { requestId, cancellationNumber, creditNoteNumber } = done;

      await logActivity(
        "reservation",
        input.reservationId,
        "reservation_cancelled_direct",
        ctx.user.id,
        ctx.user.name ?? "Admin",
        { cancellationNumber, creditNoteNumber: creditNoteNumber ?? null, reason: input.reason }
      ).catch(() => {});

      // Email de resolución al cliente (mismo template que acceptRequest)
      if (done.customerEmail) {
        if (input.compensationType === "devolucion" && input.refundAmount) {
          await sendEmail({
            to: done.customerEmail,
            cc: await getCopyEmail(),
            subject: `Aceptación de tu solicitud de anulación #${requestId}`,
            html: emailAceptacionDevolucion(done.customerName, requestId, String(input.refundAmount), false),
            category: "cancellation",
          }).catch(() => {});
        } else {
          // Sin compensación o bono sin datos de voucher: notificamos la aceptación sin importe
          await sendEmail({
            to: done.customerEmail,
            cc: await getCopyEmail(),
            subject: `Aceptación de tu solicitud de anulación #${requestId}`,
            html: emailAceptacionDevolucion(done.customerName, requestId, "0.00", false),
            category: "cancellation",
          }).catch(() => {});
        }
        await addLog(requestId, "email_sent", { type: "aceptacion", to: done.customerEmail }, ctx.user.id, ctx.user.name ?? "Admin");
      }

      return { success: true, requestId, cancellationNumber, creditNoteNumber };
    }),

  // -- ACCIÓN: Registrar reclamación post-cierre del cliente -----------------
  addClientReclamation: adminProcedure
    .input(z.object({
      id: z.number(),
      description: z.string().min(1, "La descripción es obligatoria"),
    }))
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      await addLog(
        input.id,
        "client_reclamation",
        { description: input.description },
        ctx.user.id,
        ctx.user.name ?? "Admin"
      );

      return { success: true };
    }),

  // -- GESTIÓN DE BONOS -----------------------------------------------------

  getVoucherCounters: adminProcedure
    .query(async ({ ctx }) => {
      const own = await ownRequests(ctx.user);
      const rows = await db
        .select({
          status: compensationVouchers.status,
          count: sql<number>`COUNT(*)`,
          totalValue: sql<number>`SUM(CAST(value AS DECIMAL(10,2)))`,
        })
        .from(compensationVouchers)
        .where(own.requests ? sql`${compensationVouchers.requestId} IN (SELECT ${cancellationRequests.id} FROM ${cancellationRequests} WHERE ${own.requests})` : undefined)
        .groupBy(compensationVouchers.status);

      const cnt = (s: string) => Number(rows.find(r => r.status === s)?.count ?? 0);
      const val = (s: string) => Number(rows.find(r => r.status === s)?.totalValue ?? 0);

      return {
        total: rows.reduce((s, r) => s + Number(r.count), 0),
        activos: cnt("enviado") + cnt("generado"),
        canjeados: cnt("canjeado"),
        caducados: cnt("caducado"),
        anulados: cnt("anulado"),
        importePendiente: Math.round((val("enviado") + val("generado")) * 100) / 100,
      };
    }),

  listVouchers: adminProcedure
    .input(z.object({
      status: z.enum(["all", "generado", "enviado", "canjeado", "caducado", "anulado"]).default("all"),
      search: z.string().optional(),
      limit: z.number().default(100),
    }))
    .query(async ({ ctx, input }) => {
      const own = await ownRequests(ctx.user);
      const conditions: ReturnType<typeof eq>[] = [];
      if (input.status !== "all") {
        conditions.push(eq(compensationVouchers.status, input.status as "generado" | "enviado" | "canjeado" | "caducado" | "anulado"));
      }

      const rows = await db
        .select({
          id: compensationVouchers.id,
          code: compensationVouchers.code,
          activityName: compensationVouchers.activityName,
          value: compensationVouchers.value,
          status: compensationVouchers.status,
          expiresAt: compensationVouchers.expiresAt,
          issuedAt: compensationVouchers.issuedAt,
          sentAt: compensationVouchers.sentAt,
          redeemedAt: compensationVouchers.redeemedAt,
          requestId: compensationVouchers.requestId,
          clientName: cancellationRequests.fullName,
          clientEmail: cancellationRequests.email,
          cancellationNumber: cancellationRequests.cancellationNumber,
          linkedReservationId: cancellationRequests.linkedReservationId,
          reservationNumber: reservations.reservationNumber,
          discountCodeStatus: discountCodes.status,
          currentUses: discountCodes.currentUses,
        })
        .from(compensationVouchers)
        .leftJoin(cancellationRequests, eq(cancellationRequests.id, compensationVouchers.requestId))
        .leftJoin(reservations, eq(reservations.id, cancellationRequests.linkedReservationId))
        .leftJoin(discountCodes, eq(discountCodes.compensationVoucherId, compensationVouchers.id))
        .where(and(...conditions, own.requests))
        .orderBy(desc(compensationVouchers.issuedAt))
        .limit(input.limit);

      // Filtro de búsqueda en JS (evita complejidad JOIN para texto)
      if (input.search) {
        const s = input.search.toLowerCase();
        return rows.filter(r =>
          r.code.toLowerCase().includes(s) ||
          (r.clientName ?? "").toLowerCase().includes(s) ||
          (r.clientEmail ?? "").toLowerCase().includes(s) ||
          (r.cancellationNumber ?? "").toLowerCase().includes(s)
        );
      }

      return rows;
    }),

  // -- Ver detalle completo de un bono ------------------------------------------
  getVoucherById: adminProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const [v] = await db
        .select({
          id: compensationVouchers.id,
          code: compensationVouchers.code,
          activityName: compensationVouchers.activityName,
          value: compensationVouchers.value,
          status: compensationVouchers.status,
          expiresAt: compensationVouchers.expiresAt,
          issuedAt: compensationVouchers.issuedAt,
          sentAt: compensationVouchers.sentAt,
          redeemedAt: compensationVouchers.redeemedAt,
          notes: compensationVouchers.notes,
          requestId: compensationVouchers.requestId,
          clientName: cancellationRequests.fullName,
          clientEmail: cancellationRequests.email,
          clientPhone: cancellationRequests.phone,
          cancellationNumber: cancellationRequests.cancellationNumber,
          linkedReservationId: cancellationRequests.linkedReservationId,
          reservationNumber: reservations.reservationNumber,
          discountCodeStatus: discountCodes.status,
          discountCodeCurrentUses: discountCodes.currentUses,
        })
        .from(compensationVouchers)
        .leftJoin(cancellationRequests, eq(cancellationRequests.id, compensationVouchers.requestId))
        .leftJoin(reservations, eq(reservations.id, cancellationRequests.linkedReservationId))
        .leftJoin(discountCodes, eq(discountCodes.compensationVoucherId, compensationVouchers.id))
        .where(eq(compensationVouchers.id, input.id))
        .limit(1);
      if (!v) throw new TRPCError({ code: "NOT_FOUND" });
      return v;
    }),

  // -- Eliminar bono permanentemente ---------------------------------------------
  deleteVoucher: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const [voucher] = await db.select().from(compensationVouchers).where(eq(compensationVouchers.id, input.id));
      if (!voucher) throw new TRPCError({ code: "NOT_FOUND" });
      if (voucher.status === "canjeado") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede eliminar un bono ya canjeado" });
      }
      await db.update(discountCodes).set({ status: "inactive", compensationVoucherId: null as any }).where(eq(discountCodes.compensationVoucherId, input.id));
      await db.delete(compensationVouchers).where(eq(compensationVouchers.id, input.id));
      if (voucher.requestId) {
        await addLog(voucher.requestId, "voucher_deleted", { voucherId: input.id, code: voucher.code }, ctx.user.id, ctx.user.name ?? "Admin");
      }
      return { success: true };
    }),

  // -- Reenviar todos los emails de un expediente a una dirección concreta ------
  resendRequestEmails: adminProcedure
    .input(z.object({
      id: z.number(),
      to: z.string().email(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, input.id));
      if (!req) throw new TRPCError({ code: "NOT_FOUND" });

      const sent: { label: string; ok: boolean }[] = [];

      // 1. Acuse de recibo
      const ackOk = await sendEmail({
        to: input.to,
        subject: `Solicitud de anulación recibida — Ref. #${req.id}`,
        html: buildCancellationReceivedHtml({
          fullName: req.fullName,
          requestId: req.id,
          locator: req.locator ?? undefined,
          reason: req.reason ?? undefined,
        }),
        category: "cancellation",
      });
      sent.push({ label: "Acuse de recibo", ok: ackOk });

      // 2. Email de resolución (si la hay)
      if (req.resolutionStatus === "rechazada") {
        const ok = await sendEmail({
          to: input.to,
          subject: `Resolución de tu solicitud de anulación #${req.id}`,
          html: emailRechazo(req.fullName, req.id, undefined),
          category: "cancellation",
        });
        sent.push({ label: "Rechazo", ok });

      } else if (req.resolutionStatus === "aceptada_total" || req.resolutionStatus === "aceptada_parcial") {
        const isPartial = req.resolutionStatus === "aceptada_parcial";

        if (req.compensationType === "devolucion") {
          const amount = req.resolvedAmount != null ? Number(req.resolvedAmount).toFixed(2) : "—";
          const ok = await sendEmail({
            to: input.to,
            subject: `Aceptación de tu solicitud de anulación #${req.id}`,
            html: emailAceptacionDevolucion(req.fullName, req.id, amount, isPartial),
            category: "cancellation",
          });
          sent.push({ label: "Aceptación devolución", ok });

        } else if (req.compensationType === "bono") {
          // Buscar el bono vinculado
          const [voucher] = await db
            .select()
            .from(compensationVouchers)
            .where(eq(compensationVouchers.requestId, req.id))
            .limit(1);

          if (voucher) {
            const expiresStr = voucher.expiresAt
              ? new Date(voucher.expiresAt).toLocaleDateString("es-ES", { day: "2-digit", month: "long", year: "numeric" })
              : "Sin caducidad";
            const ok = await sendEmail({
              to: input.to,
              subject: `Bono de compensación — Solicitud #${req.id}`,
              html: emailAceptacionBono(
                req.fullName,
                req.id,
                voucher.code,
                voucher.activityName ?? `Actividad ${companyName()}`,
                Number(voucher.value).toFixed(2),
                expiresStr,
                isPartial
              ),
              category: "cancellation",
            });
            sent.push({ label: `Bono ${voucher.code}`, ok });
          } else {
            sent.push({ label: "Bono (no encontrado)", ok: false });
          }
        }
      }

      // 3. Si ya está devuelto, también el email de confirmación de ejecución
      if (req.financialStatus === "devuelta_economicamente" && req.refundExecutedAt) {
        const amount = req.resolvedAmount != null ? Number(req.resolvedAmount).toFixed(2) : "—";
        const dateStr = new Date(req.refundExecutedAt).toLocaleDateString("es-ES", { day: "2-digit", month: "long", year: "numeric" });
        const ok = await sendEmail({
          to: input.to,
          subject: `Devolución realizada — Solicitud #${req.id}`,
          html: buildCancellationRefundExecutedHtml({
            fullName: req.fullName,
            requestId: req.id,
            amount,
            executedAt: dateStr,
          }),
          category: "refund_recorded",
        });
        sent.push({ label: "Devolución ejecutada", ok });
      }

      const failed = sent.filter(s => !s.ok).length;
      await addLog(req.id, "emails_resent", { to: input.to, sent }, ctx.user.id, ctx.user.name ?? "Admin");
      return { sent, failed };
    }),

  resendVoucherEmail: adminProcedure
    .input(z.object({ voucherId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const [voucher] = await db.select().from(compensationVouchers).where(eq(compensationVouchers.id, input.voucherId));
      if (!voucher) throw new TRPCError({ code: "NOT_FOUND" });

      const [req] = await db.select().from(cancellationRequests).where(eq(cancellationRequests.id, voucher.requestId));
      if (!req?.email) throw new TRPCError({ code: "BAD_REQUEST", message: "El expediente no tiene email registrado" });

      const expiresStr = voucher.expiresAt
        ? new Date(voucher.expiresAt).toLocaleDateString("es-ES")
        : "Sin caducidad";

      await sendEmail({
        to: req.email,
        cc: await getCopyEmail(),
        subject: `Bono de compensación — Código ${voucher.code}`,
        html: buildCancellationAcceptedVoucherHtml({
          fullName: req.fullName,
          requestId: req.id,
          voucherCode: voucher.code,
          activityName: voucher.activityName ?? `Actividad ${companyName()}`,
          value: Number(voucher.value).toFixed(2),
          expiresAt: expiresStr,
          isPartial: false,
        }),
        category: "cancellation",
      });

      await addLog(voucher.requestId, "voucher_sent", { voucherId: voucher.id, resentBy: ctx.user.id }, ctx.user.id, ctx.user.name ?? "Admin");
      return { success: true };
    }),

  extendVoucherExpiry: adminProcedure
    .input(z.object({
      voucherId: z.number(),
      newExpiresAt: z.string().min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const [voucher] = await db.select().from(compensationVouchers).where(eq(compensationVouchers.id, input.voucherId));
      if (!voucher) throw new TRPCError({ code: "NOT_FOUND" });
      if (voucher.status === "canjeado" || voucher.status === "anulado") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede modificar un bono canjeado o anulado" });
      }

      const newDate = new Date(input.newExpiresAt);
      await db.update(compensationVouchers)
        .set({ expiresAt: newDate, status: "enviado" })
        .where(eq(compensationVouchers.id, input.voucherId));

      await db.update(discountCodes)
        .set({ expiresAt: newDate, status: "active" })
        .where(eq(discountCodes.compensationVoucherId, input.voucherId));

      await addLog(voucher.requestId, "voucher_expiry_extended", { voucherId: input.voucherId, newExpiresAt: input.newExpiresAt }, ctx.user.id, ctx.user.name ?? "Admin");
      return { success: true };
    }),

  cancelVoucher: adminProcedure
    .input(z.object({
      voucherId: z.number(),
      reason: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const [voucher] = await db.select().from(compensationVouchers).where(eq(compensationVouchers.id, input.voucherId));
      if (!voucher) throw new TRPCError({ code: "NOT_FOUND" });
      if (voucher.status === "canjeado") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "No se puede anular un bono ya canjeado" });
      }

      await db.update(compensationVouchers)
        .set({ status: "anulado" })
        .where(eq(compensationVouchers.id, input.voucherId));

      await db.update(discountCodes)
        .set({ status: "inactive" })
        .where(eq(discountCodes.compensationVoucherId, input.voucherId));

      await addLog(voucher.requestId, "voucher_cancelled", { voucherId: input.voucherId, reason: input.reason ?? null }, ctx.user.id, ctx.user.name ?? "Admin");
      return { success: true };
    }),

  // -- Anulación masiva directa (solo para limpieza de datos de prueba) --------
  batchCancelDirect: adminProcedure
    .input(z.object({
      reservationNumbers: z.array(z.string()).min(1).max(50),
    }))
    .mutation(async ({ input, ctx }) => {
      const rows = await db
        .select({ id: reservations.id, reservationNumber: reservations.reservationNumber, status: reservations.status })
        .from(reservations)
        .where(inArray(reservations.reservationNumber, input.reservationNumbers));

      const toCancel = rows.filter(r => r.status !== "cancelled");
      // Origen anotado en todas las pedidas (también las que ya estaban anuladas por abandono)
      if (rows.length) {
        await db.update(reservations)
          .set({ changesLog: appendLog(cancelEntry(CANCEL_BY_PERSON, ctx.user.name ?? String(ctx.user.id), "batch_direct")) } as any)
          .where(inArray(reservations.id, rows.map(r => r.id)));
      }

      if (toCancel.length === 0) return { cancelled: 0, alreadyCancelled: rows.length, numbers: [] };

      await db.update(reservations)
        .set({ status: "cancelled" } as any)
        .where(inArray(reservations.id, toCancel.map(r => r.id)));

      await Promise.all(toCancel.map(r =>
        logActivity("reservation", r.id, "reservation_cancelled_direct", ctx.user.id, ctx.user.name ?? "Admin", { method: "batch_direct" }).catch(() => {})
      ));

      return {
        cancelled: toCancel.length,
        alreadyCancelled: rows.length - toCancel.length,
        numbers: toCancel.map(r => r.reservationNumber),
      };
    }),
});

