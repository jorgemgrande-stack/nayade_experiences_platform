/**
 * Inventario de cobros por empresa para `diagnostico-economico` (SOLO LECTURA): qué pasarelas están configuradas (solo
 * presente/ausente, modo y fechas; NUNCA valores), qué circuitos de cobro tienen datos y desde cuándo (el periodo
 * comprobable de cada fuente). Las consultas solo devuelven indicadores, recuentos, modos, estados y fechas.
 */
import { abrirSoloLectura, codigoError, limpiarFila, motivo, select, type Conexion } from "./conciliacionPagos";

export interface LineaInventario {
  inventario: string;
  datos?: Array<Record<string, unknown>>;
  nota?: string;
  noEjecutada?: string;
}

const DIA = (expr: string) => `DATE_FORMAT(${expr}, '%Y-%m-%d')`;
const DIA_MS = (expr: string) => DIA(`FROM_UNIXTIME((${expr}) DIV 1000)`);
const MODO = (cond: string) => `MAX(CASE WHEN ${cond} AND value IN ('test','production') THEN value END)`;

const CIRCUITO = "CASE WHEN channel = 'TPV_FISICO' THEN 'tpv' WHEN quote_id IS NOT NULL THEN 'presupuesto' WHEN channel IS NULL OR channel = 'ONLINE_DIRECTO' THEN 'tienda_web' ELSE LOWER(channel) END";
/** Fuente de cobros o de evidencia: registros y primera y última fecha. */
const fuente = (tabla: string, fecha: string, where = "1 = 1", ms = false) =>
  `SELECT COUNT(*) AS registros, ${(ms ? DIA_MS : DIA)(`MIN(${fecha})`)} AS primera, ${(ms ? DIA_MS : DIA)(`MAX(${fecha})`)} AS ultima FROM ${tabla} WHERE ${where}`;

const EMPRESA: Array<[string, string]> = [
  ["redsys_credenciales", `SELECT COALESCE(SUM(field = 'merchantCode' AND value <> ''), 0) > 0 AS codigo_presente, COALESCE(SUM(field = 'merchantKey' AND value <> ''), 0) > 0 AS clave_presente, ${MODO("field = 'environment' AND is_secret = 0")} AS modo, ${DIA("MAX(updated_at)")} AS actualizado FROM integration_credentials WHERE provider = 'redsys'`],
  ["redsys_ajustes", `SELECT COALESCE(SUM(\`key\` = 'redsys_merchant_code' AND value <> ''), 0) > 0 AS codigo_presente, COALESCE(SUM(\`key\` = 'redsys_merchant_key' AND value <> ''), 0) > 0 AS clave_presente, ${MODO("`key` = 'redsys_environment'")} AS modo FROM system_settings WHERE \`key\` LIKE 'redsys\\_%'`],
  ["redsys_operaciones_reservas", `SELECT COUNT(*) AS respuestas, COALESCE(SUM(redsys_ds_response REGEXP '^00[0-9]{2}$'), 0) AS autorizadas, ${DIA_MS("MIN(updated_at)")} AS primera, ${DIA_MS("MAX(updated_at)")} AS ultima FROM reservations WHERE redsys_ds_response IS NOT NULL AND redsys_ds_response NOT LIKE 'STRIPE%'`],
  ["redsys_operaciones_restaurante", fuente("restaurant_bookings", "paidAt", "paymentStatus = 'paid' AND merchantOrder IS NOT NULL")],
  ["stripe_connect_cuenta", `SELECT mode AS modo, status AS estado, online_enabled AS cobro_en_linea, charges_enabled AS cargos, ${DIA_MS("verified_at")} AS verificada, ${DIA_MS("last_event_at")} AS ultimo_evento FROM payment_accounts`],
  ["stripe_connect_cobros", `SELECT mode AS modo, kind AS clase, COUNT(*) AS sesiones, COALESCE(SUM(status = 'paid'), 0) AS pagadas, ${DIA_MS("MIN(created_at)")} AS primera, ${DIA_MS("MAX(paid_at)")} AS ultimo_cobro FROM payment_checkouts GROUP BY mode, kind`],
  ["circuito_reservas_pagadas", `SELECT ${CIRCUITO} AS circuito, COUNT(*) AS registros, ${DIA_MS("MIN(COALESCE(paid_at, created_at))")} AS primera, ${DIA_MS("MAX(COALESCE(paid_at, created_at))")} AS ultima FROM reservations WHERE status = 'paid' GROUP BY circuito`],
  ["circuito_tpv", fuente("tpv_sales", "createdAt", "status_ts = 'paid'", true)],
  ["circuito_presupuestos_cobrados", fuente("quotes", "paidAt", "paidAt IS NOT NULL")],
  ["circuito_cuotas", fuente("payment_installments", "paidAt", "status = 'paid'")],
  ["circuito_pagos_pendientes", fuente("pending_payments", "paid_at", "pp_status = 'paid'", true)],
  ["circuito_aportaciones", fuente("voluntary_contributions", "paid_at", "status = 'paid'", true)],
  ["circuito_suscripciones", fuente("contribution_payments", "paid_at", "1 = 1", true)],
  ["facturas", fuente("invoices", "issuedAt")],
  ["evidencia_apuntes", fuente("transactions", "createdAt")],
  ["evidencia_eventos_stripe", fuente("payment_events", "received_at", "1 = 1", true)],
  ["evidencia_actividad", fuente("crm_activity_log", "createdAt")],
  ["evidencia_correo_registro", fuente("email_comm_log", "createdAt")],
  ["evidencia_correo_bandeja", fuente("mail_outbox", "created_at", "1 = 1", true)],
];

