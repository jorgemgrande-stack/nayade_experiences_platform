/**
 * Ciclo de vida de WhatsApp IA según el estado de la licencia `whatsapp-ai` de la empresa.
 *
 * Una pasada por empresa (la lanza el job horario `whatsapp-licence`, en el contexto de cada empresa):
 *
 *  - Licencia vigente (activa, solo lectura dentro de su gracia, concesión sin cargo, pendiente de configurar): no se toca nada.
 *    Si la empresa estaba suspendida por la licencia, se RECUPERA: se vuelve a suscribir la app en Meta y se quita la marca.
 *    La IA NO se vuelve a encender sola: la enciende la empresa.
 *  - Licencia revocada de forma explícita (cancelada, suspendida o vencida; la gracia y el solo lectura ya los resuelve
 *    `decide`): se desuscribe la app en Meta, se apaga la IA y se marca `licenceSuspendedAt`. Las credenciales SE CONSERVAN
 *    para recuperar el servicio al reactivarse.
 *  - Purga de credenciales tras N días de suspensión: DESACTIVADA por defecto (`purgeDays` = 0). Solo actúa si la empresa
 *    (o Dirección) lo ha configurado.
 *
 * Seguridad: solo actúa ante una decisión explícita de la licencia. Si no se puede leer la licencia, la bóveda o Meta,
 * no cambia nada y se reintenta en la siguiente pasada. Idempotente: repetir la pasada no repite nada.
 */
import type { Decision } from "../_core/capabilities/model";

export type LifecycleOutcome =
  | "no_connection" // sin credenciales de Meta: nada que gestionar
  | "ok" // licencia vigente y servicio normal
  | "suspended" // se acaba de suspender
  | "already_suspended" // ya estaba suspendida y sigue revocada
  | "recovered" // licencia de nuevo vigente: servicio recuperado
  | "purged" // credenciales eliminadas tras el plazo configurado
  | "unknown_licence" // no se pudo leer la licencia: sin cambios
  | "retry"; // Meta o la bóveda no respondieron: sin cambios, se reintenta

export interface LifecycleDeps {
  now: () => number;
  /** Decisión de la licencia (lectura). Debe lanzar si no se puede determinar. */
  licence: () => Promise<Decision>;
  /** Campos de la bóveda de WhatsApp. Debe lanzar si no se puede leer: nunca se da por vacía. */
  credentials: () => Promise<Record<string, string>>;
  /** Guarda campos no secretos de la bóveda (cadena vacía = quitar). */
  mark: (values: Record<string, string>) => Promise<void>;
  /** Desuscribe la app en Meta SIN borrar las credenciales. `ok:false` si Meta no lo confirmó. */
  unsubscribe: () => Promise<{ ok: boolean }>;
  /** Vuelve a suscribir la app en Meta con la conexión guardada. Debe lanzar si falla. */
  resubscribe: () => Promise<void>;
  /** Apaga la IA (modo «Apagada»). */
  pauseAi: () => Promise<void>;
  /** Elimina las credenciales (solo en la purga configurada). */
  purge: () => Promise<void>;
  log?: (event: string, data: Record<string, unknown>) => void;
}

/** Estados de licencia que significan «revocada»: no «sin configurar» ni «sin licencias» (instalación antigua). */
const REVOKED_STATUSES = new Set(["cancelled", "suspended", "expired"]);

export const isRevoked = (d: Decision): boolean => !d.allowed && REVOKED_STATUSES.has(String(d.status));

const DAY_MS = 86_400_000;

export async function reconcileWhatsappLicence(d: LifecycleDeps): Promise<LifecycleOutcome> {
  let v: Record<string, string>;
  try {
    v = await d.credentials();
  } catch {
    d.log?.("credentials_unreadable", {});
    return "retry";
  }
  const connected = !!(v.wabaId ?? "").trim() && !!(v.accessToken ?? "").trim();
  if (!connected) return "no_connection";
  const suspendedAt = Number(v.licenceSuspendedAt ?? "") || 0;

  let decision: Decision;
  try {
    decision = await d.licence();
  } catch {
    d.log?.("licence_unreadable", {});
    return "unknown_licence";
  }

  if (decision.allowed || !isRevoked(decision)) {
    if (!suspendedAt) return "ok";
    // Licencia de nuevo vigente (o en un estado que no es revocación): recuperar el servicio
    if (!decision.allowed) return "ok";
    try {
      await d.resubscribe();
    } catch {
      d.log?.("resubscribe_failed", {});
      return "retry";
    }
    await d.mark({ licenceSuspendedAt: "" });
    d.log?.("recovered", {});
    return "recovered";
  }

  // Revocada
  if (suspendedAt) {
    const days = Number(v.purgeDays ?? "") || 0;
    if (days > 0 && d.now() - suspendedAt >= days * DAY_MS) {
      try {
        await d.purge();
      } catch {
        d.log?.("purge_failed", {});
        return "retry";
      }
      d.log?.("purged", { days });
      return "purged";
    }
    return "already_suspended";
  }

  let res: { ok: boolean };
  try {
    res = await d.unsubscribe();
  } catch {
    d.log?.("unsubscribe_failed", {});
    return "retry";
  }
  if (!res.ok) {
    d.log?.("unsubscribe_pending", {});
    return "retry";
  }
  try {
    await d.pauseAi();
  } catch {
    // La IA ya no recibe mensajes (la app está desuscrita y el webhook rechaza sin licencia): se reintentará
  }
  await d.mark({ licenceSuspendedAt: String(d.now()) });
  d.log?.("suspended", { status: decision.status });
  return "suspended";
}
