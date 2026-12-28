/**
 * Diagnóstico económico de UNA empresa (SOLO LECTURA). Orden `diagnostico-economico` de restore-drill, hermana de
 * `conciliacion-pagos` (conciliacionPagos.ts) y con sus mismas garantías: sesión y transacción MySQL de solo lectura, solo
 * SELECT, y en la salida (registro de GitHub Actions) solo recuentos, importes, fechas, modos, estados e ids numéricos
 * internos (máximo MAX_IDS por hallazgo). Nunca nombres, correos, teléfonos, referencias, valores de configuración ni textos
 * de error del servidor.
 *
 * Cada comprobación lleva una CLASIFICACIÓN (anomalía confirmada, posible o legítima) y da total e importe de TODO el
 * histórico y de la ventana PERIODO (fechas en UTC), repartidos por circuito comercial. La `descripcion` dice la regla y sus
 * fuentes conocidas de falsos positivos; se imprime una vez al principio. El periodo comprobable de cada fuente y la
 * configuración de pasarelas salen del inventario (diagnosticoInventario.ts). No repara nada.
 */
import { abrirSoloLectura, codigoError, limpiarFila, motivo, select, type Conexion, type ConciliacionDeps } from "./conciliacionPagos";
import { inventarioEmpresa, type LineaInventario } from "./diagnosticoInventario";

export const MAX_IDS = 20;
/** Ventana pedida por Dirección, ambos días incluidos (UTC). */
export const PERIODO = { desde: "2026-03-30", hasta: "2026-11-01" } as const;
const eur = (cent: number) => Math.round(cent) / 100;

export type Clasificacion = "confirmada" | "posible" | "legitima";

export interface ComprobacionEconomica {
  nombre: string;
  clasificacion: Clasificacion;
  /** Qué son los ids que devuelve. */
  ids: string;
  descripcion: string;
  /** SELECT con una fila por hallazgo: `id` (o NULL si no hay id numérico), `fecha` (DATETIME), `importe_cent` y `circuito`. */
  sql: string;
}

export interface Resultado {
  nombre: string;
  clasificacion: Clasificacion;
  circuitos: Record<string, { total: number; importe_eur: number; periodo: number }>;
  total: number | null;
  importe_cent: number;
  periodo: { total: number; importe_cent: number };
  primera: string | null;
  ultima: string | null;
  /** Primero los de la ventana, y dentro, los más recientes. */
  ids: number[];
  noEjecutada?: string;
}

const chk = (nombre: string, clasificacion: Clasificacion, ids: string, descripcion: string, sql: string): ComprobacionEconomica => ({ nombre, clasificacion, ids, descripcion, sql });

const MS = (col: string) => `FROM_UNIXTIME((${col}) DIV 1000)`;
const CENT = (col: string) => `CAST(ROUND((${col}) * 100) AS SIGNED)`;
const VENTA_FECHA = MS("COALESCE(s.paidAt, s.createdAt)");
const RESERVA_FECHA = MS("COALESCE(r.paid_at, r.created_at)");
/** Circuito comercial de una reserva. */
const CIRCUITO = "CASE WHEN r.channel = 'TPV_FISICO' THEN 'tpv' WHEN r.quote_id IS NOT NULL THEN 'presupuesto' WHEN r.channel IS NULL OR r.channel = 'ONLINE_DIRECTO' THEN 'tienda_web' ELSE LOWER(r.channel) END";
/** Factura que cuenta como cobro vigente (ni abono ni anulada o abonada). */
const VIGENTE = (a: string) => `${a}.invoiceType <> 'abono' AND ${a}.status NOT IN ('anulada','abonada')`;
/** Neto de abonos (parciales) de una factura, en céntimos. */
const NETO = CENT("i.total - COALESCE((SELECT SUM(ABS(c.total)) FROM invoices c WHERE c.creditNoteForId = i.id AND c.invoiceType = 'abono' AND c.status <> 'anulada'), 0)");

const venta = (where: string) => `SELECT s.id AS id, ${VENTA_FECHA} AS fecha, ${CENT("s.total")} AS importe_cent, 'tpv' AS circuito FROM tpv_sales s WHERE ${where}`;
const pagada = (where: string) => venta(`s.status_ts = 'paid' AND ${where}`);
const reserva = (where: string, importe = "COALESCE(r.amount_paid, 0)") => `SELECT r.id AS id, ${RESERVA_FECHA} AS fecha, ${importe} AS importe_cent, ${CIRCUITO} AS circuito FROM reservations r WHERE ${where}`;
const factura = (where: string, join = "") => `SELECT i.id AS id, i.issuedAt AS fecha, ${NETO} AS importe_cent, CASE WHEN i.quoteId IS NOT NULL THEN 'presupuesto' WHEN i.reservationId IS NOT NULL THEN 'reserva' ELSE 'sin_origen' END AS circuito FROM invoices i ${join} WHERE ${VIGENTE("i")} AND ${NETO} > 0 AND ${where}`;
/** Sin plan de pagos ni pagos pendientes: con ellos, varios cobros o facturas de la misma operación son legítimos. */
const sinPlan = (quoteId: string) =>
  `NOT EXISTS (SELECT 1 FROM quotes qp WHERE qp.id = ${quoteId} AND qp.payment_plan_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM payment_installments pi WHERE pi.quote_id = ${quoteId}) AND NOT EXISTS (SELECT 1 FROM pending_payments pp WHERE pp.quote_id = ${quoteId})`;
