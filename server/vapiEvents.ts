/**
 * vapiEvents.ts — reglas puras para que los avisos de Vapi sean idempotentes y tolerantes al desorden.
 * Vapi puede repetir un aviso («un reintento puede entregar el mismo evento») y los avisos de una llamada pueden llegar fuera de orden.
 *  - El informe final se factura/mide UNA sola vez por llamada (reclamo por identificador de llamada).
 *  - Un aviso tardío (p. ej. «in-progress» recibido después del informe final) nunca devuelve una llamada terminada a «en curso».
 */
import { webhookClaimKey, type ClaimPool, claimWebhookEvent } from "./webhookClaim";

/** Orden de los estados de una llamada de Vapi; un estado nunca retrocede. */
export const VAPI_STATUS_RANK: Readonly<Record<string, number>> = { scheduled: 0, queued: 1, ringing: 2, "in-progress": 3, forwarding: 3, ended: 4 };

/** Estado a guardar: el entrante solo si no retrocede respecto al actual (los desconocidos no sobrescriben uno conocido). */
export function nextCallStatus(current: string | null | undefined, incoming: string | null | undefined): string | null {
  const inc = incoming?.trim() || null;
  const cur = current?.trim() || null;
  if (!inc) return cur;
  if (!cur) return inc;
  const rc = VAPI_STATUS_RANK[cur], ri = VAPI_STATUS_RANK[inc];
  if (rc === undefined) return inc;
  if (ri === undefined) return cur;
  return ri >= rc ? inc : cur;
}

/** Clave de reclamo del informe final de una llamada, o null si no trae identificador (no se puede deduplicar de forma segura). */
export function endOfCallClaimKey(payload: any): string | null {
  const msg = payload?.message ?? payload ?? {};
  if (msg?.type !== "end-of-call-report") return null;
  const id = msg.call?.id ?? payload?.call?.id;
  return typeof id === "string" && id.trim() ? webhookClaimKey("vapi-eoc", id.trim()) : null;
}

/**
 * ¿Debe medirse el consumo de este informe final? true la PRIMERA vez por llamada. Si no se puede reclamar (sin id o fallo de la base),
 * se mide: es preferible a perder el consumo (el reclamo es la única barrera contra el doble recuento).
 */
export async function claimEndOfCallMetering(pool: ClaimPool, payload: unknown): Promise<boolean> {
  const key = endOfCallClaimKey(payload);
  if (!key) return true;
  try { return await claimWebhookEvent(pool, key); } catch { return true; }
}
