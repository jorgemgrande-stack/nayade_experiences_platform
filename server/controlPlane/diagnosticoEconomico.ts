/**
 * Diagnóstico económico de UNA empresa (SOLO LECTURA). Orden `diagnostico-economico` de restore-drill, hermana de
 * `conciliacion-pagos` (conciliacionPagos.ts) y con sus mismas garantías: sesión y transacción MySQL de solo lectura, solo
 * SELECT, y en la salida (registro de GitHub Actions) solo recuentos, importes, fechas e ids numéricos internos (máximo
 * MAX_IDS por hallazgo). Nunca nombres, correos, teléfonos, referencias ni textos de error del servidor.
 *
 * Cada comprobación da total e importe de TODO el histórico y de la ventana PERIODO (fechas en UTC). La `descripcion` dice la
 * regla y sus fuentes conocidas de falsos positivos; se imprime una vez al principio. No repara nada.
 */
import { abrirSoloLectura, codigoError, limpiarFila, motivo, select, type Conexion, type ConciliacionDeps } from "./conciliacionPagos";

export const MAX_IDS = 20;
/** Ventana pedida por Dirección, ambos días incluidos (UTC). */
export const PERIODO = { desde: "2026-03-30", hasta: "2026-11-01" } as const;

export interface ComprobacionEconomica {
  nombre: string;
  /** Qué son los ids que devuelve. */
  ids: string;
  descripcion: string;
  /** SELECT con una fila por hallazgo: `id`, `fecha` (DATETIME) e `importe_cent`. */
  sql: string;
}

export interface Resultado {
  nombre: string;
  total: number | null;
  importe_cent: number;
  periodo: { total: number; importe_cent: number };
  primera: string | null;
  ultima: string | null;
  /** Primero los de la ventana, y dentro, los más recientes. */
  ids: number[];
  noEjecutada?: string;
}

const MS = (col: string) => `FROM_UNIXTIME((${col}) DIV 1000)`;
const CENT = (col: string) => `CAST(ROUND((${col}) * 100) AS SIGNED)`;
const VENTA_FECHA = MS("COALESCE(s.paidAt, s.createdAt)");
const RESERVA_FECHA = MS("COALESCE(r.paid_at, r.created_at)");
/** Factura que cuenta como cobro vigente (ni abono ni anulada o abonada). */
const VIGENTE = (a: string) => `${a}.invoiceType <> 'abono' AND ${a}.status NOT IN ('anulada','abonada')`;
/** Abonado (parcialmente) de una factura, en euros y en positivo. */
const ABONADO = "COALESCE((SELECT SUM(ABS(c.total)) FROM invoices c WHERE c.creditNoteForId = i.id AND c.invoiceType = 'abono' AND c.status <> 'anulada'), 0)";
const NETO = `${CENT(`i.total - ${ABONADO}`)}`;

const venta = (where: string, importe = CENT("s.total")) => `SELECT s.id AS id, ${VENTA_FECHA} AS fecha, ${importe} AS importe_cent FROM tpv_sales s WHERE ${where}`;
const pagada = (where: string) => venta(`s.status_ts = 'paid' AND ${where}`);
const factura = (where: string, join = "") => `SELECT i.id AS id, i.issuedAt AS fecha, ${NETO} AS importe_cent FROM invoices i ${join} WHERE ${VIGENTE("i")} AND ${NETO} > 0 AND ${where}`;
/** Sin plan de pagos ni pagos pendientes: con ellos, varias facturas de la misma operación son legítimas. */
const sinPlan = (quoteId: string) =>
  `NOT EXISTS (SELECT 1 FROM quotes qp WHERE qp.id = ${quoteId} AND qp.payment_plan_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM payment_installments pi WHERE pi.quote_id = ${quoteId}) AND NOT EXISTS (SELECT 1 FROM pending_payments pp WHERE pp.quote_id = ${quoteId})`;
const SIN_APUNTE_VENTA = "NOT EXISTS (SELECT 1 FROM transactions t WHERE t.tpvSaleId = s.id) AND NOT EXISTS (SELECT 1 FROM transactions t WHERE s.reservationId > 0 AND t.reservationId_tx = s.reservationId)";
const COBRADO_VENTA = "COALESCE((SELECT SUM(p.amount_tsp) FROM tpv_sale_payments p WHERE p.saleId = s.id AND p.status_tsp = 'completed'), 0)";

