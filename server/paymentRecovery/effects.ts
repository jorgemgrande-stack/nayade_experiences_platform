/**
 * Libro de efectos posteriores al pago (`post_payment_effects`, migración 0119) y su ejecutor. Sin efectos propios: cada
 * clase (`kind`) la registra quien la implementa. Sin datos personales en la tabla: el ejecutor relee el pedido o presupuesto.
 *
 * Reglas:
 *  - `enqueueEffects(tx, ...)` se llama DENTRO de la transacción que cambia el estado del dinero: no hay hueco entre
 *    «cobrado» y «anotado», y los pagos anteriores al despliegue no tienen filas (nunca se reenvía nada histórico).
 *  - `transactional` (apuntes en base de datos): la función y la marca `done` van en la MISMA transacción: exactamente una vez.
 *  - `repeatable` (correo con clave de idempotencia, PDF con clave fija): puede repetirse; una reserva caducada se retoma.
 *  - `at_most_once` (externo sin clave): si se corta o falla sin saber si salió, queda `unknown` y no se repite solo.
 *  - Con `deadlineAt` vencido no se ejecuta: `failed` («fuera de plazo»).
 * Nunca emite facturas, cobra, devuelve ni llama a una pasarela: eso es de quien registre el manejador, y no debe hacerlo.
 */
import { sql } from "drizzle-orm";
import { affected, defaultDb, inList, rowsOf, backoffMs, errorText, mailCutoff, newClaimToken, withHeartbeat, ALERT_AT_ATTEMPT, LEASE_MS, MAX_ATTEMPTS, type DbProvider, type Runner } from "./common";

export type EffectStatus = "pending" | "running" | "done" | "failed" | "skipped" | "unknown";

export interface NewEffect {
  /** Clave determinista y única, p. ej. `resv:12:reav` o `shop:<pedido>:mail:customer`. */
  key: string;
  kind: string;
  subjectType: string;
  subjectId: string | number;
  deadlineAt?: number | null;
}

