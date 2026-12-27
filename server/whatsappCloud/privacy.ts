/**
 * Privacidad de WhatsApp IA: eliminación y exportación de los datos de un contacto (derechos RGPD) y retención configurable.
 *
 *  - Eliminar un contacto borra su conversación, sus mensajes y el registro de la IA de esa conversación. Solo en la
 *    empresa en curso (la BD es la suya): nunca toca a otras empresas ni a las credenciales.
 *  - Retención: `retentionDays` (bóveda, no secreto). 0 = sin borrado automático, que es el valor por defecto. La tarea
 *    `whatsapp-retention` está DESACTIVADA por defecto en la plataforma: un plazo guardado no borra nada hasta que
 *    Dirección apruebe la política y active la tarea.
 *  - Auditoría: cada eliminación deja un evento en `integration_events` (proveedor, tipo `privacy`, autor) SIN datos
 *    personales (solo el número interno de la conversación y cuántos mensajes tenía).
 */
export const RETENTION_MIN_DAYS = 30;
export const RETENTION_MAX_DAYS = 3650;
/** Conversaciones por pasada y empresa: el resto espera a la siguiente. */
export const RETENTION_BATCH = 200;
const DAY_MS = 86_400_000;

/** Días de retención válidos; cualquier otra cosa, 0 (sin borrado automático). */
export function parseRetentionDays(input: unknown): number {
  const n = Number(String(input ?? "").trim());
  if (!Number.isInteger(n)) return 0;
  return n >= RETENTION_MIN_DAYS && n <= RETENTION_MAX_DAYS ? n : 0;
}

export interface ErasureResult {
  deleted: boolean;
  messages: number;
  aiLog: number;
}

export interface PrivacyStore {
  deleteConversation(id: number): Promise<ErasureResult>;
  expiredConversationIds(beforeIso: string, limit: number): Promise<number[]>;
}

export interface PrivacyDeps {
  store: PrivacyStore;
  now: () => number;
  /** Campos no secretos de la bóveda. */
  credentials: () => Promise<Record<string, string>>;
  /** Evento de auditoría sin datos personales. */
  audit: (e: { outcome: "ok" | "error"; message: string; actor: string }) => Promise<void>;
}

/** Elimina todos los datos de una conversación (derecho de supresión). */
export async function eraseConversation(d: PrivacyDeps, id: number, actor: string): Promise<ErasureResult> {
  let r: ErasureResult;
  try {
    r = await d.store.deleteConversation(id);
  } catch (e) {
    // El borrado es atómico: si falló, no se ha eliminado nada. Se audita el fallo (sin datos personales) y se propaga.
    await d.audit({ outcome: "error", message: `Conversación ${id}: la eliminación ha fallado y se ha revertido; no se ha borrado nada`, actor }).catch(() => undefined);
    throw e;
  }
  await d.audit({
    outcome: r.deleted ? "ok" : "error",
    message: r.deleted ? `Conversación ${id} eliminada (${r.messages} mensajes, ${r.aiLog} registros de IA)` : `Conversación ${id} no encontrada: nada que eliminar`,
    actor,
  });
  return r;
}

export type RetentionOutcome = "off" | "none" | "purged" | "unreadable";

/** Una pasada de retención en la empresa en curso. Sin plazo configurado, no hace nada. */
export async function runRetentionPass(d: PrivacyDeps): Promise<{ outcome: RetentionOutcome; conversations: number; failed?: number }> {
  let days = 0;
  try {
    days = parseRetentionDays((await d.credentials()).retentionDays);
  } catch {
    return { outcome: "unreadable", conversations: 0 };
  }
  if (!days) return { outcome: "off", conversations: 0 };
  const before = new Date(d.now() - days * DAY_MS).toISOString();
  const ids = await d.store.expiredConversationIds(before, RETENTION_BATCH);
  let n = 0;
  let msgs = 0;
  let failed = 0;
  for (const id of ids) {
    // Cada borrado es atómico y se aísla: el fallo de una conversación no detiene las demás ni deja sin auditar lo ya borrado.
    try {
      const r = await d.store.deleteConversation(id);
      if (r.deleted) {
        n++;
        msgs += r.messages;
      }
    } catch {
      failed++;
    }
  }
  if (failed) await d.audit({ outcome: "error", message: `Retención de ${days} días: ${failed} conversaciones no se han podido eliminar (se reintentarán en la siguiente pasada)`, actor: "system:retention" }).catch(() => undefined);
  if (!n) return failed ? { outcome: "none", conversations: 0, failed } : { outcome: "none", conversations: 0 };
  await d.audit({ outcome: "ok", message: `Retención de ${days} días: ${n} conversaciones y ${msgs} mensajes eliminados`, actor: "system:retention" });
  return failed ? { outcome: "purged", conversations: n, failed } : { outcome: "purged", conversations: n };
}
