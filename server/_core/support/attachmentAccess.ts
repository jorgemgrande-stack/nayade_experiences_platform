/**
 * Control por empresa de los adjuntos de soporte (piloto y despliegue gradual).
 *
 * `CP_SUPPORT_ATTACHMENTS=on` es una capacidad GLOBAL del servidor; este control decide para QUÉ EMPRESAS está permitida.
 * Reglas:
 *  - DENEGACIÓN POR DEFECTO: una empresa solo tiene adjuntos si figura expresamente en la lista. Sin lista, con la lista
 *    ilegible o si el almacén falla, la respuesta es «no» (falla cerrado).
 *  - REVOCABLE al instante y sin desplegar: es un ajuste versionado del CRM (clave `support.attachments.tenants`) con
 *    historial; quitar una empresa corta subida, descarga, rescaneo y mensajes con adjuntos de esa empresa en la
 *    siguiente petición. Los archivos ya subidos se conservan (se pueden retirar), no se borran al revocar.
 *  - Todo el control es de servidor: ni el cliente ni el panel de la empresa pueden saltárselo.
 *  - Sin migración: reutiliza `crm_settings`.
 */
import { z } from "zod";
import type { SettingsStore } from "../../crm/leadNotices";

export const ATTACHMENT_TENANTS_KEY = "support.attachments.tenants";
/** Tope deliberado: es un control de piloto, no un sustituto de la activación general. */
export const MAX_ATTACHMENT_TENANTS = 10;

const tenantId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);
const entrySchema = z.object({ tenantId, enabledBy: z.string().min(1).max(120), enabledAt: z.number().int(), reason: z.string().min(1).max(500) }).strict();
export const attachmentTenantsSchema = z.array(entrySchema).max(MAX_ATTACHMENT_TENANTS);
export type AttachmentTenantEntry = z.infer<typeof entrySchema>;

export class AttachmentAccessError extends Error {
  constructor(public readonly code: "invalid_input" | "limit", message: string) {
    super(message);
  }
}

export class AttachmentAccess {
  /** `gate`: condición global adicional (p. ej. análisis antivirus activado); si falla o lanza, la respuesta es «no». */
  constructor(private d: { settings: SettingsStore; now?: () => number; gate?: () => Promise<boolean> }) {}

  async state(): Promise<{ tenants: AttachmentTenantEntry[]; version: number }> {
    const row = await this.d.settings.get(ATTACHMENT_TENANTS_KEY);
    const parsed = attachmentTenantsSchema.safeParse(row?.value ?? []);
    return { tenants: parsed.success ? parsed.data : [], version: row?.version ?? 0 };
  }

  /** ¿Puede esta empresa usar adjuntos? Cualquier fallo es «no». */
  async allowed(tenant: string): Promise<boolean> {
    try {
      if (this.d.gate && (await this.d.gate()) !== true) return false;
      return (await this.state()).tenants.some((t) => t.tenantId === tenant);
    } catch {
      return false;
    }
  }

  /** Alta o baja de una empresa (versión esperada para no pisar a otra persona). La baja es inmediata. */
  async set(raw: { tenantId: string; enabled: boolean; reason: string }, expectedVersion: number, by: string): Promise<{ tenants: AttachmentTenantEntry[]; version: number }> {
    const t = tenantId.safeParse(raw.tenantId);
    if (!t.success) throw new AttachmentAccessError("invalid_input", "Empresa no válida");
    const reason = raw.reason.trim();
    if (reason.length < 10) throw new AttachmentAccessError("invalid_input", "Indica el motivo (mínimo 10 caracteres)");
    const cur = await this.state();
    const others = cur.tenants.filter((x) => x.tenantId !== t.data);
    let next = others;
    if (raw.enabled) {
      if (others.length >= MAX_ATTACHMENT_TENANTS) throw new AttachmentAccessError("limit", `Máximo ${MAX_ATTACHMENT_TENANTS} empresas con adjuntos a la vez`);
      next = [...others, { tenantId: t.data, enabledBy: by, enabledAt: (this.d.now ?? Date.now)(), reason }];
    }
    const row = await this.d.settings.save(ATTACHMENT_TENANTS_KEY, next, expectedVersion, by, `${raw.enabled ? "alta" : "baja"} ${t.data}: ${reason}`.slice(0, 480), (this.d.now ?? Date.now)());
    return { tenants: next, version: row.version };
  }
}
