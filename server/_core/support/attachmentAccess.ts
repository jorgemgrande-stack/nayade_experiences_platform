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

/**
 * ALCANCE por empresa (decisión separada de la puerta global y del modo sin análisis).
 *  - `listed` (por defecto): solo las empresas dadas de alta una a una.
 *  - `all`: TODAS las empresas, de forma TEMPORAL (máx. 30 días, caduca solo), por decisión expresa de un superadmin.
 *  - Las DENEGACIONES expresas (empresa excluida con motivo) mandan siempre, también sobre `all` y sobre las altas.
 *  - Cualquier fallo al leer el alcance es «no» para todas (falla cerrado).
 */
export const ATTACHMENT_SCOPE_KEY = "support.attachments.scope";
export const MAX_SCOPE_MS = 30 * 24 * 3600_000;
export const MAX_DENIED_TENANTS = 50;
const deniedSchema = z.object({ tenantId, by: z.string().min(1).max(120), at: z.number().int(), reason: z.string().min(1).max(500) }).strict();
const scopeSchema = z.object({ mode: z.enum(["listed", "all"]), by: z.string().min(1).max(120), at: z.number().int(), reason: z.string().min(1).max(500), expiresAt: z.number().int().nullable(), denied: z.array(deniedSchema).max(MAX_DENIED_TENANTS) }).strict();
export type ScopeSetting = z.infer<typeof scopeSchema>;
export type DeniedTenantEntry = z.infer<typeof deniedSchema>;
export type ScopeAction = "enable_all" | "disable_all" | "deny" | "undeny";
export interface ScopeState { mode: "listed" | "all"; /** `all` vigente (no caducado) */ allActive: boolean; expiresAt: number | null; by: string | null; at: number | null; reason: string | null; denied: DeniedTenantEntry[]; version: number }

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

  private now = () => (this.d.now ?? Date.now)();

  /** Alcance vigente. Lanza si el ajuste existe pero está corrupto (quien llama falla cerrado). */
  async scope(): Promise<ScopeState> {
    const row = await this.d.settings.get(ATTACHMENT_SCOPE_KEY);
    if (!row) return { mode: "listed", allActive: false, expiresAt: null, by: null, at: null, reason: null, denied: [], version: 0 };
    const p = scopeSchema.parse(row.value);
    return { mode: p.mode, allActive: p.mode === "all" && p.expiresAt !== null && p.expiresAt > this.now(), expiresAt: p.expiresAt, by: p.by, at: p.at, reason: p.reason, denied: p.denied, version: row.version };
  }

  /** ¿Puede esta empresa usar adjuntos? Puerta global → denegaciones expresas → «todas» vigente → alta individual. Cualquier fallo es «no». */
  async allowed(tenant: string): Promise<boolean> {
    try {
      if (this.d.gate && (await this.d.gate()) !== true) return false;
      const sc = await this.scope();
      if (sc.denied.some((x) => x.tenantId === tenant)) return false;
      if (sc.allActive) return true;
      return (await this.state()).tenants.some((t) => t.tenantId === tenant);
    } catch {
      return false;
    }
  }

  /** Cambia el alcance: habilitar/cerrar «todas las empresas» (30 días) o añadir/quitar una denegación expresa. */
  async setScope(action: ScopeAction, raw: { tenantId?: string; reason: string }, expectedVersion: number, by: string): Promise<ScopeState> {
    const reason = raw.reason.trim();
    if (reason.length < 10) throw new AttachmentAccessError("invalid_input", "Indica el motivo (mínimo 10 caracteres)");
    const cur = await this.scope();
    const now = this.now();
    let mode = cur.mode;
    let expiresAt = cur.expiresAt;
    let denied = cur.denied;
    if (action === "enable_all") {
      mode = "all";
      expiresAt = now + MAX_SCOPE_MS;
    } else if (action === "disable_all") {
      mode = "listed";
      expiresAt = null;
    } else {
      const t = tenantId.safeParse(raw.tenantId);
      if (!t.success) throw new AttachmentAccessError("invalid_input", "Empresa no válida");
      denied = denied.filter((x) => x.tenantId !== t.data);
      if (action === "deny") {
        if (denied.length >= MAX_DENIED_TENANTS) throw new AttachmentAccessError("limit", `Máximo ${MAX_DENIED_TENANTS} empresas excluidas`);
        denied = [...denied, { tenantId: t.data, by, at: now, reason }];
      }
    }
    const value: ScopeSetting = { mode, by, at: now, reason, expiresAt, denied };
    const note = `${action}${raw.tenantId ? ` ${raw.tenantId}` : ""}: ${reason}`.slice(0, 480);
    const row = await this.d.settings.save(ATTACHMENT_SCOPE_KEY, value, expectedVersion, by, note, now);
    return { mode, allActive: mode === "all" && expiresAt !== null && expiresAt > now, expiresAt, by, at: now, reason, denied, version: row.version };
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
