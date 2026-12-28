/**
 * Conciliación de pagos de UNA empresa (SOLO LECTURA). La ejecuta la orden `conciliacion-pagos` de restore-drill dentro de la
 * red privada de Railway, empresa por empresa y con una sola conexión. Cubre Stripe Connect (payment_events,
 * payment_checkouts), tienda, Redsys (reservas y restaurante), presupuestos, cuotas y aportaciones.
 *
 * Garantías:
 *  - sesión y transacción MySQL de SOLO LECTURA (una escritura la rechaza el servidor) y, además, solo se envían SELECT;
 *  - la salida va al registro de GitHub Actions: solo ids numéricos internos, fechas, importes, estados y recuentos. Nunca
 *    nombres, correos, teléfonos, referencias de pedido, identificadores de Stripe ni textos de error del servidor;
 *  - consultas acotadas (muestra con LIMIT y tiempo máximo por consulta); si falta una tabla o columna, la comprobación
 *    figura como no ejecutada.
 *
 * No repara nada. Los sufijos `_cent` son céntimos; `_eur`, euros; `_ms`, milisegundos desde 1970 (se muestran en ISO).
 */

/** La parte de una conexión mysql2/promise que se usa (una sola conexión, no un pool: la sesión de solo lectura es suya). */
export interface Conexion {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export const MUESTRA_MAXIMA = 50;
export const ANTIGUEDAD_MINUTOS = 15;
const TIEMPO_MAXIMO_MS = 15_000;

export interface Comprobacion {
  nombre: string;
  total: number | null;
  muestra: Array<Record<string, unknown>>;
  /** Por qué no se ejecutó: «sin tabla», «columna ausente» o el código de error de MySQL (nunca su mensaje). */
  noEjecutada?: string;
}

/** Código de un error, sin su mensaje (los mensajes de MySQL llevan servidores, usuarios y valores de filas). */
export function codigoError(e: unknown): string {
  const code = (e as { code?: unknown })?.code;
  return typeof code === "string" && /^[A-Z0-9_]{1,60}$/.test(code) ? code : "ERROR";
}

export const motivo = (e: unknown) => {
  const c = codigoError(e);
  return c === "ER_NO_SUCH_TABLE" ? "sin tabla" : c === "ER_BAD_FIELD_ERROR" ? "columna ausente" : c;
};

/** Última barrera de la salida: números, fechas y cadenas cortas sin espacios ni «@»; lo demás se omite. */
export function limpiarFila(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (v == null || typeof v === "number" || typeof v === "bigint") out[k] = v == null ? null : Number(v);
    else if (v instanceof Date) out[k] = Number.isNaN(v.getTime()) ? null : v.toISOString();
    else if (typeof v === "string" && /^[A-Za-z0-9_.,-]{0,1100}$/.test(v)) out[k] = v;
    else out[k] = "[omitido]";
    if (k.endsWith("_ms") && out[k] != null) {
      const ms = Number(out[k]);
      out[k] = Number.isFinite(ms) && Math.abs(ms) < 8e15 ? new Date(ms).toISOString() : null;
    }
  }
  return out;
}

interface Consulta {
  nombre: string;
  sql: string;
  orden: string;
  params?: unknown[];
}

/** Facturas que cuentan como cobro vigente (ni abonos ni anuladas o abonadas). */
const VIGENTE = (a: string) => `(${a}.invoiceType IS NULL OR ${a}.invoiceType <> 'abono') AND ${a}.status NOT IN ('anulada','abonada')`;