const RESERVA_CON_PLAN = (reservationId: string) => `EXISTS (SELECT 1 FROM reservations rp WHERE rp.id = ${reservationId} AND rp.quote_id IS NOT NULL AND NOT (${sinPlan("rp.quote_id")}))`;
const SIN_APUNTE_VENTA = "NOT EXISTS (SELECT 1 FROM transactions t WHERE t.tpvSaleId = s.id) AND NOT EXISTS (SELECT 1 FROM transactions t WHERE s.reservationId > 0 AND t.reservationId_tx = s.reservationId)";
const COBRADO_VENTA = "COALESCE((SELECT SUM(p.amount_tsp) FROM tpv_sale_payments p WHERE p.saleId = s.id AND p.status_tsp = 'completed'), 0)";
const ANULADA = "(r.status = 'cancelled' OR r.status_reservation = 'ANULADA')";
/** La anulación tiene una resolución registrada (solicitud aceptada, devolución apuntada o venta TPV devuelta). */
const RESUELTA = "(EXISTS (SELECT 1 FROM cancellation_requests cr WHERE cr.linked_reservation_id = r.id AND cr.resolution_status IN ('aceptada_total','aceptada_parcial')) OR EXISTS (SELECT 1 FROM transactions t WHERE t.reservationId_tx = r.id AND (t.type = 'reembolso' OR t.status = 'reembolsado')) OR EXISTS (SELECT 1 FROM tpv_sales s WHERE s.reservationId = r.id AND s.status_ts = 'refunded'))";
const AUTORIZADA = "(r.redsys_ds_response REGEXP '^00[0-9]{2}$' OR r.redsys_response REGEXP '\"Ds_Response\"[ ]*:[ ]*\"00[0-9]{2}\"')";
const EVENTO_REEMBOLSO = (where: string) => `SELECT NULL AS id, ${MS("e.received_at")} AS fecha, 0 AS importe_cent, CONCAT('stripe_', e.mode) AS circuito FROM payment_events e WHERE e.type IN ('charge.refunded','charge.dispute.created','charge.dispute.closed') AND ${where}`;
/** Reserva marcada como «confirmación enviada», fuera del TPV (que envía sin registrar). */
const MARCADA = "r.confirmation_email_sent_at IS NOT NULL AND COALESCE(r.channel, '') <> 'TPV_FISICO' AND r.confirmation_email_sent_at >= (SELECT MIN(createdAt) FROM email_comm_log)";
/** Registro de correo de cualquier línea del mismo pedido. */
const LOG = (estado: string) =>
  `(EXISTS (SELECT 1 FROM reservations r2 JOIN email_comm_log l ON l.reservationId = r2.id WHERE r2.merchant_order = r.merchant_order AND l.status ${estado}) OR EXISTS (SELECT 1 FROM reservations r2 JOIN email_comm_log l ON l.relatedEntityId = r2.id AND l.relatedEntityType = 'reservation' WHERE r2.merchant_order = r.merchant_order AND l.status ${estado}))`;
/** La bandeja de salida tiene un envío no fallido al mismo destinatario (por huella) en los dos días alrededor de la marca. */
const EN_BANDEJA = "EXISTS (SELECT 1 FROM mail_outbox o WHERE o.recipient_hash = SHA2(LOWER(TRIM(r.customer_email)), 256) AND o.status IN ('pending','sending','accepted','delivered','soft_bounced') AND ABS(o.created_at - UNIX_TIMESTAMP(r.confirmation_email_sent_at) * 1000) < 172800000)";
const correo = (where: string) => `SELECT r.id AS id, r.confirmation_email_sent_at AS fecha, COALESCE(r.amount_paid, 0) AS importe_cent, ${CIRCUITO} AS circuito FROM reservations r WHERE ${MARCADA} AND ${where}`;

