/**
 * Endpoint REST de notificación IPN de Redsys.
 * Redsys llama a este endpoint vía POST con los datos de la transacción.
 * NUNCA se marca una reserva como pagada solo por la URL de retorno OK.
 * Solo se actualiza el estado tras validar la firma aquí.
 */
import express from "express";
import { publicBaseUrl } from "./_core/productIdentity";
import { validateRedsysNotification } from "./redsys";
import { sendCapiEvent } from "./metaCapiRoute";
import { hadAdConsent } from "../shared/consent";
import { updateReservationPayment, getReservationByMerchantOrder, getAllReservationsByMerchantOrder, createReavExpedient, attachReavDocument, upsertClientFromReservation, postConfirmOperation, createVentaPerdidaLead, getGHLCredentials } from "./db";
import { calcularREAVSimple, validarConfiguracionREAV } from "./reav";
import { quotes, leads, invoices, reservations, transactions, paymentInstallments, bookings, clients, reavExpedients } from "../drizzle/schema";
import { and, eq } from "drizzle-orm";
import { sendReservationPaidNotifications, sendReservationFailedNotifications } from "./reservationEmails";
import { getBookingByMerchantOrder, updateBooking, updateBookingPaymentAtomic, addBookingLog } from "./restaurantsDb";
import { notifyOwner } from "./_core/notification";
import { logActivity } from "./db";
import { buildConfirmationHtml } from "./emailTemplates";
import { sendEmail } from "./mailer";
import { sendManagedEmail, logDirectEmail } from "./emailManager";
import { chargedInvoiceAmounts, QUOTE_DISCOUNT_REASON } from "./invoiceCalc";
import { invoiceClientForQuote } from "./invoiceClient";
import { reservationProductFromQuoteItems } from "./reservationUtils";
import { getBusinessEmail } from "./config";
import { brandName, brandSetting } from "./tenantBrand";
import { ensureDocumentCounter, generateDocumentNumberInTx } from "./documentNumbers";

/** El presupuesto ya tiene factura (la emitió otro camino a la vez): no se emite otra. */
class QuoteAlreadyInvoiced extends Error {}
import { resolveSessionUser } from "./_core/expressAuth";
import { receiveRedsysNotice } from "./paymentRecovery/inbox";
import { secureEqual } from "./_core/signedLinks";
import { checkAndConfirmInstallmentPlan } from "./routers/crm";
import { recordFiscalIncident, incidentErrorText } from "./fiscalIncidents";
import { syncLeadUrlsToGHL, createGHLContact, updateGHLContact, triggerGHLWorkflow } from "./ghl";
import { legacyDb, legacyPool } from "./_core/legacyDb";
import { integrationEnv } from "./_core/tenantConfig";
import { applyPaymentToInventoryHolds } from "./inventoryHoldsDb";
import { applyOnlineOrderStock } from "./inventoryDb";
import { applyOnlineOrderPoints } from "./loyaltyDb";
import { isMultiTenant } from "./_core/tenant";
import { consumeOrderDiscount, finalizePaidShopOrder, isGenericShopOrder, sendShopOrderConfirmation, sendShopOrderFailed } from "./shopOrdersDb";
import { issuerSnapshotForNewInvoice } from "./issuerSnapshot";
import { inventoryKindsOf, onlineReservationKind, onlineReservationTaxRate } from "./onlineReservationFiscal";
import { appendLog, flagSecondCharge, incidentNotice, INCIDENT_REASONS, PAYMENT_INCIDENT, recordPaymentIncident, reviveAbandonedOrder, type BankNotice } from "./paymentRevival";

// Pool de BD compartido para todo el módulo — evita crear/destruir conexiones por cada IPN
const _sharedPool = legacyPool();
const _db = legacyDb();

const redsysRouter = express.Router();

/**
 * POST /api/redsys/notification
 * Redsys envía: Ds_SignatureVersion, Ds_MerchantParameters, Ds_Signature
 */
/**
 * GET /api/redsys/health — Test de conectividad. Permite verificar desde Redsys AdminCanales
 * o cualquier herramienta que el endpoint de notificación es accesible.
 */
redsysRouter.get("/api/redsys/health", (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString(), service: "redsys-notification" });
});

/**
 * POST /api/redsys/echo — Echo sin validación de firma para test de conectividad.
 * Loguea el contenido completo del POST y responde "OK".
 * Útil para configurar temporalmente en AdminCanales y verificar que Redsys puede llegar.
 */
redsysRouter.post("/api/redsys/echo", express.urlencoded({ extended: true }), (req, res) => {
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ?? req.ip;
  console.log("[Redsys ECHO] POST recibido:", {
    ip,
    contentType: req.headers["content-type"],
    bodyKeys: Object.keys(req.body ?? {}),
    Ds_SignatureVersion: (req.body as any)?.Ds_SignatureVersion,
    Ds_MerchantParameters: ((req.body as any)?.Ds_MerchantParameters as string | undefined)?.slice(0, 80),
    Ds_Signature: ((req.body as any)?.Ds_Signature as string | undefined)?.slice(0, 20),
  });
  res.send("OK");
});