async function ejecutar(conn: Conexion, nombre: string, sql: string, params?: unknown[]): Promise<LineaInventario> {
  try {
    return { inventario: nombre, datos: (await select(conn, sql, params)).map(limpiarFila) };
  } catch (e) {
    return { inventario: nombre, noEjecutada: motivo(e) };
  }
}

/** Inventario de la base de la empresa. */
export async function inventarioEmpresa(conn: Conexion): Promise<LineaInventario[]> {
  await abrirSoloLectura(conn);
  const out: LineaInventario[] = [];
  try {
    await conn.query("SET SESSION time_zone = '+00:00'");
    for (const [nombre, sql] of EMPRESA) out.push(await ejecutar(conn, nombre, sql));
  } finally {
    await conn.query("ROLLBACK").catch(() => undefined);
  }
  return out;
}

type Abrir = () => Promise<Conexion & { end(): Promise<unknown> }>;

export interface BasesPlataforma {
  crm: Abrir | null;
  registro: Abrir;
  /** Solo si el proceso tiene BILLING_DATABASE_URL (la usa el plano de control, no restore-drill). */
  facturacionAntigua: Abrir | null;
}

/** Una base de la plataforma, en sesión de solo lectura propia; un fallo de conexión sale como código. */
async function enPlataforma(abrir: Abrir | null, consultas: Array<[string, string]>, params: unknown[], sinBase: string): Promise<LineaInventario[]> {
  if (!abrir) return consultas.map(([inventario]) => ({ inventario, nota: sinBase }));
  let conn: (Conexion & { end(): Promise<unknown> }) | null = null;
  try {
    conn = await abrir();
    await abrirSoloLectura(conn);
    await conn.query("SET SESSION time_zone = '+00:00'");
    const out: LineaInventario[] = [];
    for (const [nombre, sql] of consultas) out.push(await ejecutar(conn, nombre, sql, params));
    await conn.query("ROLLBACK");
    return out;
  } catch (e) {
    return consultas.map(([inventario]) => ({ inventario, noEjecutada: codigoError(e) }));
  } finally {
    await conn?.end().catch(() => undefined);
  }
}

const EMPRESA_CRM = "(SELECT id FROM crm_companies WHERE tenant_id = ?)";

/** Lo de una empresa que vive en las bases de la plataforma: Stripe de plataforma (CRM), cuenta vinculada y facturación antigua. */
export async function inventarioPlataforma(tenantId: string, b: BasesPlataforma): Promise<LineaInventario[]> {
  return [
    ...(await enPlataforma(b.crm, [
      ["stripe_plataforma_clientes", `SELECT livemode AS real_, COUNT(*) AS clientes, ${DIA_MS("MAX(created_at)")} AS ultima FROM stripe_customers WHERE tenant_id = ? OR company_id IN ${EMPRESA_CRM} GROUP BY livemode`],
      ["stripe_plataforma_suscripciones", `SELECT livemode AS real_, status AS estado, COUNT(*) AS suscripciones, ${DIA_MS("MAX(synced_at)")} AS ultima FROM stripe_subscriptions WHERE tenant_id = ? OR company_id IN ${EMPRESA_CRM} GROUP BY livemode, status`],
    ], [tenantId, tenantId], "sin CRM_DATABASE_URL en este proceso: no comprobable")),
    ...(await enPlataforma(b.registro, [
      ["stripe_connect_indice", `SELECT mode AS modo, ${DIA_MS("claimed_at")} AS vinculada FROM tenant_payment_accounts WHERE tenant_id = ?`],
    ], [tenantId], "sin registro")),
    ...(await enPlataforma(b.facturacionAntigua, [
      ["facturacion_antigua_suscripciones", "SELECT status AS estado, COUNT(*) AS suscripciones, DATE_FORMAT(MAX(period_end), '%Y-%m-%d') AS ultimo_periodo FROM billing_subscriptions WHERE tenant_id = ? GROUP BY status"],
      ["facturacion_antigua_facturas", "SELECT status AS estado, COUNT(*) AS facturas, DATE_FORMAT(MIN(issued_at), '%Y-%m-%d') AS primera, DATE_FORMAT(MAX(issued_at), '%Y-%m-%d') AS ultima FROM billing_invoices WHERE tenant_id = ? GROUP BY status"],
    ], [tenantId], "sin BILLING_DATABASE_URL en este proceso: comprobar las variables del plano de control")),
  ];
}
