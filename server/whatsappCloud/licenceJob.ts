/**
 * Tarea `whatsapp-licence`: cada hora, por empresa, aplica el ciclo de vida de WhatsApp IA según su licencia
 * (ver ./licenceLifecycle.ts). Incluye empresas suspendidas o en solo lectura: son justo las que hay que revisar.
 *
 *  - Idempotente: una pasada sin cambios de licencia no hace nada (ni llamadas a Meta).
 *  - Límite por pasada: como mucho `MAX_META_ACTIONS_PER_HOUR` acciones sobre Meta (suspender, recuperar o purgar) por hora
 *    y proceso; el resto de empresas esperan a la hora siguiente. Evita una avalancha de llamadas si cambian muchas licencias a la vez.
 *  - Flag global `whatsapp_licence_lifecycle_enabled` (activa por defecto); la purga de credenciales, desactivada por defecto.
 */
import { scheduleTenantInterval } from "../_core/tenantRegistry/scheduler";
import { reconcileWhatsappLicence, type LifecycleDeps, type LifecycleOutcome } from "./licenceLifecycle";

export const WHATSAPP_LICENCE_JOB = "whatsapp-licence";
export const WHATSAPP_LICENCE_FLAG = "whatsapp_licence_lifecycle_enabled";
export const MAX_META_ACTIONS_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

let windowStart = 0;
let actions = 0;

/** Pasada de una empresa con el límite de acciones sobre Meta. `deps` se construye ya dentro del contexto de la empresa. */
export async function runWhatsappLicencePass(deps: LifecycleDeps, now: number = Date.now()): Promise<LifecycleOutcome | "deferred"> {
  if (now - windowStart >= HOUR_MS) {
    windowStart = now;
    actions = 0;
  }
  if (actions >= MAX_META_ACTIONS_PER_HOUR) return "deferred";
  const outcome = await reconcileWhatsappLicence(deps);
  if (outcome === "suspended" || outcome === "recovered" || outcome === "purged") actions++;
  return outcome;
}

/** Solo para pruebas. */
export function resetWhatsappLicenceWindow(): void {
  windowStart = 0;
  actions = 0;
}

export function startWhatsappLicenceJob(): void {
  console.log("[Jobs] Iniciando whatsapp-licence (cada hora)");
  scheduleTenantInterval(
    WHATSAPP_LICENCE_JOB,
    HOUR_MS,
    5 * 60_000,
    async () => {
      const { lifecycleDeps } = await import("./runtime");
      return runWhatsappLicencePass(lifecycleDeps());
    },
    { includeReadOnly: true },
  );
}