export const COMPROBACIONES: ComprobacionEconomica[] = [
  // ── TPV ────────────────────────────────────────────────────────────────────
  chk("tpv_pagadas_sin_reservation_id", "confirmada", "tpv_sales",
    "Ventas TPV pagadas con reservationId vacío. El cobro actual siempre crea la reserva; antes del 01/11/2026 su fallo se tragaba. Falsos positivos: ventas sembradas o importadas sin pasar por el cobro.",
    pagada("s.reservationId IS NULL")),
  chk("tpv_pagadas_sin_reserva_vinculada", "confirmada", "tpv_sales",
    "Ventas TPV pagadas sin reserva existente: reservationId vacío, 0 o de una reserva que ya no está. Incluye las de la comprobación anterior (no sumar ambas).",
    pagada("NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = s.reservationId)")),
  chk("tpv_pagadas_reserva_sin_booking", "posible", "tpv_sales",
    "Ventas TPV pagadas con reserva pero sin operación en bookings. Falsos positivos: ventas anteriores al 30/03/2026, cuando el TPV aún no creaba la operación.",
    pagada("EXISTS (SELECT 1 FROM reservations r WHERE r.id = s.reservationId) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.reservationId = s.reservationId)")),
  chk("tpv_pagadas_sin_apunte", "confirmada", "tpv_sales",
    "Ventas TPV pagadas sin apunte contable ni por venta ni por reserva. Puede existir un apunte con reserva 0 (ver apuntes_reserva_cero) que no se puede atribuir a su venta.",
    pagada(SIN_APUNTE_VENTA)),
  chk("tpv_apunte_importe_distinto", "posible", "tpv_sales",
    "Ventas TPV pagadas cuyos ingresos apuntados a la venta no suman su total (incluye apuntes duplicados). Importe = diferencia absoluta. Falsos positivos: apuntes corregidos a mano.",
    `SELECT s.id AS id, ${VENTA_FECHA} AS fecha, ABS(${CENT("s.total")} - ${CENT("x.suma")}) AS importe_cent, 'tpv' AS circuito FROM tpv_sales s JOIN (SELECT tpvSaleId, SUM(amount) AS suma FROM transactions WHERE tpvSaleId IS NOT NULL AND type = 'ingreso' GROUP BY tpvSaleId) x ON x.tpvSaleId = s.id WHERE s.status_ts = 'paid' AND ABS(x.suma - s.total) > 0.01`),
  chk("tpv_pagadas_cobros_no_cuadran", "posible", "tpv_sales",
    "Ventas TPV pagadas cuyos cobros completados no suman su total. Importe = diferencia absoluta. Falsos positivos: ventas sembradas sin líneas de cobro.",
    `SELECT s.id AS id, ${VENTA_FECHA} AS fecha, ABS(${CENT("s.total")} - ${CENT(COBRADO_VENTA)}) AS importe_cent, 'tpv' AS circuito FROM tpv_sales s WHERE s.status_ts = 'paid' AND ABS(${COBRADO_VENTA} - s.total) > 0.01`),
  chk("tpv_pendientes_con_cobros", "confirmada", "tpv_sales",
    "Ventas TPV que siguen pendientes pese a tener cobros completados (cobro a medias anterior a la venta atómica del 01/11/2026). Importe = total de la venta.",
    venta("s.status_ts = 'pending' AND EXISTS (SELECT 1 FROM tpv_sale_payments p WHERE p.saleId = s.id AND p.status_tsp = 'completed')")),
  chk("tpv_anuladas_con_ingreso_vigente", "posible", "tpv_sales",
    "Ventas TPV anuladas o devueltas que conservan un ingreso completado y confirmado. Falsos positivos: anulaciones hechas editando la venta sin devolver el dinero.",
    venta("s.status_ts IN ('cancelled','refunded') AND EXISTS (SELECT 1 FROM transactions t WHERE t.tpvSaleId = s.id AND t.type = 'ingreso' AND t.status = 'completado' AND t.operationStatus = 'confirmada')")),
  chk("tpv_factura_enlazada_inexistente", "confirmada", "tpv_sales",
    "Ventas TPV pagadas que apuntan a una factura que no existe.",
    pagada("s.invoiceId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = s.invoiceId)")),
  chk("tpv_venta_no_registrada", "posible", "tpv_sales",
    "Ventas marcadas [VENTA NO REGISTRADA] (marca existente desde el 01/11/2026: antes no se marcaban). La venta se deshizo entera; el dinero pudo cobrarse o no en el datáfono o el cajón: revisar con la caja.",
    venta("LOCATE('[VENTA NO REGISTRADA]', s.notes) > 0")),
  // ── Reserva 0 ──────────────────────────────────────────────────────────────
  chk("bookings_reserva_cero", "confirmada", "bookings",
    "Operaciones con reservationId = 0 (venta TPV sin reserva). Es un mínimo: la primera fila absorbe las siguientes, que no llegan a crearse.",
    `SELECT b.id AS id, b.createdAt AS fecha, ${CENT("b.totalAmount")} AS importe_cent, 'tpv' AS circuito FROM bookings b WHERE b.reservationId = 0`),
  chk("apuntes_reserva_cero", "confirmada", "transactions",
    "Apuntes con reserva 0. Es un mínimo (idempotencia por reserva). Puede duplicar el ingreso ya apuntado por la venta TPV de origen: no sumar a las ventas.",
    `SELECT t.id AS id, t.createdAt AS fecha, ${CENT("t.amount")} AS importe_cent, 'tpv' AS circuito FROM transactions t WHERE t.reservationId_tx = 0`),
  chk("estado_operativo_reserva_cero", "confirmada", "reservation_operational",
    "Filas de reservation_operational con reserva 0. No llevan importe; como mucho hay una (reserva única).",
    "SELECT o.id AS id, o.created_at AS fecha, 0 AS importe_cent, 'tpv' AS circuito FROM reservation_operational o WHERE o.reservation_id = 0"),
  // ── Anulaciones y reactivaciones ───────────────────────────────────────────
  chk("cobros_reserva_anulada_sin_resolucion", "posible", "reservations",
    "Reservas anuladas con dinero cobrado y sin solicitud de anulación aceptada ni devolución apuntada. Falsos positivos: dinero retenido por condiciones, devoluciones hechas fuera de la plataforma, bonos entregados a mano.",
    reserva(`r.status = 'cancelled' AND r.amount_paid > 0 AND NOT ${RESUELTA}`)),
  chk("cobros_reserva_anulada_con_resolucion", "legitima", "reservations",
    "Reservas anuladas con cobro y resolución registrada (solicitud aceptada, devolución o venta TPV devuelta). Informativo.",
    reserva(`r.status = 'cancelled' AND r.amount_paid > 0 AND ${RESUELTA}`)),
  chk("reactivadas_tras_anulacion_aceptada", "confirmada", "reservations",
    "Reservas hoy pagadas y no marcadas anuladas pese a tener una solicitud de anulación aceptada en su totalidad.",
    reserva("r.status = 'paid' AND COALESCE(r.status_reservation, '') <> 'ANULADA' AND EXISTS (SELECT 1 FROM cancellation_requests cr WHERE cr.linked_reservation_id = r.id AND cr.resolution_status = 'aceptada_total')")),
  chk("pagadas_marcadas_anuladas", "posible", "reservations",
    "Reservas en estado pagado y a la vez ANULADA (estados contradictorios: anulación a medias o cobro posterior).",
    reserva("r.status = 'paid' AND r.status_reservation = 'ANULADA'")),
  chk("reactivadas_con_rastro_de_anulacion", "posible", "reservations",
    "Reservas pagadas no anuladas con una anulación en su actividad. Falsos positivos: anulación parcial o deshecha a propósito. Límite: la cancelación por abandono y su restauración automática no dejan actividad y no se pueden detectar.",
    reserva("r.status = 'paid' AND COALESCE(r.status_reservation, '') <> 'ANULADA' AND EXISTS (SELECT 1 FROM crm_activity_log a WHERE a.entityType = 'reservation' AND a.entityId = r.id AND a.action REGEXP 'cancel|anul')")),
  // ── Cobros sin reserva o destino ───────────────────────────────────────────
  chk("cobros_en_linea_sin_destino", "confirmada", "-",
    "Cobros Stripe de tienda o presupuesto confirmados cuyo pedido o presupuesto no existe. Sin id numérico. Límite: Redsys no guarda avisos sin reserva; solo se detecta consultando al banco.",
    "SELECT NULL AS id, FROM_UNIXTIME(c.paid_at DIV 1000) AS fecha, c.amount_cents AS importe_cent, CONCAT('stripe_', c.mode, '_', c.kind) AS circuito FROM payment_checkouts c WHERE c.status = 'paid' AND ((c.kind = 'shop_order' AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.merchant_order = c.merchant_order)) OR (c.kind = 'quote' AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.id = c.quote_id)))"),
  chk("aportaciones_cobradas_sin_registro", "confirmada", "-",
    "Cobros Stripe de aportación cuyo registro no existe.",
    "SELECT NULL AS id, FROM_UNIXTIME(c.paid_at DIV 1000) AS fecha, c.amount_cents AS importe_cent, CONCAT('stripe_', c.mode, '_', c.kind) AS circuito FROM payment_checkouts c WHERE c.status = 'paid' AND c.kind = 'contribution' AND NOT EXISTS (SELECT 1 FROM voluntary_contributions v WHERE v.reference = c.merchant_order)"),
  chk("apuntes_reserva_inexistente", "confirmada", "transactions",
    "Ingresos completados de una reserva que no existe. Falsos positivos: reservas borradas en datos de prueba.",
    `SELECT t.id AS id, t.createdAt AS fecha, ${CENT("t.amount")} AS importe_cent, COALESCE(t.saleChannel, 'sin_canal') AS circuito FROM transactions t WHERE t.type = 'ingreso' AND t.status = 'completado' AND t.reservationId_tx > 0 AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = t.reservationId_tx)`),
  chk("apuntes_sin_operacion", "posible", "transactions",
    "Ingresos completados sin reserva, presupuesto, venta TPV, operación ni referencia. Falsos positivos: ingresos manuales ajenos a una venta.",
    `SELECT t.id AS id, t.createdAt AS fecha, ${CENT("t.amount")} AS importe_cent, COALESCE(t.saleChannel, 'sin_canal') AS circuito FROM transactions t WHERE t.type = 'ingreso' AND t.status = 'completado' AND t.reservationId_tx IS NULL AND t.quoteId IS NULL AND t.tpvSaleId IS NULL AND t.bookingId IS NULL AND t.reservationRef IS NULL`),
  // ── Autorización bancaria sin aplicar ──────────────────────────────────────
  chk("redsys_autorizado_en_pendiente_o_fallida", "confirmada", "reservations",
    "Reservas en borrador, pendientes o fallidas con una respuesta Redsys autorizada guardada. Importe = total de la reserva.",
    reserva(`r.status IN ('draft','pending_payment','failed') AND ${AUTORIZADA}`, "r.amount_total")),
  chk("redsys_autorizado_en_anulada_sin_cobro", "posible", "reservations",
    "Reservas anuladas, sin fecha de cobro, con una respuesta Redsys autorizada. Importe = total de la reserva. Falsos positivos: cobro devuelto por el banco fuera de la plataforma.",
    reserva(`r.status = 'cancelled' AND r.paid_at IS NULL AND ${AUTORIZADA}`, "r.amount_total")),
  // ── Facturas huérfanas ─────────────────────────────────────────────────────
  chk("facturas_reserva_inexistente", "confirmada", "invoices",
    "Facturas vigentes (neto de abonos) de una reserva que no existe.",
    factura("i.reservationId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = i.reservationId)")),
  chk("facturas_presupuesto_inexistente", "confirmada", "invoices",
    "Facturas vigentes de un presupuesto que no existe.",
    factura("i.quoteId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.id = i.quoteId)")),
  chk("facturas_reserva_anulada", "posible", "invoices",
    "Facturas vigentes (neto de abonos) de una reserva anulada. Falsos positivos: anulaciones sin devolución (el dinero se retiene) y abonos parciales por penalización.",
    factura(ANULADA, "JOIN reservations r ON r.id = i.reservationId")),
  chk("facturas_presupuesto_descartado", "posible", "invoices",
    "Facturas vigentes de un presupuesto rechazado, perdido o expirado. Falsos positivos: estado cambiado a mano tras cobrar.",
    factura("q.status IN ('rechazado','perdido','expirado')", "JOIN quotes q ON q.id = i.quoteId")),
  chk("facturas_venta_tpv_anulada", "posible", "invoices",
    "Facturas vigentes de una venta TPV anulada o devuelta (sin abono que la cubra). Falsos positivos: devolución pendiente de rectificar o factura canjeada de nuevo.",
    factura("EXISTS (SELECT 1 FROM tpv_sales s WHERE s.invoiceId = i.id AND s.status_ts IN ('cancelled','refunded')) AND NOT EXISTS (SELECT 1 FROM tpv_sales s2 WHERE s2.invoiceId = i.id AND s2.status_ts = 'paid')")),
  // ── Facturas duplicadas (una fila por factura sobrante: todas menos la primera) ──
  chk("facturas_duplicadas_por_reserva", "posible", "invoices",
    "Facturas vigentes de más para una misma reserva sin plan de pagos. Importe = las sobrantes. Falsos positivos: facturas complementarias (suplementos, ampliaciones, folio de hotel).",
    factura(`i.reservationId > 0 AND EXISTS (SELECT 1 FROM invoices a WHERE a.reservationId = i.reservationId AND a.id < i.id AND ${VIGENTE("a")}) AND NOT ${RESERVA_CON_PLAN("i.reservationId")}`)),
  chk("facturas_duplicadas_por_presupuesto", "posible", "invoices",
    "Facturas vigentes de más para un mismo presupuesto sin plan de pagos. Se solapa con la de reserva (no sumar ambas). Falsos positivos: facturación parcial hecha a mano.",
    factura(`i.quoteId IS NOT NULL AND EXISTS (SELECT 1 FROM invoices a WHERE a.quoteId = i.quoteId AND a.id < i.id AND ${VIGENTE("a")}) AND ${sinPlan("i.quoteId")}`)),
  // ── Cobros sin factura cuando corresponde ──────────────────────────────────
  chk("compra_web_pagada_sin_factura", "confirmada", "reservations",
    "Compras directas de tienda o web pagadas, no exentas, sin factura. El TPV no entra (el ticket es la factura simplificada); depósitos de restaurante tampoco.",
    reserva("r.status = 'paid' AND r.channel = 'ONLINE_DIRECTO' AND r.quote_id IS NULL AND r.amount_paid > 0 AND r.invoice_exempt = 0 AND r.invoiceId IS NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.reservationId = r.id)")),
  chk("presupuesto_pagado_sin_factura", "confirmada", "quotes",
    "Presupuestos con fecha de cobro y sin factura.",
    `SELECT q.id AS id, q.paidAt AS fecha, ${CENT("q.total")} AS importe_cent, 'presupuesto' AS circuito FROM quotes q WHERE q.paidAt IS NOT NULL AND q.total > 0 AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.quoteId = q.id AND i.invoiceType <> 'abono')`),
  chk("cuotas_pagadas_sin_factura", "posible", "payment_installments",
    "Cuotas cobradas de un presupuesto sin ninguna factura. Falsos positivos: la factura se emite al completar el plan.",
    "SELECT pi.id AS id, pi.paidAt AS fecha, pi.amount_cents AS importe_cent, 'cuotas' AS circuito FROM payment_installments pi WHERE pi.status = 'paid' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.quoteId = pi.quote_id)"),
  chk("pagos_pendientes_cobrados_sin_factura", "posible", "pending_payments",
    "Pagos pendientes marcados como cobrados sin factura de su presupuesto ni de su reserva.",
    "SELECT pp.id AS id, FROM_UNIXTIME(pp.paid_at DIV 1000) AS fecha, pp.amount_cents AS importe_cent, 'pago_pendiente' AS circuito FROM pending_payments pp WHERE pp.pp_status = 'paid' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.quoteId = pp.quote_id) AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.reservationId = pp.reservation_id)"),
  // ── Cobros duplicados (reintentos, parciales, cuotas y ampliaciones aparte) ──
  chk("stripe_eventos_cobro_duplicado", "confirmada", "-",
    "Cobros Stripe que la plataforma ya marcó como segundo pago de la misma deuda (duplicate_payment). Sin importe ni id. Un aviso repetido del mismo cobro no cuenta.",
    "SELECT NULL AS id, FROM_UNIXTIME(e.received_at DIV 1000) AS fecha, 0 AS importe_cent, CONCAT('stripe_', e.mode) AS circuito FROM payment_events e WHERE e.outcome = 'duplicate_payment'"),
  chk("stripe_sesiones_pagadas_repetidas", "posible", "-",
    "Sesiones Stripe pagadas de más para el mismo pedido, presupuesto o aportación, sin plan de pagos. Las cuotas mensuales no entran. Puede solapar con la anterior.",
    `SELECT NULL AS id, FROM_UNIXTIME(c.paid_at DIV 1000) AS fecha, c.amount_cents AS importe_cent, CONCAT('stripe_', c.mode, '_', c.kind) AS circuito FROM payment_checkouts c WHERE c.status = 'paid' AND c.kind <> 'contribution_subscription' AND EXISTS (SELECT 1 FROM payment_checkouts a WHERE a.status = 'paid' AND a.kind = c.kind AND a.mode = c.mode AND (a.merchant_order = c.merchant_order OR (c.kind = 'quote' AND a.quote_id = c.quote_id)) AND (a.paid_at < c.paid_at OR (a.paid_at = c.paid_at AND a.session_id < c.session_id))) AND (c.kind <> 'quote' OR (${sinPlan("c.quote_id")}))`),
  chk("apuntes_repetidos_por_reserva", "posible", "transactions",
    "Ingresos completados de más con el mismo importe para una reserva sin plan de pagos. Parciales y ampliaciones (importes distintos) no entran. Falsos positivos: dos pagos iguales a propósito.",
    `SELECT t.id AS id, t.createdAt AS fecha, ${CENT("t.amount")} AS importe_cent, COALESCE(t.saleChannel, 'sin_canal') AS circuito FROM transactions t WHERE t.type = 'ingreso' AND t.status = 'completado' AND t.reservationId_tx > 0 AND EXISTS (SELECT 1 FROM transactions a WHERE a.reservationId_tx = t.reservationId_tx AND a.id < t.id AND a.amount = t.amount AND a.type = 'ingreso' AND a.status = 'completado') AND NOT ${RESERVA_CON_PLAN("t.reservationId_tx")}`),
  chk("compras_web_repetidas", "posible", "reservations",
    "Segunda compra en línea pagada del mismo comprador, producto, fecha e importe en menos de 30 minutos y con otro número de pedido (operación bancaria distinta, no un reintento). Falsos positivos: compra de dos unidades por separado.",
    reserva("r.status = 'paid' AND r.channel IN ('ONLINE_DIRECTO','ONLINE_ASISTIDO') AND r.customer_email <> '' AND EXISTS (SELECT 1 FROM reservations a WHERE a.id < r.id AND a.status = 'paid' AND a.channel = r.channel AND a.product_id = r.product_id AND a.booking_date = r.booking_date AND a.amount_paid = r.amount_paid AND a.customer_email = r.customer_email AND a.merchant_order <> r.merchant_order AND ABS(a.created_at - r.created_at) < 1800000)")),
  chk("varios_cobros_por_parciales_o_plan", "legitima", "reservations",
    "Reservas con varios ingresos de importes distintos o con plan de pagos (parciales, cuotas, ampliaciones). Importe = suma cobrada. Informativo.",
    `SELECT t.reservationId_tx AS id, MAX(t.createdAt) AS fecha, ${CENT("SUM(t.amount)")} AS importe_cent, 'reserva' AS circuito FROM transactions t WHERE t.type = 'ingreso' AND t.status = 'completado' AND t.reservationId_tx > 0 GROUP BY t.reservationId_tx HAVING COUNT(*) > 1 AND (COUNT(DISTINCT t.amount) > 1 OR SUM(${RESERVA_CON_PLAN("t.reservationId_tx")}) > 0)`),
  // ── Reembolsos y disputas ──────────────────────────────────────────────────
  chk("reembolsos_disputas_sin_aplicar", "confirmada", "-",
    "Avisos Stripe de reembolso o disputa fallidos o atascados más de una hora. Sin importe ni id.",
    EVENTO_REEMBOLSO("(e.outcome = 'failed' OR (e.outcome = 'processing' AND e.received_at < (UNIX_TIMESTAMP() - 3600) * 1000))")),
  chk("reembolsos_disputas_ignorados", "posible", "-",
    "Avisos Stripe de reembolso o disputa descartados (ignored o isolated). Incluye cobros ajenos a la plataforma; un reembolso anterior a que el cobro constara también se descarta.",
    EVENTO_REEMBOLSO("e.outcome IN ('ignored','isolated')")),
  chk("reembolso_o_disputa_marcada_en_pedido_pagado", "posible", "reservations",
    "Pedidos aún pagados con marca de reembolso total o disputa abierta o perdida de Stripe (pendiente de decisión: abono, anulación).",
    reserva("r.status = 'paid' AND (r.changes_log LIKE '%stripe_refund_full%' OR r.changes_log LIKE '%stripe_dispute_lost%' OR (r.changes_log LIKE '%stripe_dispute_opened%' AND r.changes_log NOT LIKE '%stripe_dispute_won%'))")),
  chk("anulaciones_con_devolucion_pendiente", "posible", "cancellation_requests",
    "Solicitudes de anulación con devolución pendiente o incidencia económica.",
    `SELECT cr.id AS id, cr.created_at AS fecha, ${CENT("COALESCE(cr.resolved_amount, cr.refundable_amount, cr.original_amount, 0)")} AS importe_cent, 'anulacion' AS circuito FROM cancellation_requests cr WHERE cr.financial_status IN ('pendiente_devolucion','incidencia_economica')`),
  chk("devoluciones_sin_apunte", "posible", "cancellation_requests",
    "Solicitudes marcadas como devueltas económicamente sin apunte de reembolso en su reserva. Falsos positivos: solicitudes no enlazadas a una reserva.",
    `SELECT cr.id AS id, cr.created_at AS fecha, ${CENT("COALESCE(cr.resolved_amount, cr.refundable_amount, cr.original_amount, 0)")} AS importe_cent, 'anulacion' AS circuito FROM cancellation_requests cr WHERE cr.financial_status = 'devuelta_economicamente' AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationId_tx = cr.linked_reservation_id AND (t.type = 'reembolso' OR t.status = 'reembolsado'))`),
  // ── Operaciones sin contabilizar (el TPV tiene las suyas arriba) ───────────
  chk("reservas_pagadas_sin_apunte", "posible", "reservations",
    "Reservas pagadas fuera del TPV sin apunte por reserva, presupuesto ni referencia. Falsos positivos: ventas delegadas o de partner que cobra un tercero y datos importados. Sin cupones canjeados.",
    reserva("r.status = 'paid' AND r.amount_paid > 0 AND COALESCE(r.channel, '') <> 'TPV_FISICO' AND COALESCE(r.origin_source, '') <> 'coupon_redemption' AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationId_tx = r.id) AND NOT EXISTS (SELECT 1 FROM transactions t WHERE r.quote_id IS NOT NULL AND t.quoteId = r.quote_id) AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationRef = r.merchant_order)")),
  chk("restaurante_pagado_sin_apunte", "confirmada", "restaurant_bookings",
    "Depósitos de restaurante cobrados en línea sin apunte contable.",
    `SELECT b.id AS id, b.paidAt AS fecha, ${CENT("b.depositAmount")} AS importe_cent, 'restaurante' AS circuito FROM restaurant_bookings b WHERE b.paymentStatus = 'paid' AND b.merchantOrder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationRef = b.merchantOrder)`),
  // ── REAV ───────────────────────────────────────────────────────────────────
  chk("tpv_reav_sin_expediente", "confirmada", "tpv_sales",
    "Ventas TPV pagadas con líneas REAV sin expediente. Importe = total de la venta.",
    pagada("EXISTS (SELECT 1 FROM tpv_sale_items it WHERE it.saleId = s.id AND it.fiscalRegime_tsi = 'reav') AND NOT EXISTS (SELECT 1 FROM reav_expedients x WHERE x.tpvSaleId = s.id OR (s.reservationId > 0 AND x.reservationId = s.reservationId))")),
  chk("presupuestos_reav_sin_expediente", "posible", "quotes",
    "Presupuestos cobrados con líneas REAV sin expediente por presupuesto, reserva ni factura. Importe = total del presupuesto.",
    `SELECT q.id AS id, q.paidAt AS fecha, ${CENT("q.total")} AS importe_cent, 'presupuesto' AS circuito FROM quotes q WHERE q.paidAt IS NOT NULL AND JSON_SEARCH(q.items, 'one', 'reav', NULL, '$[*].fiscalRegime') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reav_expedients x WHERE x.quoteId = q.id) AND NOT EXISTS (SELECT 1 FROM reservations r JOIN reav_expedients x ON x.reservationId = r.id WHERE r.quote_id = q.id) AND NOT EXISTS (SELECT 1 FROM invoices i JOIN reav_expedients x ON x.invoiceId = i.id WHERE i.quoteId = q.id)`),
  chk("reav_sin_documentacion", "posible", "reav_expedients",
    "Expedientes REAV no anulados que siguen pendientes de documentación más de 30 días después del servicio.",
    `SELECT x.id AS id, x.createdAt AS fecha, ${CENT("COALESCE(x.saleAmountTotal, 0)")} AS importe_cent, COALESCE(x.channel, 'manual') AS circuito FROM reav_expedients x WHERE x.fiscalStatus = 'pendiente_documentacion' AND x.operativeStatus <> 'anulado' AND x.serviceDate < DATE_FORMAT(DATE_SUB(NOW(), INTERVAL 30 DAY), '%Y-%m-%d')`),
  // ── Facturas sin PDF ───────────────────────────────────────────────────────
  chk("facturas_sin_pdf", "posible", "invoices",
    "Facturas no anuladas sin PDF guardado (excluidas las del TPV). Algunas se sirven como vista previa generada al momento.",
    `SELECT i.id AS id, i.issuedAt AS fecha, ${CENT("i.total")} AS importe_cent, CASE WHEN i.quoteId IS NOT NULL THEN 'presupuesto' WHEN i.reservationId IS NOT NULL THEN 'reserva' ELSE 'sin_origen' END AS circuito FROM invoices i WHERE COALESCE(i.pdfUrl, '') = '' AND i.status <> 'anulada' AND NOT EXISTS (SELECT 1 FROM tpv_sales s WHERE s.invoiceId = i.id)`),
  chk("facturas_tpv_sin_pdf", "legitima", "invoices",
    "Facturas del TPV sin PDF guardado: por diseño se sirven como vista previa. Informativo.",
    `SELECT i.id AS id, i.issuedAt AS fecha, ${CENT("i.total")} AS importe_cent, 'tpv' AS circuito FROM invoices i WHERE COALESCE(i.pdfUrl, '') = '' AND i.status <> 'anulada' AND EXISTS (SELECT 1 FROM tpv_sales s WHERE s.invoiceId = i.id)`),
  // ── Correos marcados como enviados ─────────────────────────────────────────
  chk("correo_marcado_enviado_solo_fallido", "confirmada", "reservations",
    "Reservas con confirmación marcada como enviada cuyo registro solo tiene fallos u omisiones y sin envío equivalente en la bandeja de salida.",
    correo(`${LOG("IN ('failed','skipped')")} AND NOT ${LOG("= 'sent'")} AND NOT ${EN_BANDEJA}`)),
  chk("correo_marcado_enviado_sin_evidencia", "posible", "reservations",
    "Reservas con confirmación marcada como enviada sin ningún registro en email_comm_log ni envío en mail_outbox en los dos días. Solo desde que existe email_comm_log. Falsos positivos: canales que envían sin registrar (no se incluye el TPV).",
    correo(`NOT ${LOG("IN ('sent','failed','skipped')")} AND NOT ${EN_BANDEJA}`)),
];

