/**
 * Uso del libro de efectos (`effects.ts`) desde los cobros: si está disponible, anotar en la transacción del dinero,
 * ejecutar en línea tras confirmarla y dejar incidencias. INERTE sin el interruptor o sin las tablas: quien llama sigue
 * entonces su camino de siempre. Nada de aquí cobra, devuelve ni llama a una pasarela.
 */
import { sql } from "drizzle-orm";
import { peekTenantContext } from "../_core/tenant";
import { notifyOwner } from "../_core/notification";
import { opsLog } from "../_core/ops/log";
import { affected, defaultDb, errorText, isMissingTable, paymentRecoveryEnabled, rowsOf, type Runner } from "./common";
import { runDueEffects, type EffectRow } from "./effects";

export type SubjectType = "order" | "quote" | "restaurant" | "contribution";

/** Plazo máximo para un correo atrasado (política de Dirección). */
export const MAIL_DEADLINE_MS = 72 * 60 * 60_000;

const ready = new Set<string>();

/** ¿Se usa el libro en esta empresa? Apagado no consulta nada; sin la migración 0119, `false`. */
export async function ledgerOn(): Promise<boolean> {
  if (!paymentRecoveryEnabled()) return false;
  const tenant = peekTenantContext()?.tenantId ?? "";
  if (ready.has(tenant)) return true;
  try {
    await rowsOf(await defaultDb(), sql`SELECT 1 FROM post_payment_effects LIMIT 0`);
  } catch (e) {
    if (isMissingTable(e)) return false;
    throw e;
  }
  ready.add(tenant);
  return true;
}

/** Solo pruebas. */
export const resetLedgerCache = () => ready.clear();

/** ¿Este pedido o presupuesto se cobró con el libro? Entonces sus efectos solo los ejecuta el libro. */
export async function hasEffects(type: SubjectType, id: string | number, kind?: string): Promise<boolean> {
  if (!(await ledgerOn())) return false;
  const rows = await rowsOf(await defaultDb(), sql`SELECT id FROM post_payment_effects
    WHERE subject_type = ${type} AND subject_id = ${String(id)} ${kind ? sql`AND kind = ${kind}` : sql``} LIMIT 1`);
  return rows.length > 0;
}

export async function alertEffect(effect: Pick<EffectRow, "key" | "status" | "subjectType" | "subjectId">, reason: string): Promise<void> {
  opsLog("error", "PaymentEffects", "needs_attention", { key: effect.key, status: effect.status, reason });
  await Promise.resolve(
    notifyOwner({
      title: `Paso posterior a un cobro sin completar (${effect.subjectType === "order" ? "pedido" : effect.subjectType} ${effect.subjectId})`,
      content: `El paso «${effect.key}» quedó en estado «${effect.status}»: ${reason}. No se ha devuelto ni repetido ningún cargo. Revísalo en el panel, en Cobros con incidencia (/admin/pagos/incidencias).`,
    }),
  ).catch(() => undefined);
}

/**
 * Ejecuta en línea lo pendiente de un pedido o presupuesto, en el orden en que se anotó. Da varias pasadas porque un
 * efecto puede anotar otros. Nunca lanza: lo que no salga queda para el barrido.
 */
export async function runSubject(type: SubjectType, id: string | number): Promise<void> {
  try {
    const { effectHandlers } = await import("./handlers");
    for (let pass = 0; pass < 3; pass++) {
      const due = await rowsOf<{ k: string }>(await defaultDb(), sql`SELECT effect_key AS k FROM post_payment_effects
        WHERE subject_type = ${type} AND subject_id = ${String(id)} AND status IN ('pending','running') AND next_attempt_at <= ${Date.now()} ORDER BY id LIMIT 200`);
      if (!due.length) return;
      const keys = due.map((r) => r.k);
      const s = await runDueEffects({ handlers: effectHandlers, keys, limit: keys.length, onPersistentFailure: alertEffect });
      if (s.done + s.skipped === 0) return;
    }
  } catch (e) {
    console.error(`[PaymentEffects] ${type} ${id}: queda para el barrido:`, errorText(e));
  }
}

/**
 * Incidencia que no es un paso que ejecutar (p. ej. dos cobros de la misma deuda): una fila en `failed`, única por clave.
 * No se oculta ni se descarta. Sin el libro no hace nada (quien llama conserva su registro de siempre). Nunca lanza.
 */
export async function recordIncident(o: { key: string; kind: string; subjectType: SubjectType; subjectId: string | number; reason: string }, runner?: Runner): Promise<boolean> {
  try {
    if (!(await ledgerOn())) return false;
    const now = Date.now();
    const n = await affected(runner ?? (await defaultDb()), sql`INSERT IGNORE INTO post_payment_effects (effect_key, kind, subject_type, subject_id, status, last_error, created_at, updated_at)
      VALUES (${o.key.slice(0, 160)}, ${o.kind}, ${o.subjectType}, ${String(o.subjectId)}, 'failed', ${o.reason.slice(0, 300)}, ${now}, ${now})`);
    if (n !== 1) return false;
    await alertEffect({ key: o.key, status: "failed", subjectType: o.subjectType, subjectId: String(o.subjectId) }, o.reason);
    return true;
  } catch (e) {
    console.error("[PaymentEffects] No se pudo anotar la incidencia:", o.key, errorText(e));
    return false;
  }
}