export const COMPROBACIONES: ComprobacionEconomica[] = [
  // ── TPV ────────────────────────────────────────────────────────────────────
  { nombre: "tpv_pagadas_sin_reservation_id", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas con reservationId vacío. El cobro actual siempre crea la reserva; antes del 01/11/2026 su fallo se tragaba. Falsos positivos: ventas sembradas o importadas sin pasar por el cobro.",
    sql: pagada("s.reservationId IS NULL") },
  { nombre: "tpv_pagadas_sin_reserva_vinculada", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas sin reserva existente: reservationId vacío, 0 o de una reserva que ya no está. Incluye las de la comprobación anterior (no sumar ambas).",
    sql: pagada("NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = s.reservationId)") },
  { nombre: "tpv_pagadas_reserva_sin_booking", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas con reserva pero sin operación en bookings. Falsos positivos: ventas anteriores al 30/03/2026, cuando el TPV aún no creaba la operación.",
    sql: pagada("EXISTS (SELECT 1 FROM reservations r WHERE r.id = s.reservationId) AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.reservationId = s.reservationId)") },
  { nombre: "tpv_pagadas_sin_apunte", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas sin apunte contable ni por venta ni por reserva. Puede existir un apunte con reserva 0 (ver apuntes_reserva_cero) que no se puede atribuir a su venta.",
    sql: pagada(SIN_APUNTE_VENTA) },
  { nombre: "tpv_apunte_importe_distinto", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas cuyos ingresos apuntados a la venta no suman su total (incluye apuntes duplicados). Importe = diferencia absoluta. Falsos positivos: apuntes corregidos a mano.",
    sql: `SELECT s.id AS id, ${VENTA_FECHA} AS fecha, ABS(${CENT("s.total")} - ${CENT("x.suma")}) AS importe_cent FROM tpv_sales s JOIN (SELECT tpvSaleId, SUM(amount) AS suma FROM transactions WHERE tpvSaleId IS NOT NULL AND type = 'ingreso' GROUP BY tpvSaleId) x ON x.tpvSaleId = s.id WHERE s.status_ts = 'paid' AND ABS(x.suma - s.total) > 0.01` },
  { nombre: "tpv_pagadas_cobros_no_cuadran", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas cuyos cobros completados no suman su total. Importe = diferencia absoluta. Falsos positivos: ventas sembradas sin líneas de cobro.",
    sql: `SELECT s.id AS id, ${VENTA_FECHA} AS fecha, ABS(${CENT("s.total")} - ${CENT(COBRADO_VENTA)}) AS importe_cent FROM tpv_sales s WHERE s.status_ts = 'paid' AND ABS(${COBRADO_VENTA} - s.total) > 0.01` },
  { nombre: "tpv_pendientes_con_cobros", ids: "tpv_sales",
    descripcion: "Ventas TPV que siguen pendientes pese a tener cobros completados (cobro a medias anterior a la venta atómica del 01/11/2026). Importe = total de la venta.",
    sql: venta("s.status_ts = 'pending' AND EXISTS (SELECT 1 FROM tpv_sale_payments p WHERE p.saleId = s.id AND p.status_tsp = 'completed')") },
  { nombre: "tpv_anuladas_con_ingreso_vigente", ids: "tpv_sales",
    descripcion: "Ventas TPV anuladas o devueltas que conservan un ingreso completado y confirmado. Falsos positivos: anulaciones hechas editando la venta sin devolver el dinero.",
    sql: venta("s.status_ts IN ('cancelled','refunded') AND EXISTS (SELECT 1 FROM transactions t WHERE t.tpvSaleId = s.id AND t.type = 'ingreso' AND t.status = 'completado' AND t.operationStatus = 'confirmada')") },
  { nombre: "tpv_factura_enlazada_inexistente", ids: "tpv_sales",
    descripcion: "Ventas TPV pagadas que apuntan a una factura que no existe.",
    sql: pagada("s.invoiceId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.id = s.invoiceId)") },
  { nombre: "tpv_venta_no_registrada", ids: "tpv_sales",
    descripcion: "Ventas marcadas [VENTA NO REGISTRADA] (marca existente desde el 01/11/2026: antes no se marcaban). La venta se deshizo entera; el dinero pudo cobrarse o no en el datáfono o el cajón: revisar con la caja.",
    sql: venta("LOCATE('[VENTA NO REGISTRADA]', s.notes) > 0") },
  // ── Reserva 0 ──────────────────────────────────────────────────────────────
  { nombre: "bookings_reserva_cero", ids: "bookings",
    descripcion: "Operaciones con reservationId = 0 (venta TPV sin reserva). Es un mínimo: la primera fila absorbe las siguientes, que no llegan a crearse.",
    sql: `SELECT b.id AS id, b.createdAt AS fecha, ${CENT("b.totalAmount")} AS importe_cent FROM bookings b WHERE b.reservationId = 0` },
  { nombre: "apuntes_reserva_cero", ids: "transactions",
    descripcion: "Apuntes con reserva 0. Es un mínimo (idempotencia por reserva). Puede duplicar el ingreso ya apuntado por la venta TPV de origen: no sumar a las ventas.",
    sql: `SELECT t.id AS id, t.createdAt AS fecha, ${CENT("t.amount")} AS importe_cent FROM transactions t WHERE t.reservationId_tx = 0` },
  { nombre: "estado_operativo_reserva_cero", ids: "reservation_operational",
    descripcion: "Filas de reservation_operational con reserva 0. No llevan importe; como mucho hay una (reserva única).",
    sql: "SELECT o.id AS id, o.created_at AS fecha, 0 AS importe_cent FROM reservation_operational o WHERE o.reservation_id = 0" },
  // ── Facturas huérfanas ─────────────────────────────────────────────────────
  { nombre: "facturas_reserva_inexistente", ids: "invoices",
    descripcion: "Facturas vigentes (neto de abonos) de una reserva que no existe.",
    sql: factura("i.reservationId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = i.reservationId)") },
  { nombre: "facturas_presupuesto_inexistente", ids: "invoices",
    descripcion: "Facturas vigentes de un presupuesto que no existe.",
    sql: factura("i.quoteId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.id = i.quoteId)") },
  { nombre: "facturas_reserva_anulada", ids: "invoices",
    descripcion: "Facturas vigentes (neto de abonos) de una reserva anulada. Falsos positivos: anulaciones sin devolución (el dinero se retiene) y abonos parciales por penalización.",
    sql: factura("(r.status = 'cancelled' OR r.status_reservation = 'ANULADA')", "JOIN reservations r ON r.id = i.reservationId") },
  { nombre: "facturas_presupuesto_descartado", ids: "invoices",
    descripcion: "Facturas vigentes de un presupuesto rechazado, perdido o expirado. Falsos positivos: estado cambiado a mano tras cobrar.",
    sql: factura("q.status IN ('rechazado','perdido','expirado')", "JOIN quotes q ON q.id = i.quoteId") },
  { nombre: "facturas_venta_tpv_anulada", ids: "invoices",
    descripcion: "Facturas vigentes de una venta TPV anulada o devuelta (sin abono que la cubra). Falsos positivos: devolución pendiente de rectificar o factura canjeada de nuevo.",
    sql: factura("EXISTS (SELECT 1 FROM tpv_sales s WHERE s.invoiceId = i.id AND s.status_ts IN ('cancelled','refunded')) AND NOT EXISTS (SELECT 1 FROM tpv_sales s2 WHERE s2.invoiceId = i.id AND s2.status_ts = 'paid')") },
  // ── Facturas duplicadas (una fila por factura sobrante: todas menos la primera) ──
  { nombre: "facturas_duplicadas_por_reserva", ids: "invoices",
    descripcion: "Facturas vigentes de más para una misma reserva sin plan de pagos. Importe = las sobrantes. Falsos positivos: facturas complementarias (suplementos, folio de hotel).",
    sql: factura(`i.reservationId > 0 AND EXISTS (SELECT 1 FROM invoices a WHERE a.reservationId = i.reservationId AND a.id < i.id AND ${VIGENTE("a")}) AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.id = i.reservationId AND r.quote_id IS NOT NULL AND NOT (${sinPlan("r.quote_id")}))`) },
  { nombre: "facturas_duplicadas_por_presupuesto", ids: "invoices",
    descripcion: "Facturas vigentes de más para un mismo presupuesto sin plan de pagos. Se solapa con la de reserva (no sumar ambas). Falsos positivos: facturación parcial hecha a mano.",
    sql: factura(`i.quoteId IS NOT NULL AND EXISTS (SELECT 1 FROM invoices a WHERE a.quoteId = i.quoteId AND a.id < i.id AND ${VIGENTE("a")}) AND ${sinPlan("i.quoteId")}`) },
  // ── Cobrado sin apunte (fuera del TPV y de la compra directa, que ya cubre conciliacion-pagos) ──
  { nombre: "reservas_pagadas_sin_apunte", ids: "reservations",
    descripcion: "Reservas pagadas de CRM, teléfono, ticketing, partner, etc. sin apunte por reserva, presupuesto ni referencia. Falsos positivos: ventas delegadas o de partner que cobra un tercero y datos importados. Sin cupones canjeados.",
    sql: `SELECT r.id AS id, ${RESERVA_FECHA} AS fecha, r.amount_paid AS importe_cent FROM reservations r WHERE r.status = 'paid' AND r.amount_paid > 0 AND COALESCE(r.channel, '') <> 'TPV_FISICO' AND NOT (COALESCE(r.channel, '') = 'ONLINE_DIRECTO' AND r.quote_id IS NULL) AND COALESCE(r.origin_source, '') <> 'coupon_redemption' AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationId_tx = r.id) AND NOT EXISTS (SELECT 1 FROM transactions t WHERE r.quote_id IS NOT NULL AND t.quoteId = r.quote_id) AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationRef = r.merchant_order)` },
];