redsysRouter.post("/api/redsys/notification", express.urlencoded({ extended: true }), async (req, res) => {
  const ip = (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ?? req.ip;
  const { Ds_SignatureVersion, Ds_MerchantParameters, Ds_Signature } = req.body;

  console.log("[Redsys IPN] Notificación recibida:", {
    ip,
    contentType: req.headers["content-type"],
    bodyKeys: Object.keys(req.body ?? {}),
    Ds_SignatureVersion,
    Ds_MerchantParameters: Ds_MerchantParameters?.slice(0, 80) + "...",
    Ds_Signature: Ds_Signature?.slice(0, 20) + "...",
  });

  if (!Ds_SignatureVersion || !Ds_MerchantParameters || !Ds_Signature) {
    console.error("[Redsys IPN] Parámetros faltantes en la notificación — bodyKeys:", Object.keys(req.body ?? {}));
    return res.status(400).send("KO");
  }

  try {
    const result = validateRedsysNotification({
      Ds_SignatureVersion,
      Ds_MerchantParameters,
      Ds_Signature,
    });

    console.log("[Redsys IPN] Resultado de validación:", {
      isValid: result.isValid,
      isAuthorized: result.isAuthorized,
      merchantOrder: result.merchantOrder,
      responseCode: result.responseCode,
      amount: result.amount,
    });

    if (!result.isValid) {
      console.error("[Redsys IPN] Firma inválida — posible fraude o error de configuración");
      return res.status(400).send("KO");
    }

    // Recuperación de pagos (apagada por defecto: `passthrough`, sin consultas): el aviso se guarda ANTES del OK
    const notice = await receiveRedsysNotice({ Ds_SignatureVersion, Ds_MerchantParameters, Ds_Signature }, result);
    if (notice.action === "unavailable") return res.status(503).send("KO");

    // RESPONDER OK INMEDIATAMENTE tras validar la firma HMAC (sin esperar BD).
    // Redsys modo Síncrono: timeout ~10s. Si MySQL está bajo presión (OOM kills),
    // las queries pueden tardar y Redsys descartaría la notificación definitivamente.
    // La firma HMAC ya garantiza autenticidad del pago — el resto va en background.
    res.send("OK");

    // -- Procesamiento en background (res ya enviado) --------------------------

    // El tratamiento del resultado del pago (reservas, factura, stock, correos…) vive en applyPaymentResult, que comparte el
    // aviso de Stripe del pago directo en la tienda. Para Redsys se comporta exactamente igual que antes.
    if (notice.action === "skip") console.log(`[Redsys IPN] Aviso guardado sin procesar (${result.merchantOrder}): ${notice.reason}`);
    else if (notice.action === "process") await notice.process({ apply: applyPaymentResult, effectsPending: paymentEffectsPending });
    else await applyPaymentResult({ ...result, provider: "redsys" });
    // res.send("OK") ya fue enviado antes del downstream
  } catch (error) {
    console.error("[Redsys IPN] Error procesando notificación:", error);
    // Solo enviar KO si aún no se ha respondido (affectedRows === 0 ya retornó OK)
    if (!res.headersSent) return res.status(500).send("KO");
  }
});

/**
 * Resultado de un pago (Redsys o Stripe) ya VALIDADO: la autenticidad la comprueba quien llama (firma HMAC de Redsys o
 * evento firmado de Stripe). Aplica todos sus efectos sobre las reservas del pedido: estado, inventario, puntos, cliente
 * del CRM, factura, booking operativo y contabilidad, REAV, correos y avisos. La puerta de «una sola vez» es la
 * actualización condicional de la reserva de `pending_payment` a `paid` (`updateReservationPayment`): una repetición no
 * llega más allá. El cuerpo es el que tenía la ruta de Redsys; solo el método de cobro, el canal de origen y el actor
 * del registro de actividad dependen del proveedor.
 */
export interface PaymentResult {
  merchantOrder: string;
  isAuthorized: boolean;
  /** Céntimos cobrados. */
  amount: number;
  responseCode: string;
  rawData: unknown;
  provider?: "redsys" | "stripe";
  /**
   * Reintento controlado por quien llama (Stripe: un evento fallido se reabre y se aplica de uno en uno). Permite completar
   * un pedido pagado y sin cerrar sin esperar. Sin esto (avisos de Redsys), solo se completa pasado un margen
   * (PAYMENT_RECOVERY_MIN_AGE_MS, 60 s por defecto) para no pisar un aviso anterior que sigue en curso.
   */
  retry?: boolean;
}

export async function applyPaymentResult(result: PaymentResult): Promise<void> {
    const isStripe = result.provider === "stripe";
    const payMethod: "tarjeta_redsys" | "otro" = isStripe ? "otro" : "tarjeta_redsys";
    // Verificar que la reserva existe — fetch ALL para manejar carritos multi-artículo
    const allCartReservations = await getAllReservationsByMerchantOrder(result.merchantOrder);
    if (allCartReservations.length === 0) {
      console.error("[Redsys IPN] Reserva no encontrada para merchantOrder:", result.merchantOrder);
      return; // Firma válida pero sin reserva ? log y salir
    }
    const reservation = allCartReservations[0];

    const notice: BankNotice = { merchantOrder: result.merchantOrder, provider: isStripe ? "stripe" : "redsys", amount: result.amount, responseCode: result.responseCode, rawData: result.rawData };

    // Validar importe: el total Redsys no puede SUPERAR la suma de todas las reservas del carrito.
    // Permite que sea MENOR (descuentos con código promo). La firma HMAC ya garantiza autenticidad.
    // BUG FIX: antes se comparaba solo con la primera reserva ? KO en multi-artículo y descuentos.
    const totalExpectedCents = allCartReservations.reduce((sum, r) => sum + (r.amountTotal ?? 0), 0);
    if (result.isAuthorized && result.amount > totalExpectedCents) {
      console.error(`[Redsys IPN] Importe excede total de reservas — máx esperado: ${totalExpectedCents}, recibido: ${result.amount} — merchantOrder: ${result.merchantOrder}`);
      await recordPaymentIncident(notice, "importe_no_coincide");
      return; // Anomalía registrada — ya respondimos OK, firma era válida
    }
    console.log(`[Redsys IPN] Importe validado — redsys: ${result.amount}, total reservas: ${totalExpectedCents}, artículos: ${allCartReservations.length}`);

    // Actualización atómica: solo procede si la reserva sigue en pending_payment.
    // affectedRows === 0 puede significar IPN duplicada O race condition con el
    // abandoned-checkout job (que canceló la reserva mientras el cliente estaba en Redsys).
    const newStatus = result.isAuthorized ? "paid" : "failed";
    const redsysResponseJson = JSON.stringify(result.rawData);

    // Recuperación: el pago ya consta pero un aviso anterior se cortó antes de cerrar el pedido (ver paymentEffectsPending)
    let recovering = false;
    let { affectedRows } = await updateReservationPayment(
      result.merchantOrder,
      newStatus,
      redsysResponseJson,
      result.responseCode,
      result.isAuthorized ? result.amount : 0
    );

    if (affectedRows === 0) {
      if (!result.isAuthorized) {
        console.log(`[Redsys IPN] Pago fallido IPN duplicada para ${result.merchantOrder} — sin downstream`);
        return; // Ya respondimos OK
      }
      const current = await getAllReservationsByMerchantOrder(result.merchantOrder);
      const paid = current.find((r) => r.status === "paid");
      if (paid) {
        // Reenvío del mismo cobro o un SEGUNDO cargo (este último queda como incidencia)
        await flagSecondCharge(current, notice);
        if ((result.retry || paidLongEnough(paid.paidAt)) && (await paymentEffectsPending(current))) {
          // El pago ya estaba registrado, pero el pedido no llegó a cerrarse (fallo a medias): se completan los efectos
          // pendientes. Todos son idempotentes o llevan su guarda (factura, REAV, correo), así que lo ya aplicado no se repite.
          recovering = true;
          console.log(`[Redsys IPN] Reenvío sobre pedido pagado con efectos pendientes (${result.merchantOrder}): se completan sin repetir lo aplicado`);
        } else {
          console.log(`[Redsys IPN] IPN duplicada o ya procesada para ${result.merchantOrder} — sin downstream`);
          return; // Ya respondimos OK — nada más que hacer
        }
      } else if (current.some((r) => r.status === "cancelled")) {
        // Solo se reactiva lo anulado por abandono y si sigue siendo posible; si no, se mantiene anulado y queda incidencia
        const revival = await reviveAbandonedOrder(result.merchantOrder, notice);
        if (revival.status === "blocked") await recordPaymentIncident(notice, revival.reason);
        if (revival.status !== "revived") return;
        affectedRows = revival.lines;
        console.log(`[Redsys IPN] Pedido ${result.merchantOrder} anulado por abandono y cobrado: reactivado`);
      } else {
        await recordPaymentIncident(notice, current.some((r) => r.statusReservation === "ANULADA") ? "anulada_por_persona" : "reserva_no_pendiente");
        return;
      }
    } else if (result.isAuthorized) {
      // Carrito con alguna línea anulada antes del cobro: las demás se confirman y la anulada queda como incidencia
      if ((await getAllReservationsByMerchantOrder(result.merchantOrder)).some((r) => r.status !== "paid")) await recordPaymentIncident(notice, "linea_anulada");
    }

    console.log(`[Redsys IPN] Reserva ${result.merchantOrder} actualizada a: ${newStatus}`);

    // Plazas de spa/hotel: el pago confirma la retención y el fallo la libera (idempotente; si esto
    // fallara, la sincronización de la tarea de checkouts abandonados lo corrige)
    try {
      await applyPaymentToInventoryHolds(result.merchantOrder, result.isAuthorized);
    } catch (invErr: any) {
      console.error("[Redsys IPN] Error actualizando la retención de plazas:", invErr.message);
    }

    // Inventario (Business): el pedido pagado descuenta sus artículos inventariables (idempotente; sin inventario
    // contratado o sin artículos inventariables no hace nada)
    if (result.isAuthorized) {
      try {
        await applyOnlineOrderStock(result.merchantOrder);
      } catch (stockErr: any) {
        console.error("[Redsys IPN] Error descontando el inventario del pedido:", stockErr.message);
      }
    }

    // Código de descuento del pedido: el uso se consume AQUÍ, al confirmar el pago (no al crear el carrito). Idempotente por
    // pedido y sin superar el límite de usos; en una recuperación se rehace sin duplicar (ver consumeOrderDiscount).
    if (result.isAuthorized && (affectedRows > 0 || recovering)) {
      try {
        await consumeOrderDiscount(result.merchantOrder, result.amount);
      } catch (discErr: any) {
        console.error("[Redsys IPN] Error registrando el uso del código de descuento:", discErr.message);
      }
    }

    // Para carritos multi-artículo: distribuir amountPaid proporcionalmente por reserva.
    // updateReservationPayment graba el importe total en todas las reservas ? incorrecto.
    // (en una recuperación se rehace: los importes se fijan en absoluto, así que repetirlo no cambia lo ya bien repartido)
    if (result.isAuthorized && (affectedRows > 0 || recovering) && allCartReservations.length > 1) {
      const voided = new Set((await getAllReservationsByMerchantOrder(result.merchantOrder)).filter((r) => r.status === "cancelled").map((r) => r.id));
      for (const resv of allCartReservations.filter((r) => !voided.has(r.id))) {
        const proportionalPaid = totalExpectedCents > 0
          ? Math.round(result.amount * (resv.amountTotal ?? 0) / totalExpectedCents)
          : (resv.amountTotal ?? 0);
        await _db.update(reservations)
          .set({ amountPaid: proportionalPaid } as any)
          .where(eq(reservations.id, resv.id));
      }
      console.log(`[Redsys IPN] amountPaid distribuido proporcionalmente entre ${allCartReservations.length} reservas del carrito`);
    }

    // Procesar downstream en background (res ya enviado al inicio del handler)
    const afterPayment = await getAllReservationsByMerchantOrder(result.merchantOrder);
    const updatedReservation = (result.isAuthorized ? afterPayment.find((r) => r.status === "paid") : undefined) ?? afterPayment[0] ?? null;

    // -- Pago fallido ----------------------------------------------------------
    if (!result.isAuthorized) {
      try {
        const allFailed = await getAllReservationsByMerchantOrder(result.merchantOrder);

        // Caso A: checkout directo sin presupuesto ? Lead "Venta Perdida"
        const isDirectCheckout = allFailed.length > 0 &&
          allFailed.every(r => (r as any).channel === "ONLINE_DIRECTO" && !(r as any).quoteId);
        if (isDirectCheckout) {
          await createVentaPerdidaLead(allFailed as any);
        }

        // Caso B: reserva vinculada a un presupuesto ? marcar quote como pago_fallido
        const quoteReservation = allFailed.find(r => (r as any).quoteId);
        if (quoteReservation) {
          const quoteId = (quoteReservation as any).quoteId as number;
          const now = new Date();
          const [currentQuote] = await _db.select({ id: quotes.id, viewedAt: quotes.viewedAt })
            .from(quotes).where(eq(quotes.id, quoteId)).limit(1);
          if (currentQuote) {
            await _db.update(quotes).set({
              status: "pago_fallido",
              // Garantizar viewedAt: si el cliente llegó a Redsys, definitivamente vio el presupuesto
              viewedAt: currentQuote.viewedAt ?? now,
              updatedAt: now,
            }).where(eq(quotes.id, quoteId));
            await logActivity("quote", quoteId, "payment_failed_redsys", null, "Sistema (Redsys)", {
              merchantOrder: result.merchantOrder,
              responseCode: result.responseCode,
            });
            console.log(`[Redsys IPN] Presupuesto id=${quoteId} marcado como pago_fallido (order: ${result.merchantOrder})`);
          }
        }
      } catch (vpErr: any) {
        console.error("[Redsys IPN] Error procesando pago fallido:", vpErr.message);
      }
    }

    // -- Meta CAPI — Purchase server-side (deduplicado con el cliente por event_id) --
    if (result.isAuthorized && !recovering && updatedReservation?.id && hadAdConsent(updatedReservation as { fbp?: string | null; fbc?: string | null })) {
      try {
        const valueEur = (updatedReservation.amountTotal ?? 0) / 100;
        const resv = updatedReservation as any;
        // Separar nombre en firstName/lastName para mejor EMQ
        const nameParts = (updatedReservation.customerName ?? "").trim().split(/\s+/);
        const firstName = nameParts[0] ?? undefined;
        const lastName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : undefined;
        await sendCapiEvent({
          event_name: 'Purchase',
          event_id: `purchase_${result.merchantOrder}`,
          event_source_url: publicBaseUrl(),
          custom_data: {
            content_ids: [String(updatedReservation.productId ?? updatedReservation.id)],
            content_name: resv.productName ?? undefined,
            content_type: 'product',
            value: valueEur,
            currency: 'EUR',
            order_id: result.merchantOrder,
            num_items: resv.people ?? 1,
          },
          // IP y UA del usuario original (capturados al crear la reserva, no los de Redsys)
          client_ip: resv.clientIpAddress ?? undefined,
          client_user_agent: resv.clientUserAgent ?? undefined,
          user_data: {
            email: updatedReservation.customerEmail ?? undefined,
            phone: updatedReservation.customerPhone ?? undefined,
            firstName,
            lastName,
            country: 'ES',
            // fbp/fbc persistidos al crear la reserva (con consent del usuario)
            fbp: resv.fbp ?? undefined,
            fbc: resv.fbc ?? undefined,
            // external_id = merchantOrder hasheado ? permite matching y conversiones offline
            external_id: result.merchantOrder,
          },
        });
        console.log(`[Meta CAPI] Purchase enviado para ${result.merchantOrder} — fbp=${!!resv.fbp} fbc=${!!resv.fbc} ip=${!!resv.clientIpAddress}`);
      } catch (capiErr: any) {
        console.error('[Meta CAPI] Failed to send Purchase from IPN:', capiErr.message);
      }
    }

    // -- Crear/actualizar cliente en el CRM cuando el pago es exitoso ----------
    if (result.isAuthorized && updatedReservation?.customerName) {
      await upsertClientFromReservation({
        name: updatedReservation.customerName,
        email: updatedReservation.customerEmail ?? null,
        phone: updatedReservation.customerPhone ?? null,
        source: "redsys",
      });
    }

    // Tokens internos (Social Token Net): el pedido pagado da puntos a su cliente del CRM (idempotente; sin programa
    // activo o sin la extensión, no hace nada). Nunca rompe la confirmación del pago.
    if (result.isAuthorized) {
      try {
        await applyOnlineOrderPoints(result.merchantOrder);
      } catch (pointsErr: any) {
        console.error("[Redsys IPN] Error emitiendo los puntos del pedido:", pointsErr.message);
      }
    }

    // -- Detectar si la reserva corresponde a una cuota de plan de pagos ----------
    let linkedInstallmentId: number | null = null;
    let linkedInstallmentQuoteId: number | null = null;
    let allRequiredInstallmentsPaid = false;

    if (result.isAuthorized && !recovering && updatedReservation?.id) {
      try {
        const [linkedInst] = await _db
          .select({ id: paymentInstallments.id, quoteId: paymentInstallments.quoteId, isRequiredForConfirmation: paymentInstallments.isRequiredForConfirmation })
          .from(paymentInstallments)
          .where(eq(paymentInstallments.reservationId, updatedReservation.id))
          .limit(1);

        if (linkedInst) {
          linkedInstallmentId = linkedInst.id;
          linkedInstallmentQuoteId = linkedInst.quoteId;

          // Marcar cuota como pagada
          await _db.update(paymentInstallments).set({
            status: "paid",
            paidAt: new Date(),
            paidBy: "redsys",
            updatedAt: new Date(),
          }).where(eq(paymentInstallments.id, linkedInst.id));

          // Verificar si todas las cuotas requeridas están pagadas
          const allInstallments = await _db.select({
            id: paymentInstallments.id,
            status: paymentInstallments.status,
            isRequiredForConfirmation: paymentInstallments.isRequiredForConfirmation,
          }).from(paymentInstallments).where(eq(paymentInstallments.quoteId, linkedInst.quoteId));

          const required = allInstallments.filter(i => i.isRequiredForConfirmation);
          allRequiredInstallmentsPaid = required.length > 0 && required.every(
            i => i.status === "paid" || i.id === linkedInst.id
          );

          console.log(`[Redsys IPN] Cuota id=${linkedInst.id} marcada como pagada (quoteId=${linkedInst.quoteId}). Todas requeridas pagadas: ${allRequiredInstallmentsPaid}`);
        }
      } catch (instErr: any) {
        console.error("[Redsys IPN] Error procesando cuota de plan de pagos:", instErr.message);
      }
    }

    // -- Si la reserva viene de un presupuesto, confirmar según el tipo de pago --
    const isInstallmentPayment = linkedInstallmentId !== null;

    if (result.isAuthorized && updatedReservation?.quoteSource === "presupuesto" && updatedReservation?.quoteId) {
      if (isInstallmentPayment) {
        // Plan de pagos: delegar en checkAndConfirmInstallmentPlan (gestiona fases, factura y emails)
        try {
          await checkAndConfirmInstallmentPlan(linkedInstallmentQuoteId!, 0, "Sistema (Redsys)");
          console.log(`[Redsys IPN] checkAndConfirmInstallmentPlan ejecutado para quoteId=${linkedInstallmentQuoteId}`);
        } catch (e) {
          console.error("[Redsys IPN] Error en checkAndConfirmInstallmentPlan:", e);
          // Incidencia persistente (visible en la ficha del presupuesto y reconciliable): el cobro de la cuota ya es firme
          await recordFiscalIncident(_db, "quote", linkedInstallmentQuoteId!, "installment_plan_failed", { id: null, name: "Sistema (Redsys)" }, { installmentId: linkedInstallmentId, source: "redsys_ipn", error: incidentErrorText(e) });
        }
      } else {
        // Pago único (sin plan fraccionado): flujo clásico — generar factura completa ahora
        try {
          const [quote] = await _db.select().from(quotes).where(eq(quotes.id, updatedReservation.quoteId));
          if (quote && !quote.paidAt) {
            const [lead] = await _db.select().from(leads).where(eq(leads.id, quote.leadId)).limit(1);
            const now = new Date();
            const items = (quote.items as { description: string; quantity: number; unitPrice: number; total: number; fiscalRegime?: string; taxRate?: number }[]) ?? [];
            // La factura es lo cobrado: el descuento del presupuesto reduce base e IVA de cada tipo
            const chargedRedsys = (updatedReservation.amountPaid ?? 0) > 0 ? Number(updatedReservation.amountPaid) / 100 : Number(quote.total);
            const amountsRedsys = chargedInvoiceAmounts(items, chargedRedsys);
            const { total, subtotal, taxAmount } = amountsRedsys;
            const bdRedsys = amountsRedsys.taxBreakdown;
            const taxRateRedsys = amountsRedsys.taxRate;

            // Producto principal + actividades extra del presupuesto. Garantiza
            // que una reserva multi-línea conserve TODAS sus actividades en
            // Operaciones (calendario y actividades del día).
            const resProdRedsys = reservationProductFromQuoteItems(
              items, (items as { productId?: number }[]).find(i => i.productId)?.productId ?? updatedReservation.productId ?? 0);

            // Datos fiscales del cliente vinculado al presupuesto (NIF, nombre fiscal y dirección)
            const billToRedsys = await invoiceClientForQuote(_db, quote, { name: lead?.name ?? updatedReservation.customerName, email: lead?.email ?? updatedReservation.customerEmail, phone: lead?.phone ?? updatedReservation.customerPhone });
            // Número, factura, vínculo con la reserva y estado del presupuesto en UNA transacción con el presupuesto bloqueado:
            // si otro camino (cobro manual, Stripe, recuperación) ya lo cobró o lo facturó, aquí NO se emite una segunda factura.
            const issuerSnapRedsys = await issuerSnapshotForNewInvoice();
            await ensureDocumentCounter("factura");
            const issuedRedsys = await _db.transaction(async (tx) => {
              const [lockedQ] = await tx.select().from(quotes).where(eq(quotes.id, quote.id)).for("update");
              if (!lockedQ || lockedQ.paidAt) return null;
              const [already] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.quoteId, quote.id)).limit(1);
              if (already) return null;
              const invoiceNumber = await generateDocumentNumberInTx(tx, "factura", "redsys:ipn", "system", async (candidate) => {
                const [hit] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, candidate)).limit(1);
                return !!hit;
              });
              const [invResRedsys] = await tx.insert(invoices).values({
                issuerSnapshot: issuerSnapRedsys,
                invoiceNumber,
                quoteId: quote.id,
                reservationId: updatedReservation.id,
                ...billToRedsys,
                itemsJson: items as any,
                subtotal: String(subtotal),
                discount: String(amountsRedsys.discount),
                discountReason: amountsRedsys.discount > 0 ? QUOTE_DISCOUNT_REASON : null,
                taxRate: String(taxRateRedsys),
                taxAmount: String(taxAmount),
                taxBreakdown: bdRedsys.length > 0 ? bdRedsys : undefined,
                total: String(total),
                status: "cobrada",
                paymentMethod: payMethod,
                issuedAt: now,
                createdAt: now,
                updatedAt: now,
              });
              const invoiceIdRedsys = (invResRedsys as { insertId: number }).insertId;
              await tx.update(reservations).set({
                productId: resProdRedsys.productId,
                extrasJson: resProdRedsys.extrasJson,
                invoiceId: invoiceIdRedsys,
                invoiceNumber,
                updatedAt: Date.now(),
              } as any).where(eq(reservations.id, updatedReservation.id));
              await tx.update(quotes).set({
                status: "aceptado",
                paidAt: now,
                redsysOrderId: result.merchantOrder,
                invoiceNumber,
                // El enlace se conserva: al volver a abrirlo se ve «pagado» (paidAt impide cobrarlo dos veces)
                updatedAt: now,
              }).where(eq(quotes.id, quote.id));
              if (lead) {
                await tx.update(leads).set({ opportunityStatus: "ganada", status: "convertido", updatedAt: now }).where(eq(leads.id, lead.id));
              }
              return { invoiceNumber, invoiceIdRedsys };
            });
            if (!issuedRedsys) throw new QuoteAlreadyInvoiced();
            const { invoiceNumber } = issuedRedsys;

            console.log(`[Redsys IPN] Presupuesto ${quote.quoteNumber} marcado como PAGADO. Factura: ${invoiceNumber}`);

            const clientEmail = lead?.email ?? updatedReservation.customerEmail;
            const clientName  = lead?.name  ?? updatedReservation.customerName;
            const COPY_EMAIL  = await getBusinessEmail('reservations');
            if (clientEmail) {
              try {
                const base = publicBaseUrl();
                // Preferir el token de la reserva (todos los canales), fallback al token del presupuesto.
                const tokenForUrl = (updatedReservation as any).publicToken ?? quote.paymentLinkToken;
                const reservationUrl = tokenForUrl ? `${base}/presupuesto/${tokenForUrl}` : undefined;
                const html = buildConfirmationHtml({
                  clientName,
                  reservationRef: invoiceNumber,
                  quoteNumber: quote.quoteNumber,
                  quoteTitle: quote.title ?? `Presupuesto ${quote.quoteNumber}`,
                  items,
                  subtotal: String(subtotal),
                  taxAmount: String(taxAmount),
                  total: String(total),
                  bookingDate: updatedReservation.bookingDate ?? undefined,
                  selectedTime: (updatedReservation as any).selectedTime ?? undefined,
                  contactEmail: COPY_EMAIL,
                  contactPhone: brandSetting("brand_support_phone", ""),
                  reservationUrl,
                });
                await sendManagedEmail({
                  templateKey: "confirmation",
                  triggerEvent: "redsys_payment_confirmed",
                  recipientEmail: clientEmail,
                  subject: `? Reserva confirmada — ${quote.quoteNumber} — ${brandName()}`,
                  html,
                  relatedEntityType: "quote",
                  relatedEntityId: quote.id,
                  quoteId: quote.id,
                  extraCc: COPY_EMAIL,
                });
                const copySubject = `[COPIA] Reserva confirmada — ${quote.quoteNumber} — ${clientName}`;
                await sendEmail({ to: COPY_EMAIL, subject: copySubject, html, category: "operational" });
                logDirectEmail({ templateKey: "confirmation", triggerEvent: "redsys_payment_confirmed_admin_copy", recipientEmail: COPY_EMAIL, subject: copySubject, sent: true, isAutomatic: true }).catch(() => {});
                console.log(`[Redsys IPN] Email de confirmación enviado a ${clientEmail}`);
              } catch (emailErr) {
                console.error("[Redsys IPN] Error al enviar email de confirmación:", emailErr);
              }
            }

            // Sync URL del presupuesto + factura al contacto GHL (fire-and-forget)
            getGHLCredentials().then(ghlCreds => {
              syncLeadUrlsToGHL({
                ghlContactId: (lead as any)?.ghlContactId,
                quoteUrl: quote.paymentLinkToken
                  ? `${publicBaseUrl()}/presupuesto/${quote.paymentLinkToken}`
                  : undefined,
                invoiceNumber,
                quoteNumber: quote.quoteNumber,
                credentials: ghlCreds ?? undefined,
              });
            });
          }
        } catch (e) {
          if (e instanceof QuoteAlreadyInvoiced) console.warn("[Redsys IPN] El presupuesto ya estaba cobrado o facturado por otro camino: no se emite una segunda factura (revisar si hay cobro duplicado).");
          else console.error("[Redsys IPN] Error al procesar pago de presupuesto:", e);
        }
      }
    }
    // -- Booking operativo + transacción contable + REAV para CADA artículo del carrito --
    // Usamos getAllReservationsByMerchantOrder para procesar carritos con múltiples artículos.
    // postConfirmOperation es idempotente: no duplica si ya existe booking/transacción.
    // Pedido de la tienda de una pyme: una sola factura para todo el pedido y correos genéricos (shopOrdersDb.ts)
    const shopOrder = await isGenericShopOrder(allCartReservations).catch(() => false);
    if (result.isAuthorized) {
      // Las líneas anuladas no generan operativa, contabilidad ni factura
      const allReservations = (await getAllReservationsByMerchantOrder(result.merchantOrder)).filter((r) => r.status === "paid");
      const { getExperienceById: getExpById } = await import("./db");
      // Hotel y SPA guardan en productId la habitación o el tratamiento: no se buscan en el catálogo de experiencias
      const inventoryKinds = await inventoryKindsOf(allReservations.map((r) => r.id)).catch(() => new Map<number, string | null>());

      for (const resv of allReservations) {
        const ownKind = onlineReservationKind({ inventoryKind: inventoryKinds.get(resv.id), extrasJson: resv.extrasJson });
        // Booking operativo + transacción contable
        try {
          const amountEuros = (resv.amountPaid ?? resv.amountTotal) / 100;
          await postConfirmOperation({
            reservationId: resv.id,
            productId: resv.productId,
            productName: resv.productName,
            serviceDate: (/^\d{4}-\d{2}-\d{2}$/.test(resv.bookingDate ?? "") ? resv.bookingDate : new Date().toISOString().split("T")[0]),
            people: resv.people,
            amountCents: resv.amountPaid ?? resv.amountTotal,
            customerName: resv.customerName,
            customerEmail: resv.customerEmail ?? "",
            customerPhone: resv.customerPhone,
            totalAmount: amountEuros,
            paymentMethod: payMethod,
            saleChannel: "online",
            reservationRef: resv.merchantOrder,
            description: `Pago con tarjeta — ${resv.merchantOrder} — ${resv.productName}`,
            quoteId: resv.quoteId ?? null,
            sourceChannel: isStripe ? "otro" : "redsys",
          });
          console.log(`[Redsys IPN] Booking operativo + transacción creados para reserva ${resv.id} (${resv.productName})`);
        } catch (bookingErr) {
          console.error(`[Redsys IPN] Error en postConfirmOperation para reserva ${resv.id}:`, bookingErr);
        }

        // REAV — solo para reservas directas (no de presupuesto) con régimen REAV
        if (!resv.quoteId && !ownKind && !resv.reavExpedientId) {
          try {
            // Un expediente ya creado y sin enlazar (aviso cortado a medias) se reutiliza
            const [orphanReav] = await _db.select({ id: reavExpedients.id }).from(reavExpedients).where(eq(reavExpedients.reservationId, resv.id)).limit(1);
            if (orphanReav) await _db.update(reservations).set({ reavExpedientId: orphanReav.id } as any).where(eq(reservations.id, resv.id));
            const product = orphanReav ? null : await getExpById(resv.productId);
            if (product && (product as any).fiscalRegime === "reav") {
              const amountEuros = (resv.amountPaid ?? resv.amountTotal) / 100;

              // P3+P4: validar config antes de crear expediente — nunca usar 60/40 silencioso
              const configErrors = validarConfiguracionREAV(product as any);
              if (configErrors.length > 0) {
                console.error(`[Redsys IPN] Producto ${resv.productId} (${resv.productName}) tiene config REAV inválida — expediente NO creado: ${configErrors.join("; ")}`);
              } else {
                const reavProviderPct = parseFloat(String((product as any).providerPercent));
                const reavMargenPct = parseFloat(String((product as any).agencyMarginPercent));
                const reavCalcOnline = calcularREAVSimple(amountEuros, reavProviderPct, reavMargenPct);
                const reavResult = await createReavExpedient({
                  reservationId: resv.id,
                  serviceDescription: resv.productName,
                  serviceDate: (/^\d{4}-\d{2}-\d{2}$/.test(resv.bookingDate ?? "") ? resv.bookingDate : new Date().toISOString().split("T")[0]),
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
                await attachReavDocument({
                  expedientId: reavResult.id,
                  side: "client",
                  docType: "otro",
                  title: `Confirmación de reserva ${resv.merchantOrder}`,
                  fileUrl: `/reserva/ok?order=${resv.merchantOrder}`,
                  mimeType: "text/html",
                  notes: `Confirmación de pago online generada automáticamente. Producto: ${resv.productName}.`,
                });
                console.log(`[Redsys IPN] Expediente REAV ${reavResult.expedientNumber} creado para reserva ${resv.id} (${resv.productName})`);
              } // end else (config válida)
            }
          } catch (reavErr) {
            console.error(`[Redsys IPN] Error al crear expediente REAV para reserva ${resv.id}:`, reavErr);
          }
        }

        // -- Factura automática para compras directas web (ONLINE_DIRECTO, sin quoteId) --
        // (en la tienda de una pyme, la factura es del pedido entero: se emite abajo)
        if (!resv.quoteId && !shopOrder && !resv.invoiceId) {
          try {
            const productForInv = ownKind ? null : await getExpById(resv.productId);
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
            const invoiceNumber = await _db.transaction(async (tx) => {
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

            if (invoiceNumber) console.log(`[Redsys IPN] Factura ${invoiceNumber} creada para reserva directa ${resv.id} (${resv.productName})`);
          } catch (invoiceErr) {
            console.error(`[Redsys IPN] Error al crear factura para reserva directa ${resv.id}:`, invoiceErr);
          }
        }
      }
      if (shopOrder) {
        try {
          const fin = await finalizePaidShopOrder(result.merchantOrder, payMethod);
          console.log(`[Redsys IPN] Pedido ${result.merchantOrder}: cliente ${fin.clientId ?? "-"}, factura ${fin.invoiceNumber ?? "-"}${fin.created ? " (nueva)" : ""}`);
        } catch (shopErr) {
          console.error(`[Redsys IPN] Error al cerrar el pedido ${result.merchantOrder}:`, shopErr);
        }
      }
    }

    // -- GHL: crear/actualizar contacto para compras online directas ----------
    // Para reservas ONLINE_DIRECTO sin quoteId, el cliente puede no tener GHL todavía.
    // Creamos/actualizamos el contacto y disparamos el workflow configurado en GHL_RESERVATION_WEBHOOK_URL.
    if (result.isAuthorized && !recovering) {
      try {
        const ghlCreds = await getGHLCredentials();
        if (ghlCreds) {
          const allOnlineReservations = await getAllReservationsByMerchantOrder(result.merchantOrder);
          for (const resv of allOnlineReservations) {
            if ((resv as any).channel !== "ONLINE_DIRECTO" || resv.quoteId) continue;
            const ghlContactId = await createGHLContact({
              name: resv.customerName ?? "Cliente",
              email: resv.customerEmail ?? undefined,
              phone: resv.customerPhone ?? undefined,
              tags: ["reserva_confirmada", "compra_online"],
            }, ghlCreds);
            if (ghlContactId) {
              console.log(`[Redsys IPN] GHL contacto upserted para ${resv.customerEmail}: ${ghlContactId}`);
              // Sincronizar presupuesto_url (público) en el contacto para que el
              // workflow WhatsApp pueda usar {{contact.presupuesto_url}}.
              const publicToken = (resv as any).publicToken;
              if (publicToken) {
                const base = publicBaseUrl();
                syncLeadUrlsToGHL({
                  ghlContactId,
                  quoteUrl: `${base}/presupuesto/${publicToken}`,
                  email: resv.customerEmail ?? undefined,
                  phone: resv.customerPhone ?? undefined,
                  credentials: ghlCreds,
                });
              }
              const webhookUrl = integrationEnv("GHL_RESERVATION_WEBHOOK_URL");
              if (webhookUrl) {
                await triggerGHLWorkflow(webhookUrl, {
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
                console.log(`[Redsys IPN] GHL workflow disparado para ${resv.merchantOrder}`);
              }
            }
          }
        } else {
          console.log("[Redsys IPN] GHL no configurado — saltando integración GHL para compra online");
        }
      } catch (ghlErr: any) {
        console.error("[Redsys IPN] Error en integración GHL online:", ghlErr.message);
      }
    }

    // Solo enviar el email estándar de reserva para reservas directas.
    // Las reservas de presupuesto ya reciben el email de confirmación de presupuesto arriba.
    const isQuoteReservation = updatedReservation?.quoteSource === "presupuesto" && !!updatedReservation?.quoteId;
    if (updatedReservation) {
      if (result.isAuthorized) {
        // Pago AUTORIZADO: enviar el email de "reserva pagada" SOLO para reservas
        // directas. Las de presupuesto ya recibieron su email de confirmación
        // más arriba. Clave: con un pago autorizado NUNCA se entra en el bloque
        // `else` de fallo — antes una reserva de presupuesto pagada caía ahí y
        // recibía por error el email de "Pago no completado".
        if (shopOrder) sendShopOrderConfirmation(result.merchantOrder).catch(err => console.error("[Redsys IPN] Error en el correo del pedido:", err));
        else if (!isQuoteReservation && !(recovering && updatedReservation.confirmationEmailSentAt)) sendReservationPaidNotifications({
          id: updatedReservation.id,
          merchantOrder: updatedReservation.merchantOrder,
          productName: updatedReservation.productName,
          bookingDate: updatedReservation.bookingDate,
          people: updatedReservation.people,
          amountTotal: updatedReservation.amountTotal,
          amountPaid: updatedReservation.amountPaid ?? 0,
          customerName: updatedReservation.customerName,
          customerEmail: updatedReservation.customerEmail ?? "",
          customerPhone: updatedReservation.customerPhone,
          extrasJson: updatedReservation.extrasJson,
          status: newStatus,
          publicToken: (updatedReservation as any).publicToken ?? null,
        })
          // Trazabilidad: marca confirmationEmailSentAt para que sea una señal
          // fiable en todos los canales, sin cambiar el envío ya existente.
          .then(() => _db.update(reservations)
            .set({ confirmationEmailSentAt: new Date() } as any)
            .where(eq(reservations.id, updatedReservation.id)))
          .catch(err => console.error("[Redsys IPN] Error en notificaciones:", err));
      } else {
        // Pago NO autorizado (result.isAuthorized === false): email de pago
        // fallido. Aplica tanto a reservas directas como de presupuesto.
        if (shopOrder) sendShopOrderFailed(result.merchantOrder).catch(err => console.error("[Redsys IPN] Error en el correo de pago fallido:", err));
        else sendReservationFailedNotifications({
          id: updatedReservation.id,
          merchantOrder: updatedReservation.merchantOrder,
          productName: updatedReservation.productName,
          bookingDate: updatedReservation.bookingDate,
          people: updatedReservation.people,
          amountTotal: updatedReservation.amountTotal,
          amountPaid: 0,
          customerName: updatedReservation.customerName,
          customerEmail: updatedReservation.customerEmail ?? "",
          customerPhone: updatedReservation.customerPhone,
          extrasJson: updatedReservation.extrasJson,
          status: newStatus,
        }, result.responseCode).catch(err => console.error("[Redsys IPN] Error en notificaciones de fallo:", err));
      }
    }

    // Registrar en el log de actividad del dashboard
    if (updatedReservation && !recovering) {
      await logActivity(
        "reservation",
        updatedReservation.id,
        result.isAuthorized ? (isStripe ? "stripe_payment_confirmed" : "redsys_payment_confirmed") : (isStripe ? "stripe_payment_failed" : "redsys_payment_failed"),
        null,
        isStripe ? "Sistema (Stripe)" : "Sistema (Redsys)",
        {
          merchantOrder: result.merchantOrder,
          amount: (updatedReservation.amountPaid ?? updatedReservation.amountTotal) / 100,
          productName: updatedReservation.productName,
          customerName: updatedReservation.customerName,
          responseCode: result.responseCode,
        }
      ).catch(() => {});
    }
}

/**
 * POST /api/redsys/restaurant-notification
 * IPN de Redsys para reservas de restaurante (depósito de 5€/comensal)
 */
redsysRouter.post("/api/redsys/restaurant-notification", express.urlencoded({ extended: true }), async (req, res) => {
  const { Ds_SignatureVersion, Ds_MerchantParameters, Ds_Signature } = req.body;

  console.log("[Redsys Restaurant IPN] Notificación recibida:", {
    Ds_SignatureVersion,
    Ds_MerchantParameters: Ds_MerchantParameters?.slice(0, 50) + "...",
    Ds_Signature: Ds_Signature?.slice(0, 20) + "...",
  });

  if (!Ds_SignatureVersion || !Ds_MerchantParameters || !Ds_Signature) {
    console.error("[Redsys Restaurant IPN] Parámetros faltantes");
    return res.status(400).send("KO");
  }

  try {
    const result = validateRedsysNotification({
      Ds_SignatureVersion,
      Ds_MerchantParameters,
      Ds_Signature,
    });

    console.log("[Redsys Restaurant IPN] Validación:", {
      isValid: result.isValid,
      isAuthorized: result.isAuthorized,
      merchantOrder: result.merchantOrder,
      responseCode: result.responseCode,
    });

    if (!result.isValid) {
      console.error("[Redsys Restaurant IPN] Firma inválida");
      return res.status(400).send("KO");
    }

    const booking = await getBookingByMerchantOrder(result.merchantOrder);
    if (!booking) {
      console.error("[Redsys Restaurant IPN] Reserva no encontrada:", result.merchantOrder);
      return res.status(404).send("KO");
    }

    if (booking.status === "cancelled") {
      // La anuló una persona: ni un cobro ni una denegación la cambian. El cobro queda anotado como incidencia.
      if (result.isAuthorized) await recordRestaurantCancelledCharge(booking, result.amount);
      return res.send("OK");
    }

    if (result.isAuthorized) {
      // Actualización atómica: solo procede si paymentStatus sigue en "pending".
      // affectedRows === 0 ? IPN duplicada o ya procesada.
      const { affectedRows } = await updateBookingPaymentAtomic(booking.id, {
        paymentStatus: "paid",
        status: "confirmed",
        paymentTransactionId: result.merchantOrder,
        paidAt: new Date(),
      });
      if (affectedRows === 0) {
        console.log(`[Redsys Restaurant IPN] IPN duplicada o ya procesada para ${result.merchantOrder} — respondiendo OK sin downstream`);
        return res.send("OK");
      }
      await addBookingLog(
        booking.id,
        "payment_confirmed",
        `Pago Redsys confirmado. Código: ${result.responseCode}. Importe: ${result.amount / 100}€`,
      );
      await notifyOwner({
        title: `Pago confirmado: Reserva ${booking.locator}`,
        content: `${booking.guestName} — ${booking.guests} pax — ${booking.date} ${booking.time} — ${booking.depositAmount}€ pagado`,
      }).catch(() => {});

      // Crear transacción contable para el depósito del restaurante (idempotente por reservationRef)
      try {
        const existingTx = await _db.select({ id: transactions.id })
          .from(transactions)
          .where(eq(transactions.reservationRef, result.merchantOrder))
          .limit(1);
        if (existingTx.length === 0) {
          const txNumber = `TX-${Date.now()}-${result.merchantOrder.slice(-4)}`;
          const depositEuros = result.amount / 100;
          await _db.insert(transactions).values({
            transactionNumber: txNumber,
            type: "ingreso",
            amount: String(depositEuros.toFixed(2)),
            currency: "EUR",
            paymentMethod: "tarjeta_redsys",
            status: "completado",
            description: `Depósito reserva restaurante ${booking.locator} — ${booking.guests} pax — ${booking.date} ${booking.time}`,
            processedAt: new Date(),
            clientName: booking.guestName,
            clientEmail: booking.guestEmail,
            clientPhone: booking.guestPhone ?? null,
            productName: `Depósito restaurante — ${booking.guests} pax`,
            saleChannel: "online",
            fiscalRegime: "general",
            operationStatus: "confirmada",
            reservationRef: result.merchantOrder,
          } as any);
        }
      } catch (txErr) {
        console.error("[Redsys Restaurant IPN] Error creando transacción contable:", txErr);
      }

      await logActivity(
        "reservation",
        booking.id,
        "redsys_restaurant_payment_confirmed",
        null,
        "Sistema (Redsys)",
        { merchantOrder: result.merchantOrder, amount: result.amount / 100, responseCode: result.responseCode, locator: booking.locator }
      ).catch(() => {});
      console.log(`[Redsys Restaurant IPN] Reserva ${booking.locator} marcada como pagada`);
    } else if (booking.paymentStatus !== "paid") {
      await updateBooking(booking.id, {
        paymentStatus: "failed",
        status: "payment_failed",
      });
      await addBookingLog(
        booking.id,
        "payment_failed",
        `Pago Redsys fallido. Código: ${result.responseCode}`,
      );
      await logActivity(
        "reservation",
        booking.id,
        "redsys_restaurant_payment_failed",
        null,
        "Sistema (Redsys)",
        { merchantOrder: result.merchantOrder, responseCode: result.responseCode, locator: booking.locator }
      ).catch(() => {});
      console.log(`[Redsys Restaurant IPN] Reserva ${booking.locator} marcada como pago fallido`);
    }

    return res.send("OK");
  } catch (error) {
    console.error("[Redsys Restaurant IPN] Error:", error);
    return res.status(500).send("KO");
  }
});

/** Cobro de un depósito sobre una reserva de restaurante anulada: se conserva la anulación, consta el cobro y se avisa. */
async function recordRestaurantCancelledCharge(booking: { id: number; locator: string; paymentStatus: string | null }, amountCents: number): Promise<void> {
  // Actualización atómica: un reenvío ya no encuentra el pago pendiente
  const { affectedRows } = await updateBookingPaymentAtomic(booking.id, { paymentStatus: "paid", paidAt: new Date() });
  if (affectedRows === 0) return;
  await addBookingLog(booking.id, PAYMENT_INCIDENT, `${INCIDENT_REASONS.anulada_por_persona}. Importe: ${amountCents / 100}€. Sin devolución automática.`);
  await notifyOwner(incidentNotice(booking.locator, "anulada_por_persona", amountCents, "redsys")).catch(() => {});
}

// --- DIAGNÓSTICO Y RECUPERACIÓN ADMINISTRATIVA --------------------------------

/**
 * Acceso a las rutas administrativas: sesión de administrador, o el token de recuperación
 * enviado en la cabecera `x-recovery-token` (nunca en la URL: acaba en logs y en el historial).
 */
async function requireRecoveryAccess(req: express.Request, res: express.Response): Promise<boolean> {
  // Token global de entorno: en multiempresa daría acceso a todas las empresas. Solo en instalación única.
  const expected = isMultiTenant() ? undefined : process.env.RECOVERY_TOKEN;
  if (expected && secureEqual(req.headers["x-recovery-token"], expected)) return true;
  const user = await resolveSessionUser(req);
  if (user && user.isActive !== false && String(user.role) === "admin") return true;
  res.status(401).json({ error: "No autorizado" });
  return false;
}

/**
 * GET /api/admin/diagnose-order/:merchantOrder (sesión admin o cabecera x-recovery-token)
 * Devuelve el estado completo de una orden: reserva, booking, transacción, factura, cliente.
 */
redsysRouter.get("/api/admin/diagnose-order/:merchantOrder", async (req, res) => {
  if (!(await requireRecoveryAccess(req, res))) return;
  const { merchantOrder } = req.params;

  try {
    const allReservations = await _db.select().from(reservations)
      .where(eq(reservations.merchantOrder, merchantOrder));

    const reservationDetails = await Promise.all(allReservations.map(async (resv) => {
      const [booking] = await _db
        .select({ id: bookings.id, status: bookings.status, bookingNumber: bookings.bookingNumber, createdAt: bookings.createdAt })
        .from(bookings)
        .where(eq(bookings.reservationId, resv.id))
        .limit(1);

      const [transaction] = await _db
        .select({ id: transactions.id, transactionNumber: transactions.transactionNumber, amount: transactions.amount })
        .from(transactions)
        .where(eq((transactions as any).reservationId, resv.id))
        .limit(1);

      const [invoice] = await _db
        .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, status: invoices.status })
        .from(invoices)
        .where(eq(invoices.reservationId, resv.id))
        .limit(1);

      let client = null;
      if (resv.customerEmail) {
        const [c] = await _db
          .select({ id: clients.id, name: clients.name, email: clients.email })
          .from(clients)
          .where(eq(clients.email, resv.customerEmail))
          .limit(1);
        client = c ?? null;
      }

      return {
        reservation: {
          id: resv.id,
          merchantOrder: resv.merchantOrder,
          status: resv.status,
          statusReservation: resv.statusReservation,
          statusPayment: resv.statusPayment,
          productName: resv.productName,
          productId: resv.productId,
          customerName: resv.customerName,
          customerEmail: resv.customerEmail,
          amountTotal: resv.amountTotal,
          amountPaid: resv.amountPaid,
          paidAt: resv.paidAt,
          quoteId: resv.quoteId,
          quoteSource: resv.quoteSource,
          invoiceId: resv.invoiceId,
          invoiceNumber: resv.invoiceNumber,
          bookingDate: resv.bookingDate,
          people: resv.people,
          channel: resv.channel,
        },
        booking: booking ?? null,
        transaction: transaction ?? null,
        invoice: invoice ?? null,
        client,
        missing: {
          booking: !booking,
          transaction: !transaction,
          invoice: !invoice,
          client: !client,
        },
      };
    }));

    const restaurantBooking = await getBookingByMerchantOrder(merchantOrder);

    return res.json({
      merchantOrder,
      reservations: reservationDetails,
      restaurantBooking: restaurantBooking ? {
        id: (restaurantBooking as any).id,
        locator: (restaurantBooking as any).locator,
        paymentStatus: (restaurantBooking as any).paymentStatus,
        status: (restaurantBooking as any).status,
        guestName: (restaurantBooking as any).guestName,
        guestEmail: (restaurantBooking as any).guestEmail,
        depositAmount: (restaurantBooking as any).depositAmount,
      } : null,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/admin/diagnose-reservation/:reservationNumber (sesión admin o cabecera x-recovery-token)
 * Busca una reserva por su reservationNumber (ej: RES-2026-0121) e incluye ghlContactId del cliente.
 */
redsysRouter.get("/api/admin/diagnose-reservation/:reservationNumber", async (req, res) => {
  if (!(await requireRecoveryAccess(req, res))) return;
  const { reservationNumber } = req.params;
  try {
    const [resv] = await _db.select().from(reservations)
      .where(eq((reservations as any).reservationNumber, reservationNumber))
      .limit(1);
    if (!resv) return res.status(404).json({ error: "Reserva no encontrada", reservationNumber });

    const [booking] = await _db.select({ id: bookings.id, status: bookings.status, bookingNumber: bookings.bookingNumber })
      .from(bookings).where(eq(bookings.reservationId, resv.id)).limit(1);
    const [transaction] = await _db.select({ id: transactions.id, transactionNumber: transactions.transactionNumber })
      .from(transactions).where(eq((transactions as any).reservationId, resv.id)).limit(1);
    const [invoice] = await _db.select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, status: invoices.status })
      .from(invoices).where(eq(invoices.reservationId, resv.id)).limit(1);

    let client: { id: number; name: string; email: string; leadId: number | null } | null = null;
    let ghlContactId: string | null = null;
    if (resv.customerEmail) {
      const [c] = await _db
        .select({ id: clients.id, name: clients.name, email: clients.email, leadId: clients.leadId })
        .from(clients).where(eq(clients.email, resv.customerEmail)).limit(1);
      client = c ?? null;
      // ghlContactId vive en leads, no en clients
      if (c?.leadId) {
        const [lead] = await _db
          .select({ ghlContactId: leads.ghlContactId })
          .from(leads).where(eq(leads.id, c.leadId)).limit(1);
        ghlContactId = lead?.ghlContactId ?? null;
      }
      // También intentar buscar lead directo por email (por si no hay leadId en client)
      if (!ghlContactId && resv.customerEmail) {
        const [leadByEmail] = await _db
          .select({ ghlContactId: leads.ghlContactId })
          .from(leads).where(eq(leads.email, resv.customerEmail)).limit(1);
        ghlContactId = leadByEmail?.ghlContactId ?? null;
      }
    }

    const channel = (resv as any).channel as string | null;
    const ghlSent = {
      ghlContactId,
      tagReservaConfirmadaEnviado: false,
      reason: !ghlContactId
        ? "Sin ghlContactId — el cliente no tiene lead vinculado a GHL. Tag reserva_confirmada NO enviado."
        : resv.quoteId
          ? "Reserva de presupuesto — GHL sync via syncLeadUrlsToGHL (quote path)"
          : channel === "ONLINE_DIRECTO"
            ? "BUG: ONLINE_DIRECTO — postConfirmOperation se llama sin ghlContactId ? tag reserva_confirmada NO enviado aunque el cliente tenga GHL"
            : `Canal '${channel}' — revisar si postConfirmOperation incluye ghlContactId`,
    };
    // Para presupuestos paid, la URL de factura/presupuesto SÍ se sincroniza
    if (resv.quoteId && resv.status === "paid" && ghlContactId) {
      ghlSent.tagReservaConfirmadaEnviado = true;
    }

    return res.json({
      reservationNumber,
      reservation: {
        id: resv.id,
        merchantOrder: resv.merchantOrder,
        status: resv.status,
        channel: (resv as any).channel,
        quoteId: resv.quoteId,
        productName: resv.productName,
        customerName: resv.customerName,
        customerEmail: resv.customerEmail,
        amountPaid: resv.amountPaid,
        amountTotal: resv.amountTotal,
        paidAt: resv.paidAt,
      },
      booking: booking ?? null,
      transaction: transaction ?? null,
      invoice: invoice ?? null,
      client: client ? { ...client, ghlContactId } : null,
      ghlSent,
    });
  } catch (e: any) {
    return res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/admin/recover-order/:merchantOrder (sesión admin o cabecera x-recovery-token)
 * Re-ejecuta el downstream del IPN para una orden pagada cuyo downstream falló.
 * IDEMPOTENTE: no duplica bookings ni transacciones ya existentes.
 */
redsysRouter.post("/api/admin/recover-order/:merchantOrder", async (req, res) => {
  if (!(await requireRecoveryAccess(req, res))) return;
  const { merchantOrder } = req.params;

  const log: string[] = [];

  try {
    const allReservations = await _db.select().from(reservations)
      .where(eq(reservations.merchantOrder, merchantOrder));

    if (allReservations.length === 0) {
      return res.status(404).json({ error: `No se encontró ninguna reserva con merchantOrder=${merchantOrder}` });
    }

    const primary = allReservations.find((r) => r.status === "paid") ?? allReservations[0];

    const force = req.query.force === "true";
    let lines = allReservations;

    if (primary.status !== "paid") {
      if (!force) {
        return res.status(400).json({
          error: `La reserva no está en estado paid (actual: ${primary.status}). Usa ?force=true para forzar la recuperación de una reserva cancelada con pago confirmado externamente.`,
          reservation: { id: primary.id, status: primary.status },
        });
      }
      // force=true: el pago está confirmado fuera (panel del banco). La misma guarda que los avisos: lo que anuló una
      // persona (o no consta quién) no se reactiva, ni sin disponibilidad ni con un reembolso posterior
      const blocked = (reason: keyof typeof INCIDENT_REASONS) =>
        res.status(409).json({ error: `No se puede reactivar: ${INCIDENT_REASONS[reason]}. Revísalo a mano.`, reason });
      if (allReservations.some((r) => r.statusReservation === "ANULADA")) return blocked("anulada_por_persona");
      if (primary.status === "cancelled") {
        const revival = await reviveAbandonedOrder(merchantOrder, null);
        if (revival.status === "blocked") return blocked(revival.reason);
        log.push(`Pedido reactivado (estaba anulado por abandono)`);
      } else {
        const now = Date.now();
        await _db.update(reservations).set({
          status: "paid",
          amountPaid: primary.amountTotal,
          paidAt: now,
          statusReservation: "CONFIRMADA",
          statusPayment: "PAGADO",
          changesLog: appendLog({ ts: now, actor: "Recuperación manual", action: "status_change", from: primary.status, to: "paid" }),
          updatedAt: now,
        } as any).where(eq(reservations.id, primary.id));
        log.push(`?? Reserva ${primary.id} forzada a estado paid (estaba ${primary.status}). amountPaid=${primary.amountTotal}`);
      }
      lines = await _db.select().from(reservations).where(eq(reservations.merchantOrder, merchantOrder));
    }

    // 1. Upsert cliente en CRM
    if (primary.customerName) {
      await upsertClientFromReservation({
        name: primary.customerName,
        email: primary.customerEmail ?? null,
        phone: primary.customerPhone ?? null,
        source: "redsys",
      });
      log.push(`? Cliente procesado: ${primary.customerName} (${primary.customerEmail ?? "sin email"})`);
    }

    // 2. Flujo presupuesto (si aplica y no procesado aún)
    const isPresupuesto = primary.quoteSource === "presupuesto" && !!primary.quoteId;
    if (isPresupuesto) {
      const [quote] = await _db.select().from(quotes).where(eq(quotes.id, primary.quoteId!));
      if (!quote) {
        log.push(`?? Presupuesto quoteId=${primary.quoteId} no encontrado`);
      } else if (quote.paidAt) {
        log.push(`?? Presupuesto ${quote.quoteNumber} ya estaba marcado como pagado (paidAt=${quote.paidAt})`);
      } else {
        try {
          const [lead] = await _db.select().from(leads).where(eq(leads.id, quote.leadId)).limit(1);
          const now = new Date();
          const items = (quote.items as { description: string; quantity: number; unitPrice: number; total: number; fiscalRegime?: string; taxRate?: number }[]) ?? [];
          // La factura es lo cobrado: el descuento del presupuesto reduce base e IVA de cada tipo
          const [paidNow] = await _db.select({ amountPaid: reservations.amountPaid }).from(reservations).where(eq(reservations.id, primary.id)).limit(1);
          const charged = (paidNow?.amountPaid ?? 0) > 0 ? Number(paidNow!.amountPaid) / 100 : Number(quote.total);
          const amounts = chargedInvoiceAmounts(items, charged);
          const { total, subtotal, taxAmount } = amounts;
          const bd = amounts.taxBreakdown;
          const taxRate = amounts.taxRate;
          const mainProductId = (items as { productId?: number }[]).find(i => i.productId)?.productId ?? primary.productId ?? 0;

          // Datos fiscales del cliente vinculado al presupuesto (NIF, nombre fiscal y dirección)
          const billTo = await invoiceClientForQuote(_db, quote, { name: lead?.name ?? primary.customerName, email: lead?.email ?? primary.customerEmail ?? "", phone: lead?.phone ?? primary.customerPhone });
          const issuerSnapRec = await issuerSnapshotForNewInvoice();
          await ensureDocumentCounter("factura");
          const issuedRec = await _db.transaction(async (tx) => {
            const [lockedQ] = await tx.select().from(quotes).where(eq(quotes.id, quote.id)).for("update");
            if (!lockedQ || lockedQ.paidAt) return null;
            const [already] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.quoteId, quote.id)).limit(1);
            if (already) return null;
            const invoiceNumber = await generateDocumentNumberInTx(tx, "factura", "recovery:admin", "system", async (candidate) => {
              const [hit] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.invoiceNumber, candidate)).limit(1);
              return !!hit;
            });
            const [invRes] = await tx.insert(invoices).values({
              issuerSnapshot: issuerSnapRec,
              invoiceNumber,
              quoteId: quote.id,
              reservationId: primary.id,
              ...billTo,
              itemsJson: items as any,
              subtotal: String(subtotal),
              discount: String(amounts.discount),
              discountReason: amounts.discount > 0 ? QUOTE_DISCOUNT_REASON : null,
              taxRate: String(taxRate),
              taxAmount: String(taxAmount),
              taxBreakdown: bd.length > 0 ? bd : undefined,
              total: String(total),
              status: "cobrada",
              paymentMethod: "tarjeta_redsys",
              issuedAt: now,
              createdAt: now,
              updatedAt: now,
            });
            const invoiceId = (invRes as { insertId: number }).insertId;
            await tx.update(reservations).set({ invoiceId, invoiceNumber, updatedAt: Date.now() } as any).where(eq(reservations.id, primary.id));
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
            return { invoiceNumber, invoiceId };
          });
          if (!issuedRec) throw new QuoteAlreadyInvoiced();
          const { invoiceNumber, invoiceId } = issuedRec;

          log.push(`? Factura creada: ${invoiceNumber}`);
          log.push(`? Presupuesto ${quote.quoteNumber} marcado aceptado/pagado`);

          const clientEmail = lead?.email ?? primary.customerEmail;
          if (clientEmail) {
            const COPY_EMAIL = await getBusinessEmail("reservations");
            const base = publicBaseUrl();
            const tokenForUrl = (primary as any).publicToken ?? quote.paymentLinkToken;
            const reservationUrl = tokenForUrl ? `${base}/presupuesto/${tokenForUrl}` : undefined;
            const html = buildConfirmationHtml({
              clientName: lead?.name ?? primary.customerName,
              reservationRef: invoiceNumber,
              quoteNumber: quote.quoteNumber,
              quoteTitle: quote.title ?? `Presupuesto ${quote.quoteNumber}`,
              items,
              subtotal: String(subtotal),
              taxAmount: String(taxAmount),
              total: String(total),
              bookingDate: primary.bookingDate ?? undefined,
              selectedTime: primary.selectedTime ?? undefined,
              contactEmail: COPY_EMAIL,
              contactPhone: brandSetting("brand_support_phone", ""),
              reservationUrl,
            });
            await sendManagedEmail({
              templateKey: "confirmation",
              triggerEvent: "redsys_payment_confirmed_recovery",
              recipientEmail: clientEmail,
              subject: `? Reserva confirmada — ${quote.quoteNumber} — ${brandName()}`,
              html,
              relatedEntityType: "quote",
              relatedEntityId: quote.id,
              quoteId: quote.id,
              extraCc: COPY_EMAIL,
            });
            log.push(`? Email de confirmación enviado a ${clientEmail}`);
          }
        } catch (e: any) {
          if (e instanceof QuoteAlreadyInvoiced) log.push("?? El presupuesto ya estaba cobrado o facturado por otro camino: no se emite una segunda factura");
          else log.push(`? Error en flujo presupuesto: ${e.message}`);
        }
      }
    }

    // 3. Booking operativo + transacción contable para CADA reserva no anulada (idempotente)
    for (const resv of lines.filter((r) => r.status !== "cancelled")) {
      try {
        const amountEuros = ((resv.amountPaid ?? resv.amountTotal) ?? 0) / 100;
        await postConfirmOperation({
          reservationId: resv.id,
          productId: resv.productId,
          productName: resv.productName,
          serviceDate: (/^\d{4}-\d{2}-\d{2}$/.test(resv.bookingDate ?? "") ? resv.bookingDate : new Date().toISOString().split("T")[0]),
          people: resv.people,
          amountCents: resv.amountPaid ?? resv.amountTotal,
          customerName: resv.customerName,
          customerEmail: resv.customerEmail ?? "",
          customerPhone: resv.customerPhone,
          totalAmount: amountEuros,
          paymentMethod: "tarjeta_redsys",
          saleChannel: "online",
          reservationRef: resv.merchantOrder,
          description: `Recuperación downstream Redsys — ${resv.merchantOrder} — ${resv.productName}`,
          quoteId: resv.quoteId ?? null,
          sourceChannel: "redsys",
          // Reservas directas recuperadas no tenían ningún email de confirmación
          // (gap real). Las de presupuesto ya lo recibieron arriba (isPresupuesto).
          sendConfirmationEmail: !isPresupuesto,
        });
        log.push(`? postConfirmOperation ejecutado para reserva ${resv.id} (${resv.productName})`);
      } catch (e: any) {
        log.push(`? postConfirmOperation falló para reserva ${resv.id}: ${e.message}`);
      }
    }

    return res.json({ success: true, merchantOrder, log });
  } catch (err: any) {
    return res.status(500).json({ error: err.message, log });
  }
});

/**
 * POST /reserva/ok — Redsys redirige aquí tras el pago exitoso.
 * Redsys envía un POST con Ds_MerchantParameters (base64 JSON) que contiene Ds_Order.
 * Extraemos el order y hacemos redirect 303 al SPA con ?order= para que React lo procese.
 * Esto resuelve el caso donde AdminCanales tiene una URL OK sin parámetros dinámicos.
 */
redsysRouter.post("/reserva/ok", express.urlencoded({ extended: true }), (req, res) => {
  const { Ds_MerchantParameters } = req.body as Record<string, string | undefined>;
  console.log("[Redsys Return OK] POST recibido, Ds_MerchantParameters presente:", !!Ds_MerchantParameters);
  if (Ds_MerchantParameters) {
    try {
      const decoded = JSON.parse(Buffer.from(Ds_MerchantParameters, "base64").toString("utf-8")) as Record<string, string>;
      const order = decoded.Ds_Order;
      if (order) {
        console.log("[Redsys Return OK] Redirigiendo a /reserva/ok?order=", order);
        return res.redirect(303, `/reserva/ok?order=${encodeURIComponent(order)}`);
      }
    } catch (e) {
      console.error("[Redsys Return OK] Error decodificando Ds_MerchantParameters:", e);
    }
  }
  // Sin order extraíble — redirigir igualmente al SPA (mostrará "Enlace inválido")
  return res.redirect(303, "/reserva/ok");
});

/**
 * POST /reserva/error — Redsys redirige aquí tras el pago fallido o cancelado.
 */
redsysRouter.post("/reserva/error", express.urlencoded({ extended: true }), (req, res) => {
  const { Ds_MerchantParameters } = req.body as Record<string, string | undefined>;
  console.log("[Redsys Return KO] POST recibido, Ds_MerchantParameters presente:", !!Ds_MerchantParameters);
  if (Ds_MerchantParameters) {
    try {
      const decoded = JSON.parse(Buffer.from(Ds_MerchantParameters, "base64").toString("utf-8")) as Record<string, string>;
      const order = decoded.Ds_Order;
      if (order) {
        console.log("[Redsys Return KO] Redirigiendo a /reserva/error?order=", order);
        return res.redirect(303, `/reserva/error?order=${encodeURIComponent(order)}`);
      }
    } catch (e) {
      console.error("[Redsys Return KO] Error decodificando Ds_MerchantParameters:", e);
    }
  }
  return res.redirect(303, "/reserva/error");
});

export default redsysRouter;



/** Margen antes de completar un pedido pagado y sin cerrar a partir de un aviso repetido que no es un reintento controlado. */
function paidLongEnough(paidAt: number | null | undefined): boolean {
  const minAge = Number(process.env.PAYMENT_RECOVERY_MIN_AGE_MS ?? 60_000);
  return !paidAt || Date.now() - Number(paidAt) >= (Number.isFinite(minAge) ? minAge : 60_000);
}

/**
 * ¿Quedó un pago ya registrado sin cerrar su pedido? Pasa si un aviso anterior se cortó después de marcar las reservas
 * como pagadas y antes de emitir la factura. Solo para pedidos sin presupuesto (los de presupuesto conservan su propia
 * guarda: `quotes.paidAt`). El pedido está cerrado cuando todas sus reservas pagadas (en la tienda, alguna) tienen factura.
 * Un aviso repetido de un pedido cerrado sigue sin hacer nada. El correo no cuenta: va aparte y lleva su propia marca.
 */
export async function paymentEffectsPending(rows: Array<{ status?: string | null; quoteId?: number | null; invoiceId?: number | null; channel?: string | null }>): Promise<boolean> {
  if (rows.some((r) => r.quoteId)) return false;
  const paid = rows.filter((r) => r.status === "paid");
  if (!paid.length) return false;
  if (await isGenericShopOrder(rows).catch(() => false)) return !paid.some((r) => r.invoiceId);
  return paid.some((r) => !r.invoiceId);
}

/** Lo mismo, sobre un pedido por su referencia (lo usa la capa de Stripe para forzar el reintento si el pedido quedó a medias). */
export async function orderEffectsPending(merchantOrder: string): Promise<boolean> {
  return paymentEffectsPending(await getAllReservationsByMerchantOrder(merchantOrder));
}