export function consultas(now: number): Consulta[] {
  const antes = now - ANTIGUEDAD_MINUTOS * 60_000;
  const viejaSesion = now - 25 * 3_600_000;
  const TS = `(NOW() - INTERVAL ${ANTIGUEDAD_MINUTOS} MINUTE)`;
  /** Reservas de compra directa (tienda y web, sin presupuesto) ya pagadas hace rato. */
  const directaPagada = "r.status = 'paid' AND r.channel = 'ONLINE_DIRECTO' AND r.quote_id IS NULL AND r.amount_paid > 0 AND COALESCE(r.paid_at, r.created_at) < ?";
  /** Cobrado y facturado por pedido de compra directa. El pedido no sale: solo los ids de sus reservas. */
  const pedidoYFacturas = `FROM (
      SELECT merchant_order, COUNT(*) AS lineas, SUM(amount_paid) AS cobrado_cent, GROUP_CONCAT(id ORDER BY id) AS reservas
      FROM reservations WHERE channel = 'ONLINE_DIRECTO' AND quote_id IS NULL AND status = 'paid' GROUP BY merchant_order
    ) p JOIN (
      SELECT r.merchant_order, COUNT(*) AS facturas, ROUND(SUM(i.total) * 100) AS facturado_cent, GROUP_CONCAT(i.id ORDER BY i.id) AS factura_ids,
             MIN(i.issuedAt) AS primera, MAX(i.issuedAt) AS ultima
      FROM invoices i JOIN reservations r ON r.id = i.reservationId
      WHERE r.channel = 'ONLINE_DIRECTO' AND r.quote_id IS NULL AND ${VIGENTE("i")} GROUP BY r.merchant_order
    ) f ON f.merchant_order = p.merchant_order`;
  const pedidoCols = "SELECT p.reservas, p.lineas, p.cobrado_cent, f.facturas, f.facturado_cent, f.factura_ids, f.primera, f.ultima";
  const sinPlan = (q: string) =>
    `${q}.payment_plan_id IS NULL AND NOT EXISTS (SELECT 1 FROM payment_installments pi WHERE pi.quote_id = ${q}.id) AND NOT EXISTS (SELECT 1 FROM pending_payments pp WHERE pp.quote_id = ${q}.id)`;

  return [
    // ── Stripe Connect: eventos ──────────────────────────────────────────────
    { nombre: "eventos_processing_antiguos", orden: "recibido_ms", params: [antes],
      sql: "SELECT mode AS modo, type AS tipo, received_at AS recibido_ms FROM payment_events WHERE outcome = 'processing' AND received_at < ?" },
    { nombre: "eventos_sin_aplicar", orden: "recibido_ms",
      sql: "SELECT mode AS modo, type AS tipo, outcome AS resultado, received_at AS recibido_ms FROM payment_events WHERE outcome IN ('failed','amount_mismatch','duplicate_payment')" },
    // ── Cobro confirmado y no aplicado ───────────────────────────────────────
    { nombre: "checkout_presupuesto_sin_aplicar", orden: "pagado_ms", params: [antes],
      sql: "SELECT c.mode AS modo, c.quote_id AS presupuesto_id, q.status AS estado, c.amount_cents AS importe_cent, c.paid_at AS pagado_ms FROM payment_checkouts c LEFT JOIN quotes q ON q.id = c.quote_id WHERE c.kind = 'quote' AND c.status = 'paid' AND c.paid_at < ? AND (q.id IS NULL OR q.paidAt IS NULL)" },
    { nombre: "checkout_pedido_sin_aplicar", orden: "pagado_ms", params: [antes],
      sql: "SELECT c.mode AS modo, c.amount_cents AS importe_cent, c.paid_at AS pagado_ms, GROUP_CONCAT(r.id ORDER BY r.id) AS reservas, GROUP_CONCAT(r.status ORDER BY r.id) AS estados FROM payment_checkouts c LEFT JOIN reservations r ON r.merchant_order = c.merchant_order WHERE c.kind = 'shop_order' AND c.status = 'paid' AND c.paid_at < ? GROUP BY c.session_id HAVING COALESCE(SUM(r.status = 'paid'), 0) = 0 OR SUM(r.status = 'pending_payment') > 0" },
    { nombre: "checkout_aportacion_sin_aplicar", orden: "pagado_ms", params: [antes],
      sql: "SELECT c.mode AS modo, v.id AS aportacion_id, v.status AS estado, c.amount_cents AS importe_cent, c.paid_at AS pagado_ms FROM payment_checkouts c LEFT JOIN voluntary_contributions v ON v.reference = c.merchant_order WHERE c.kind = 'contribution' AND c.status = 'paid' AND c.paid_at < ? AND (v.id IS NULL OR v.status <> 'paid')" },
    { nombre: "checkout_suscripcion_sin_aplicar", orden: "pagado_ms", params: [antes],
      sql: "SELECT c.mode AS modo, s.id AS suscripcion_id, s.status AS estado, c.amount_cents AS importe_cent, c.paid_at AS pagado_ms FROM payment_checkouts c LEFT JOIN contribution_subscriptions s ON s.reference = c.merchant_order WHERE c.kind = 'contribution_subscription' AND c.status = 'paid' AND c.paid_at < ? AND (s.id IS NULL OR s.status IN ('pending','expired','failed'))" },
    { nombre: "checkout_pendiente_mas_de_25h", orden: "creado_ms", params: [viejaSesion],
      sql: "SELECT mode AS modo, kind AS clase, quote_id AS presupuesto_id, amount_cents AS importe_cent, created_at AS creado_ms FROM payment_checkouts WHERE status = 'pending' AND created_at < ?" },
    { nombre: "redsys_autorizado_sin_aplicar", orden: "reserva_id", params: [antes],
      sql: "SELECT r.id AS reserva_id, r.status AS estado, r.redsys_ds_response AS codigo, r.amount_total AS importe_cent, r.updated_at AS actualizada_ms FROM reservations r WHERE r.redsys_ds_response REGEXP '^00[0-9]{2}$' AND r.status IN ('draft','pending_payment','failed') AND r.updated_at < ?" },
    { nombre: "reserva_pagada_presupuesto_sin_aplicar", orden: "reserva_id", params: [antes],
      sql: "SELECT r.id AS reserva_id, q.id AS presupuesto_id, q.status AS estado, r.amount_paid AS cobrado_cent, r.paid_at AS pagado_ms FROM reservations r JOIN quotes q ON q.id = r.quote_id WHERE r.status = 'paid' AND r.quoteSource = 'presupuesto' AND q.paidAt IS NULL AND q.payment_plan_id IS NULL AND NOT EXISTS (SELECT 1 FROM payment_installments pi WHERE pi.quote_id = q.id) AND COALESCE(r.paid_at, r.created_at) < ?" },
    { nombre: "cuotas_completas_presupuesto_sin_aplicar", orden: "presupuesto_id",
      sql: `SELECT q.id AS presupuesto_id, q.status AS estado, COUNT(*) AS cuotas, SUM(pi.amount_cents) AS cobrado_cent, MAX(pi.paidAt) AS ultimo_pago FROM payment_installments pi JOIN quotes q ON q.id = pi.quote_id WHERE q.paidAt IS NULL AND pi.status <> 'cancelled' GROUP BY q.id HAVING SUM(pi.status <> 'paid') = 0 AND MAX(pi.updatedAt) < ${TS}` },
    { nombre: "restaurante_pagado_sin_confirmar", orden: "reserva_restaurante_id",
      sql: `SELECT id AS reserva_restaurante_id, status AS estado, depositAmount AS importe_eur, paidAt AS pagado FROM restaurant_bookings WHERE paymentStatus = 'paid' AND status = 'pending_payment' AND updatedAt < ${TS}` },
    // ── Operaciones incompletas ──────────────────────────────────────────────
    { nombre: "pedido_pagado_sin_operacion_o_apunte", orden: "reserva_id", params: [antes],
      sql: `SELECT r.id AS reserva_id, r.amount_paid AS cobrado_cent, r.paid_at AS pagado_ms, EXISTS (SELECT 1 FROM bookings b WHERE b.reservationId = r.id) AS con_operacion, EXISTS (SELECT 1 FROM transactions t WHERE t.reservationId_tx = r.id) AS con_apunte FROM reservations r WHERE ${directaPagada} AND (NOT EXISTS (SELECT 1 FROM bookings b WHERE b.reservationId = r.id) OR NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationId_tx = r.id))` },
    { nombre: "restaurante_pagado_sin_apunte", orden: "reserva_restaurante_id",
      sql: `SELECT b.id AS reserva_restaurante_id, b.depositAmount AS importe_eur, b.paidAt AS pagado FROM restaurant_bookings b WHERE b.paymentStatus = 'paid' AND b.merchantOrder IS NOT NULL AND b.paidAt < ${TS} AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.reservationRef = b.merchantOrder)` },
    // ── Facturas duplicadas ──────────────────────────────────────────────────
    { nombre: "facturas_multiples_por_reserva", orden: "reserva_id",
      sql: `SELECT i.reservationId AS reserva_id, COUNT(*) AS facturas, GROUP_CONCAT(i.id ORDER BY i.id) AS factura_ids, SUM(i.total) AS total_eur, MIN(i.quoteId) AS presupuesto_id, MIN(i.issuedAt) AS primera, MAX(i.issuedAt) AS ultima FROM invoices i WHERE i.reservationId IS NOT NULL AND ${VIGENTE("i")} GROUP BY i.reservationId HAVING COUNT(*) > 1` },
    { nombre: "facturas_multiples_por_presupuesto", orden: "presupuesto_id",
      sql: `SELECT i.quoteId AS presupuesto_id, COUNT(*) AS facturas, GROUP_CONCAT(i.id ORDER BY i.id) AS factura_ids, SUM(i.total) AS total_eur, MAX(q.total) AS presupuesto_eur, MAX(q.payment_plan_id IS NOT NULL OR EXISTS (SELECT 1 FROM pending_payments pp WHERE pp.quote_id = q.id)) AS con_plan_o_pagos_pendientes, MIN(i.issuedAt) AS primera, MAX(i.issuedAt) AS ultima FROM invoices i LEFT JOIN quotes q ON q.id = i.quoteId WHERE i.quoteId IS NOT NULL AND ${VIGENTE("i")} GROUP BY i.quoteId HAVING COUNT(*) > 1` },
    { nombre: "facturas_duplicadas_por_pedido", orden: "reservas",
      sql: `${pedidoCols} ${pedidoYFacturas} WHERE f.facturas > 1 AND f.facturado_cent > p.cobrado_cent + p.lineas` },
    // ── Pagado sin factura ───────────────────────────────────────────────────
    { nombre: "pedido_pagado_sin_factura", orden: "reserva_id", params: [antes],
      sql: `SELECT r.id AS reserva_id, r.amount_paid AS cobrado_cent, r.paid_at AS pagado_ms FROM reservations r WHERE ${directaPagada} AND r.invoice_exempt = 0 AND r.invoiceId IS NULL AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.reservationId = r.id)` },
    { nombre: "presupuesto_pagado_sin_factura", orden: "presupuesto_id",
      sql: `SELECT q.id AS presupuesto_id, q.status AS estado, q.total AS total_eur, q.paidAt AS pagado FROM quotes q WHERE q.paidAt < ${TS} AND q.total > 0 AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.quoteId = q.id AND (i.invoiceType IS NULL OR i.invoiceType <> 'abono'))` },
    // ── Descuadres ───────────────────────────────────────────────────────────
    { nombre: "importe_checkout_distinto_del_presupuesto", orden: "presupuesto_id",
      sql: "SELECT c.mode AS modo, q.id AS presupuesto_id, c.amount_cents AS cobrado_cent, q.total AS presupuesto_eur, c.paid_at AS pagado_ms FROM payment_checkouts c JOIN quotes q ON q.id = c.quote_id WHERE c.kind = 'quote' AND c.status = 'paid' AND ROUND(q.total * 100) <> c.amount_cents" },
    { nombre: "importe_factura_distinto_del_presupuesto", orden: "presupuesto_id",
      sql: `SELECT q.id AS presupuesto_id, q.total AS presupuesto_eur, SUM(i.total) AS facturado_eur, COUNT(*) AS facturas, GROUP_CONCAT(i.id ORDER BY i.id) AS factura_ids, q.paidAt AS pagado FROM quotes q JOIN invoices i ON i.quoteId = q.id WHERE q.paidAt IS NOT NULL AND ${VIGENTE("i")} AND ${sinPlan("q")} GROUP BY q.id HAVING ABS(SUM(i.total) - q.total) > 0.01` },
    { nombre: "importe_checkout_distinto_del_pedido", orden: "pagado_ms",
      sql: "SELECT c.mode AS modo, c.amount_cents AS checkout_cent, p.cobrado_cent, p.reservas, c.paid_at AS pagado_ms FROM payment_checkouts c JOIN (SELECT merchant_order, COUNT(*) AS lineas, SUM(amount_paid) AS cobrado_cent, GROUP_CONCAT(id ORDER BY id) AS reservas FROM reservations WHERE status = 'paid' GROUP BY merchant_order) p ON p.merchant_order = c.merchant_order WHERE c.kind = 'shop_order' AND c.status = 'paid' AND ABS(p.cobrado_cent - c.amount_cents) > p.lineas" },
    { nombre: "importe_pedido_distinto_de_facturas", orden: "reservas",
      sql: `${pedidoCols} ${pedidoYFacturas} WHERE ABS(f.facturado_cent - p.cobrado_cent) > p.lineas` },
    { nombre: "importe_checkout_distinto_de_aportacion", orden: "aportacion_id",
      sql: "SELECT c.mode AS modo, v.id AS aportacion_id, c.amount_cents AS cobrado_cent, v.amount_cents AS aportacion_cent, c.paid_at AS pagado_ms FROM payment_checkouts c JOIN voluntary_contributions v ON v.reference = c.merchant_order WHERE c.kind = 'contribution' AND c.status = 'paid' AND v.amount_cents <> c.amount_cents" },
  ];
}