const EN_PERIODO = `fecha >= '${PERIODO.desde}' AND fecha < DATE_ADD('${PERIODO.hasta}', INTERVAL 1 DAY)`;

export async function diagnosticarEmpresa(conn: Conexion): Promise<Resultado[]> {
  await abrirSoloLectura(conn);
  const out: Resultado[] = [];
  try {
    // Fechas en UTC, sea cual sea la zona del servidor
    await conn.query("SET SESSION time_zone = '+00:00'");
    for (const c of COMPROBACIONES) {
      const vacio = { nombre: c.nombre, clasificacion: c.clasificacion, circuitos: {}, importe_cent: 0, periodo: { total: 0, importe_cent: 0 }, primera: null, ultima: null, ids: [] as number[] };
      try {
        const filas = (await select(conn, `SELECT circuito, COUNT(*) AS n, SUM(importe_cent) AS importe, SUM(${EN_PERIODO}) AS n_p, SUM(IF(${EN_PERIODO}, importe_cent, 0)) AS importe_p, DATE_FORMAT(MIN(fecha), '%Y-%m-%d') AS primera, DATE_FORMAT(MAX(fecha), '%Y-%m-%d') AS ultima FROM (${c.sql}) t GROUP BY circuito`)).map(limpiarFila);
        const suma = (k: string) => filas.reduce((n, f) => n + Number(f[k] ?? 0), 0);
        const fechas = (k: string) => filas.map((f) => f[k]).filter((v): v is string => typeof v === "string").sort();
        const total = suma("n");
        const ids = total ? await select(conn, `SELECT id FROM (${c.sql}) t WHERE id IS NOT NULL ORDER BY (${EN_PERIODO}) DESC, fecha DESC, id DESC LIMIT ${MAX_IDS}`) : [];
        out.push({
          ...vacio, total,
          importe_cent: suma("importe"),
          periodo: { total: suma("n_p"), importe_cent: suma("importe_p") },
          primera: fechas("primera")[0] ?? null, ultima: fechas("ultima").pop() ?? null,
          circuitos: Object.fromEntries(filas.map((f) => [String(f.circuito), { total: Number(f.n), importe_eur: eur(Number(f.importe ?? 0)), periodo: Number(f.n_p ?? 0) }])),
          ids: ids.map((r) => Number(r.id)),
        });
      } catch (e) {
        out.push({ ...vacio, total: null, noEjecutada: motivo(e) });
      }
    }
  } finally {
    await conn.query("ROLLBACK").catch(() => undefined);
  }
  return out;
}

