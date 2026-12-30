/**
 * Reclamo de eventos de webhook: la misma entrega repetida (reintento del emisor, doble envío) no vuelve a crear nada.
 *
 * Usa la clave única de site_settings (`key`), sin migración: INSERT IGNORE de una clave derivada del identificador del
 * evento/llamada. Solo quien consigue insertar (1 fila afectada) procesa; el resto recibe «duplicado». Si el proceso falla,
 * se libera el reclamo para que el reintento legítimo pueda completarse.
 */
import { createHash } from "crypto";

export type ClaimPool = { execute: (sql: string, params?: any[]) => Promise<any> };

const PENDING = "pending";
const CLAIM_ATTEMPTS = 5;

export function webhookClaimKey(scope: string, id: string): string {
  return `whclaim:${scope}:${createHash("sha256").update(id).digest("hex").slice(0, 48)}`;
}

/** Identificador estable de un payload sin id propio (mismo contenido = misma entrega). */
export function payloadFingerprint(payload: unknown): string {
  const sort = (v: any): any => Array.isArray(v) ? v.map(sort) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  return JSON.stringify(sort(payload ?? {}));
}

/** true = este proceso es el primero y debe procesar; false = ya reclamado por otra entrega. */
export async function claimWebhookEvent(pool: ClaimPool, key: string): Promise<boolean> {
  // Varias entregas simultáneas sobre una clave recién liberada pueden interbloquearse en InnoDB: la víctima reintenta
  // (ya verá la fila del ganador). Sin esto, el medidor de consumo tomaría el error por «primera vez» y contaría dos veces.
  for (let attempt = 1; ; attempt++) {
    try {
      const [res]: any = await pool.execute("INSERT IGNORE INTO site_settings (`key`, `value`, `type`) VALUES (?, ?, 'text')", [key, PENDING]);
      return Number(res?.affectedRows ?? 0) === 1;
    } catch (e) {
      if ((e as { errno?: number }).errno !== 1213 || attempt >= CLAIM_ATTEMPTS) throw e;
      await new Promise((r) => setTimeout(r, attempt * 15));
    }
  }
}

export async function completeWebhookClaim(pool: ClaimPool, key: string, result: Record<string, unknown>): Promise<void> {
  await pool.execute("UPDATE site_settings SET `value` = ? WHERE `key` = ?", [JSON.stringify(result), key]).catch(() => undefined);
}

export async function releaseWebhookClaim(pool: ClaimPool, key: string): Promise<void> {
  await pool.execute("DELETE FROM site_settings WHERE `key` = ?", [key]).catch(() => undefined);
}

export async function readWebhookClaim(pool: ClaimPool, key: string): Promise<Record<string, any> | null> {
  const [rows]: any = await pool.execute("SELECT `value` FROM site_settings WHERE `key` = ? LIMIT 1", [key]).catch(() => [[]]);
  const v = rows?.[0]?.value;
  if (!v || v === PENDING) return null;
  try { return JSON.parse(v); } catch { return null; }
}