export interface EffectRow {
  id: number;
  key: string;
  kind: string;
  subjectType: string;
  subjectId: string;
  status: EffectStatus;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

export type EffectResult = void | { skip: string };
export type EffectHandler =
  | { mode: "transactional"; run(effect: EffectRow, tx: Runner): Promise<EffectResult> }
  | { mode: "repeatable" | "at_most_once"; run(effect: EffectRow): Promise<EffectResult> };
export type EffectHandlers = Readonly<Record<string, EffectHandler>>;

/** Para `at_most_once`: el fallo ocurrió ANTES de llamar fuera, así que se puede reintentar. */
export class EffectNotAttempted extends Error {}

class ClaimLost extends Error {}

/** Clases que envían un correo o aviso: su plazo se cuenta desde el cobro, no desde que se anotan. */
const MAIL_KIND = /^(mail_|owner_|csub_|contrib_|fail_mail)|_owner$/;

const toRow = (r: Record<string, unknown>): EffectRow => ({
  id: Number(r.id),
  key: String(r.effect_key),
  kind: String(r.kind),
  subjectType: String(r.subject_type),
  subjectId: String(r.subject_id),
  status: r.status as EffectStatus,
  attempts: Number(r.attempts),
  lastError: (r.last_error as string | null) ?? null,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
});

/** Anota efectos (idempotente por clave). `tx`: la transacción del cambio de estado del dinero. */
export async function enqueueEffects(tx: Runner, effects: readonly NewEffect[], now = Date.now()): Promise<void> {
  const cutoff = mailCutoff.getStore();
  for (const e of effects) {
    if (e.key.length > 160) throw new Error("Clave de efecto demasiado larga");
    const deadline = e.deadlineAt != null && cutoff !== undefined && MAIL_KIND.test(e.kind) ? Math.min(e.deadlineAt, cutoff) : (e.deadlineAt ?? null);
    await tx.execute(sql`INSERT INTO post_payment_effects (effect_key, kind, subject_type, subject_id, status, next_attempt_at, deadline_at, created_at, updated_at)
      VALUES (${e.key}, ${e.kind}, ${e.subjectType}, ${String(e.subjectId)}, 'pending', ${now}, ${deadline}, ${now}, ${now})
      ON DUPLICATE KEY UPDATE effect_key = effect_key`);
  }
}

export interface RunEffectsOptions {
  handlers: EffectHandlers;
  db?: DbProvider;
  now?: () => number;
  limit?: number;
  leaseMs?: number;
  /** Solo estas claves (ejecución en línea tras la petición). */
  keys?: readonly string[];
  onPersistentFailure?: (effect: EffectRow, reason: string) => unknown;
}

export interface RunEffectsSummary {
  done: number;
  skipped: number;
  retried: number;
  failed: number;
  unknown: number;
}

export async function runDueEffects(o: RunEffectsOptions): Promise<RunEffectsSummary> {
  const summary: RunEffectsSummary = { done: 0, skipped: 0, retried: 0, failed: 0, unknown: 0 };
  const kinds = Object.keys(o.handlers);
  if (!kinds.length || (o.keys && !o.keys.length)) return summary;
  const db = await (o.db ?? defaultDb)();
  const clock = o.now ?? Date.now;
  const leaseMs = o.leaseMs ?? LEASE_MS;
  const limit = o.limit ?? 20;
  const scope = o.keys ? sql`AND effect_key IN (${inList(o.keys)})` : sql``;
  const alert = async (effect: EffectRow, reason: string) => {
    try {
      await o.onPersistentFailure?.(effect, reason);
    } catch (e) {
      console.error("[PaymentEffects] No se pudo avisar:", errorText(e));
    }
  };

  /** Cierra filas que no deben ejecutarse (fuera de plazo o a medias sin poder repetir), con aviso. */
  const close = async (where: ReturnType<typeof sql>, status: "failed" | "unknown", reason: string) => {
    for (const r of await rowsOf(db, sql`SELECT * FROM post_payment_effects WHERE ${where} ${scope} LIMIT ${limit}`)) {
      const effect = toRow(r);
      const n = await affected(db, sql`UPDATE post_payment_effects SET status = ${status}, claim_token = NULL, next_attempt_at = NULL, last_error = ${reason}, updated_at = ${clock()}
        WHERE id = ${effect.id} AND ${where}`);
      if (n !== 1) continue;
      summary[status]++;
      await alert({ ...effect, status }, reason);
    }
  };
  await close(sql`status = 'pending' AND deadline_at <= ${clock()}`, "failed", "fuera de plazo");
  const once = kinds.filter((k) => o.handlers[k].mode === "at_most_once");
  if (once.length) await close(sql`status = 'running' AND next_attempt_at <= ${clock()} AND kind IN (${inList(once)})`, "unknown", "cortado a medias: comprobar a mano si salió");

  // Un repetible cortado cuyo plazo venció no se retoma
  await close(sql`status = 'running' AND next_attempt_at <= ${clock()} AND deadline_at <= ${clock()} AND kind IN (${inList(kinds)})`, "failed", "fuera de plazo");

  // Lo vencido se excluye también aquí: los cierres de arriba van por tandas y puede quedar más para la siguiente pasada
  const due = await rowsOf<{ id: number; kind: string }>(db, sql`SELECT id, kind FROM post_payment_effects
    WHERE status IN ('pending','running') AND next_attempt_at <= ${clock()} AND (deadline_at IS NULL OR deadline_at > ${clock()}) AND kind IN (${inList(kinds)}) ${scope}
    ORDER BY next_attempt_at, id LIMIT ${limit}`);

  for (const { id, kind } of due) {
    // `at_most_once` solo se reclama desde `pending`: una reserva que caduque entre medias no se vuelve a ejecutar
    const from = o.handlers[kind].mode === "at_most_once" ? sql`status = 'pending'` : sql`status IN ('pending','running')`;
    const token = newClaimToken();
    const claimed = await affected(db, sql`UPDATE post_payment_effects SET status = 'running', claim_token = ${token}, attempts = attempts + 1, next_attempt_at = ${clock() + leaseMs}, updated_at = ${clock()}
      WHERE id = ${id} AND ${from} AND next_attempt_at <= ${clock()}`);
    if (claimed !== 1) continue;
    const [raw] = await rowsOf(db, sql`SELECT * FROM post_payment_effects WHERE id = ${id}`);
    const effect = toRow(raw);
    const handler = o.handlers[effect.kind];
    const mine = sql`id = ${id} AND status = 'running' AND claim_token = ${token}`;
    const settle = (runner: Runner, result: EffectResult) =>
      affected(runner, sql`UPDATE post_payment_effects SET status = ${result?.skip ? "skipped" : "done"}, claim_token = NULL, next_attempt_at = NULL,
        last_error = ${result?.skip?.slice(0, 300) ?? null}, updated_at = ${clock()} WHERE ${mine}`);
    try {
      // Un proceso que muere una y otra vez no llega a anotar el fallo: el tope también se mira al reclamar
      if (effect.attempts > MAX_ATTEMPTS) throw new Error("intentos agotados sin terminar");
      let result: EffectResult;
      if (handler.mode === "transactional") {
        result = await db.transaction(async (tx: Runner) => {
          const [locked] = await rowsOf(tx, sql`SELECT id FROM post_payment_effects WHERE ${mine} FOR UPDATE`);
          if (!locked) throw new ClaimLost();
          const r = await handler.run(effect, tx);
          await settle(tx, r);
          return r;
        });
      } else {
        result = await withHeartbeat(
          () => affected(db, sql`UPDATE post_payment_effects SET next_attempt_at = ${clock() + leaseMs} WHERE ${mine}`),
          leaseMs,
          () => handler.run(effect),
        );
        if ((await settle(db, result)) !== 1) continue;
      }
      summary[result?.skip ? "skipped" : "done"]++;
    } catch (e) {
      if (e instanceof ClaimLost) continue;
      const reason = errorText(e);
      const status: EffectStatus =
        handler.mode === "at_most_once" && !(e instanceof EffectNotAttempted) ? "unknown" : effect.attempts >= MAX_ATTEMPTS ? "failed" : "pending";
      const n = await affected(db, sql`UPDATE post_payment_effects SET status = ${status}, claim_token = NULL, next_attempt_at = ${status === "pending" ? clock() + backoffMs(effect.attempts) : null},
        last_error = ${reason}, updated_at = ${clock()} WHERE ${mine}`);
      if (n !== 1) continue;
      summary[status === "pending" ? "retried" : status === "failed" ? "failed" : "unknown"]++;
      if (status !== "pending" || effect.attempts === ALERT_AT_ATTEMPT) await alert({ ...effect, status, lastError: reason }, reason);
    }
  }
  return summary;
}

/** Efectos que necesitan una persona, para la vista de incidencias. */
export async function listEffectIncidents(limit = 100, provider: DbProvider = defaultDb): Promise<EffectRow[]> {
  const rows = await rowsOf(await provider(), sql`SELECT * FROM post_payment_effects WHERE status IN ('failed','unknown') ORDER BY id DESC LIMIT ${Math.min(Math.max(limit, 1), 500)}`);
  return rows.map(toRow);
}