/** Envía una consulta solo si es un SELECT único (segunda barrera además de la sesión de solo lectura). */
export async function select(conn: Conexion, sql: string, params?: unknown[]): Promise<Array<Record<string, unknown>>> {
  if (!/^\s*SELECT\b/i.test(sql) || /;|\bFOR\s+UPDATE\b|\bINTO\s+(OUTFILE|DUMPFILE)\b/i.test(sql)) throw Object.assign(new Error("solo SELECT"), { code: "SOLO_SELECT" });
  const [rows] = (await conn.query(sql, params)) as [Array<Record<string, unknown>>];
  return rows;
}

/** Deja la conexión en solo lectura. Si el servidor no lo acepta, se lanza y no se consulta nada. */
export async function abrirSoloLectura(conn: Conexion): Promise<void> {
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  await conn.query(`SET SESSION max_execution_time = ${TIEMPO_MAXIMO_MS}`);
  await conn.query("START TRANSACTION READ ONLY");
}

export async function conciliarEmpresa(conn: Conexion, now = Date.now()): Promise<Comprobacion[]> {
  await abrirSoloLectura(conn);
  const out: Comprobacion[] = [];
  try {
    for (const c of consultas(now)) {
      try {
        const [n] = await select(conn, `SELECT COUNT(*) AS n FROM (${c.sql}) t`, c.params);
        const total = Number(n?.n ?? 0);
        const rows = total ? await select(conn, `SELECT * FROM (${c.sql}) t ORDER BY ${c.orden} LIMIT ${MUESTRA_MAXIMA}`, c.params) : [];
        out.push({ nombre: c.nombre, total, muestra: rows.map(limpiarFila) });
      } catch (e) {
        out.push({ nombre: c.nombre, total: null, muestra: [], noEjecutada: motivo(e) });
      }
    }
  } finally {
    await conn.query("ROLLBACK").catch(() => undefined);
  }
  return out;
}