export interface DiagnosticoDeps extends ConciliacionDeps {
  /** Inventario que vive fuera de la base de la empresa (CRM y registro de la plataforma). */
  plataforma?(tenantId: string): Promise<LineaInventario[]>;
}

const ORDEN = "diagnostico-economico";
const RETIRADAS = ["provisioning", "archived", "deleting", "deleted"];
const AUSENTE = ["sin tabla", "columna ausente"];

/** Empresa por empresa, una conexión cada vez. `ok` es falso si alguna empresa o comprobación falló (no por los hallazgos). */
export async function diagnosticoEconomico(d: DiagnosticoDeps, only?: string[]): Promise<{ ok: boolean }> {
  let revisadas = 0;
  const conHallazgos: string[] = [];
  const fallidas: string[] = [];
  const todas = await d.empresas();
  d.out({ orden: ORDEN, periodo: PERIODO, zona: "UTC", comprobaciones: COMPROBACIONES.length });
  for (const c of COMPROBACIONES) d.out({ orden: ORDEN, catalogo: c.nombre, clasificacion: c.clasificacion, ids: c.ids, descripcion: c.descripcion });
  for (const t of todas) {
    if (only && !only.includes(t.id)) continue;
    if (RETIRADAS.includes(t.status)) continue;
    let conn: (Conexion & { end(): Promise<unknown> }) | null = null;
    try {
      const dsn = await d.dsn(t.id);
      if (!dsn) throw Object.assign(new Error(), { code: "SIN_BASE_ACTIVA" });
      conn = await d.conectar(dsn);
      const res = await diagnosticarEmpresa(conn);
      const inventario = await inventarioEmpresa(conn);
      if (d.plataforma) inventario.push(...(await d.plataforma(t.id)));
      revisadas++;
      const hallazgos = res.filter((r) => r.total);
      const noEjecutadas = res.filter((r) => r.noEjecutada);
      d.out({ orden: ORDEN, tenant: t.id, estado: t.status, ejecutadas: res.length - noEjecutadas.length, conHallazgos: hallazgos.length, noEjecutadas: Object.fromEntries(noEjecutadas.map((r) => [r.nombre, r.noEjecutada])) });
      // Una línea por comprobación con hallazgos (las ejecutadas que no salen están a cero)
      for (const r of hallazgos) {
        d.out({ orden: ORDEN, tenant: t.id, comprobacion: r.nombre, clasificacion: r.clasificacion, total: r.total, importe_eur: eur(r.importe_cent), periodo: { total: r.periodo.total, importe_eur: eur(r.periodo.importe_cent) }, primera: r.primera, ultima: r.ultima, circuitos: r.circuitos, ids: r.ids });
      }
      for (const i of inventario) d.out({ orden: ORDEN, tenant: t.id, ...i });
      if (hallazgos.some((r) => r.clasificacion !== "legitima")) conHallazgos.push(t.id);
      const errores = [...noEjecutadas.map((r) => r.noEjecutada!), ...inventario.flatMap((i) => (i.noEjecutada ? [i.noEjecutada] : []))];
      if (errores.some((e) => !AUSENTE.includes(e))) fallidas.push(t.id);
    } catch (e) {
      fallidas.push(t.id);
      d.out({ orden: ORDEN, tenant: t.id, error: codigoError(e) });
    } finally {
      await conn?.end().catch(() => undefined);
    }
  }
  const desconocidas = only?.filter((id) => !todas.some((t) => t.id === id)).length ?? 0;
  d.out({ orden: ORDEN, resumen: true, revisadas, conHallazgos, fallidas, desconocidas });
  return { ok: !fallidas.length && !desconocidas && revisadas > 0 };
}
