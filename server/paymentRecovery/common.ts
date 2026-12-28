/**
 * Recuperación de pagos (migración 0119): interruptor y utilidades comunes a la bandeja de avisos y al libro de efectos.
 *
 * INERTE por defecto. Hace falta a la vez: (1) la empresa en `PAYMENT_RECOVERY_TENANTS` (ids separados por comas, o `*`)
 * y (2) las tablas en su base. Sin lo primero no se hace ni una consulta; sin lo segundo se sigue como siempre.
 * El interruptor es del entorno (no un ajuste en la base) para que con la base caída se sepa igualmente qué contestar.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { peekTenantContext } from "../_core/tenant";
import { incidentErrorText } from "../fiscalIncidents";
import { scrubText } from "../_core/ops/log";
import { getDb } from "../db";

export function paymentRecoveryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const list = (env.PAYMENT_RECOVERY_TENANTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) return false;
  if (list.includes("*")) return true;
  const id = peekTenantContext()?.tenantId;
  return !!id && list.includes(id);
}

/** ¿Alguna empresa lo tiene encendido? (para no registrar siquiera la tarea de barrido) */
export const paymentRecoveryConfigured = (env: NodeJS.ProcessEnv = process.env) => !!(env.PAYMENT_RECOVERY_TENANTS ?? "").replace(/[,\s]/g, "");

/** La base (o una transacción) de la empresa en curso. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Runner = any;
export type DbProvider = () => Promise<Runner> | Runner;

export const defaultDb: DbProvider = async () => {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return db;
};

export async function rowsOf<T = Record<string, unknown>>(runner: Runner, query: SQL): Promise<T[]> {
  const [rows] = await runner.execute(query);
  return rows as T[];
}

export async function affected(runner: Runner, query: SQL): Promise<number> {
  const [r] = await runner.execute(query);
  return Number((r as { affectedRows?: number }).affectedRows ?? 0);
}

export const inList = (values: readonly (string | number)[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);

function errnoOf(e: unknown): number | undefined {
  let cur = e as { errno?: number; cause?: unknown } | undefined;
  for (let i = 0; cur && i < 4; i++) {
    if (typeof cur.errno === "number") return cur.errno;
    cur = cur.cause as typeof cur;
  }
  return undefined;
}

export const isMissingTable = (e: unknown) => errnoOf(e) === 1146;

/** Empresas cuyo esquema completo ya se comprobó en este proceso (las tablas no desaparecen en marcha). */
const complete = new Set<string>();

/**
 * Esquema COMPLETO de la 0119: con una sola de las dos tablas lanza «tabla inexistente» y la empresa no se procesa.
 * Solo se recuerda el resultado positivo, así que en reposo no añade consultas.
 */
export async function requireRecoveryTables(db: DbProvider): Promise<void> {
  const tenant = peekTenantContext()?.tenantId ?? "";
  if (complete.has(tenant)) return;
  const runner = await db();
  await rowsOf(runner, sql`SELECT 1 FROM payment_notifications LIMIT 0`);
  await rowsOf(runner, sql`SELECT 1 FROM post_payment_effects LIMIT 0`);
  complete.add(tenant);
}

export const isDuplicateKey = (e: unknown) => errnoOf(e) === 1062;

export const newClaimToken = () => randomBytes(16).toString("hex");

/** Texto de error apto para guardar: sin parámetros de consulta, valores entre comillas ni correos. */
export const errorText = (e: unknown) => scrubText(incidentErrorText(e)).slice(0, 300);

/** Espera antes del intento siguiente, según los ya hechos. */
export const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000, 6 * 60 * 60_000, 12 * 60 * 60_000];
export const backoffMs = (attempts: number) => BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1];
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
/** Intento fallido a partir del cual el fallo se considera persistente y se avisa (además de al agotarlos). */
export const ALERT_AT_ATTEMPT = 3;
export const LEASE_MS = 5 * 60_000;

/**
 * Último momento en que puede salir un correo del cobro que se está aplicando. Lo fija la bandeja a partir de cuándo se
 * recibió el aviso: procesarlo días después (recuperación desactivada y reanudada) no envía confirmaciones atrasadas.
 */
export const mailCutoff = new AsyncLocalStorage<number>();

/** Mantiene viva la reserva mientras dura el trabajo: otro barrido solo la toma si este proceso muere. */
export async function withHeartbeat<T>(renew: () => Promise<unknown>, leaseMs: number, work: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => void Promise.resolve().then(renew).catch(() => undefined), Math.max(10, Math.floor(leaseMs / 3)));
  (timer as { unref?: () => void }).unref?.();
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}
