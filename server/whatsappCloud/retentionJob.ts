/**
 * Tarea `whatsapp-retention`: una vez al día, por empresa, elimina las conversaciones más antiguas que el plazo de
 * retención que esa empresa haya configurado (`retentionDays`). DESACTIVADA por defecto en la plataforma
 * (flag `whatsapp_retention_enabled` = false): hasta que Dirección apruebe la política y la active no borra nada.
 * Sin plazo configurado (0), tampoco. Máximo 200 conversaciones por empresa y pasada.
 */
import { scheduleTenantInterval } from "../_core/tenantRegistry/scheduler";

export const WHATSAPP_RETENTION_JOB = "whatsapp-retention";
export const WHATSAPP_RETENTION_FLAG = "whatsapp_retention_enabled";
const DAY_MS = 86_400_000;

export function startWhatsappRetentionJob(): void {
  console.log("[Jobs] Iniciando whatsapp-retention (cada día)");
  scheduleTenantInterval(
    WHATSAPP_RETENTION_JOB,
    DAY_MS,
    30 * 60_000,
    async () => {
      const [{ privacyDeps }, { runRetentionPass }] = await Promise.all([import("./runtime"), import("./privacy")]);
      return runRetentionPass(privacyDeps());
    },
    { includeReadOnly: true },
  );
}