export interface EmpresaAConciliar {
  id: string;
  status: string;
}

export interface ConciliacionDeps {
  empresas(): Promise<EmpresaAConciliar[]>;
  dsn(tenantId: string): Promise<string | null>;
  conectar(dsn: string): Promise<Conexion & { end(): Promise<unknown> }>;
  out(line: Record<string, unknown>): void;
}

const ORDEN = "conciliacion-pagos";
const RETIRADAS = ["provisioning", "archived", "deleting", "deleted"];
const AUSENTE = ["sin tabla", "columna ausente"];

/** Empresa por empresa, una conexión cada vez. `ok` es falso si alguna empresa o comprobación falló (no por los hallazgos). */
export async function conciliacionPagos(d: ConciliacionDeps, only?: string[]): Promise<{ ok: boolean }> {
  let revisadas = 0;
  const conHallazgos: string[] = [];
  const fallidas: string[] = [];
  const todas = await d.empresas();
  for (const t of todas) {
    if (only && !only.includes(t.id)) continue;
    if (RETIRADAS.includes(t.status)) continue;
    let conn: (Conexion & { end(): Promise<unknown> }) | null = null;
    try {
      const dsn = await d.dsn(t.id);
      if (!dsn) throw Object.assign(new Error(), { code: "SIN_BASE_ACTIVA" });
      conn = await d.conectar(dsn);
      const res = await conciliarEmpresa(conn);
      revisadas++;
      const hallazgos = res.filter((r) => r.total);
      const noEjecutadas = res.filter((r) => r.noEjecutada);
      d.out({ orden: ORDEN, tenant: t.id, estado: t.status, ejecutadas: res.length - noEjecutadas.length, hallazgos: Object.fromEntries(hallazgos.map((r) => [r.nombre, r.total])), noEjecutadas: Object.fromEntries(noEjecutadas.map((r) => [r.nombre, r.noEjecutada])) });
      // Una línea por comprobación con hallazgos: Railway recorta las líneas muy largas
      for (const r of hallazgos) d.out({ orden: ORDEN, tenant: t.id, comprobacion: r.nombre, total: r.total, muestra: r.muestra });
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