const EN_PERIODO = `fecha >= '${PERIODO.desde}' AND fecha < DATE_ADD('${PERIODO.hasta}', INTERVAL 1 DAY)`;

export async function diagnosticarEmpresa(conn: Conexion): Promise<Resultado[]> {
  await abrirSoloLectura(conn);
  const out: Resultado[] = [];
  try {
    // Fechas en UTC, sea cual sea la zona del servidor
    await conn.query("SET SESSION time_zone = '+00:00'");
    for (const c of COMPROBACIONES) {
      const vacio = { nombre: c.nombre, importe_cent: 0, periodo: { total: 0, importe_cent: 0 }, primera: null, ultima: null, ids: [] as number[] };
      try {
        const [a] = await select(conn, `SELECT COUNT(*) AS n, SUM(importe_cent) AS importe, SUM(${EN_PERIODO}) AS n_p, SUM(IF(${EN_PERIODO}, importe_cent, 0)) AS importe_p, DATE_FORMAT(MIN(fecha), '%Y-%m-%d') AS primera, DATE_FORMAT(MAX(fecha), '%Y-%m-%d') AS ultima FROM (${c.sql}) t`);
        const total = Number(a?.n ?? 0);
        const ids = total ? await select(conn, `SELECT id FROM (${c.sql}) t ORDER BY (${EN_PERIODO}) DESC, fecha DESC, id DESC LIMIT ${MAX_IDS}`) : [];
        const f = limpiarFila({ primera: a?.primera, ultima: a?.ultima });
        out.push({
          ...vacio, total,
          importe_cent: Number(a?.importe ?? 0),
          periodo: { total: Number(a?.n_p ?? 0), importe_cent: Number(a?.importe_p ?? 0) },
          primera: f.primera as string | null, ultima: f.ultima as string | null,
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

const ORDEN = "diagnostico-economico";
const RETIRADAS = ["provisioning", "archived", "deleting", "deleted"];
const AUSENTE = ["sin tabla", "columna ausente"];
const eur = (cent: number) => Math.round(cent) / 100;

/** Empresa por empresa, una conexión cada vez. `ok` es falso si alguna empresa o comprobación falló (no por los hallazgos). */
export async function diagnosticoEconomico(d: ConciliacionDeps, only?: string[]): Promise<{ ok: boolean }> {
  let revisadas = 0;
  const conHallazgos: string[] = [];
  const fallidas: string[] = [];
  const todas = await d.empresas();
  d.out({ orden: ORDEN, periodo: PERIODO, zona: "UTC", comprobaciones: COMPROBACIONES.length });
  for (const c of COMPROBACIONES) d.out({ orden: ORDEN, catalogo: c.nombre, ids: c.ids, descripcion: c.descripcion });
  for (const t of todas) {
    if (only && !only.includes(t.id)) continue;
    if (RETIRADAS.includes(t.status)) continue;
    let conn: (Conexion & { end(): Promise<unknown> }) | null = null;
    try {
      const dsn = await d.dsn(t.id);
      if (!dsn) throw Object.assign(new Error(), { code: "SIN_BASE_ACTIVA" });
      conn = await d.conectar(dsn);
      const res = await diagnosticarEmpresa(conn);
      revisadas++;
      const hallazgos = res.filter((r) => r.total);
      const noEjecutadas = res.filter((r) => r.noEjecutada);
      d.out({ orden: ORDEN, tenant: t.id, estado: t.status, ejecutadas: res.length - noEjecutadas.length, conHallazgos: hallazgos.length, noEjecutadas: Object.fromEntries(noEjecutadas.map((r) => [r.nombre, r.noEjecutada])) });
      // Una línea por comprobación con hallazgos (las ejecutadas que no salen están a cero)
      for (const r of hallazgos) {
        d.out({ orden: ORDEN, tenant: t.id, comprobacion: r.nombre, total: r.total, importe_eur: eur(r.importe_cent), periodo: { total: r.periodo.total, importe_eur: eur(r.periodo.importe_cent) }, primera: r.primera, ultima: r.ultima, ids: r.ids });
      }
      if (hallazgos.length) conHallazgos.push(t.id);
      if (noEjecutadas.some((r) => !AUSENTE.includes(r.noEjecutada!))) fallidas.push(t.id);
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
