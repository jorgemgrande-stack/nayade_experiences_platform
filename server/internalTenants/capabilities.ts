/**
 * Permisos granulares de Mi Big Elephant (empresa corporativa interna).
 *
 * Reutilizan el sistema de autorización del plano de control (rol del operador → permisos, calculado en cada petición)
 * y le añaden dos cosas: (1) capacidades propias de lo corporativo, independientes de los permisos globales de
 * administración SaaS (`entitlements:write`, `operators:write`…), y (2) ajustes por persona (conceder o retirar una
 * capacidad concreta sobre lo que da su rol). Así un comercial puede editar contenido de Studio, o consultar consumos,
 * sin ser administrador de la plataforma, y un administrador puede quedarse sin autorizar operaciones con coste.
 *
 * El superadministrador siempre las tiene todas (no se le puede dejar sin acceso a su propia empresa).
 * En la empresa interna, la entrada al panel traduce estas capacidades al rol del empleado en el panel (ver `panelRoleFor`).
 */
export const CORPORATE_CAPABILITIES = [
  "modules.view",
  "modules.manage",
  "connectors.configure",
  "studio.admin",
  "content.edit",
  "content.publish",
  "catalog.edit",
  "catalog.publish",
  "catalog.admin",
  "comms.manage",
  "usage.view",
  "budgets.manage",
  "credentials.manage",
  "cost.authorize",
  "telephony.manage",
  "whatsapp.manage",
] as const;
export type CorporateCapability = (typeof CORPORATE_CAPABILITIES)[number];

export const CAPABILITY_LABEL: Record<CorporateCapability, { label: string; help: string }> = {
  "modules.view": { label: "Consultar módulos", help: "Ver el catálogo, los módulos activos y su estado." },
  "modules.manage": { label: "Activar y desactivar módulos", help: "Activar o retirar módulos y conectores de la empresa propia." },
  "connectors.configure": { label: "Configurar conectores", help: "Poner en marcha un conector: ajustes, vinculación y estado operativo." },
  "studio.admin": { label: "Administrar Studio", help: "Borrado definitivo de páginas y archivos, dominios, redirecciones, SEO y ajustes del sitio. Es lo único que permite esas acciones críticas." },
  "content.edit": { label: "Editar contenidos", help: "Crear páginas, modificar contenidos, guardar borradores y previsualizar. No publica." },
  "content.publish": { label: "Publicar contenidos", help: "Publicar y despublicar páginas (también menús, portada y carrusel). Los cambios se aplican al volver a entrar." },
  "catalog.edit": { label: "Editar el catálogo", help: "Crear y modificar productos, servicios, categorías, variantes, precios, lugares de servicio y descuentos. No cambia lo que ve el público." },
  "catalog.publish": { label: "Publicar el catálogo", help: "Activar o desactivar productos, categorías, lugares y descuentos para el público." },
  "catalog.admin": { label: "Administrar el catálogo", help: "Borrado definitivo de productos, categorías, lugares, variantes y descuentos." },
  "comms.manage": { label: "Gestionar comunicaciones", help: "Campañas, mensajería y comunicaciones con clientes." },
  "usage.view": { label: "Consultar consumos", help: "Ver consumos, costes y alertas de la empresa propia." },
  "budgets.manage": { label: "Administrar presupuestos", help: "Fijar presupuestos mensuales y umbrales de alerta." },
  "credentials.manage": { label: "Gestionar credenciales", help: "Guardar y rotar las credenciales de los conectores." },
  "cost.authorize": { label: "Autorizar operaciones con coste", help: "Aceptar costes de terceros al activar módulos o conectores." },
  "whatsapp.manage": { label: "Administrar WhatsApp IA", help: "Conexión con Meta, credenciales, configuración y conocimiento de la IA de WhatsApp. Es independiente de la licencia y no se concede por defecto a administración; atender la bandeja no la necesita." },
  "telephony.manage": { label: "Gestionar telefonía", help: "Numeración, centralita, SMS, voz, conexión de la cuenta y revisión del consumo de llamadas. Es independiente de la licencia Phone/Voice y no se concede por defecto a administración: se da a cada persona de forma explícita." },
};

export const isCapability = (v: unknown): v is CorporateCapability => typeof v === "string" && (CORPORATE_CAPABILITIES as readonly string[]).includes(v);

type Role = "superadmin" | "admin" | "sales" | "support" | "readonly";

/** Lo que da cada rol del CRM por defecto. Ninguna capacidad exige un permiso global de administración SaaS. */
export const ROLE_DEFAULT_CAPABILITIES: Record<Role, readonly CorporateCapability[]> = {
  superadmin: CORPORATE_CAPABILITIES,
  // Gestionar telefonía no se concede por defecto (denegar por defecto): solo el superadministrador o un ajuste explícito por persona
  admin: CORPORATE_CAPABILITIES.filter((c) => c !== "telephony.manage" && c !== "whatsapp.manage"),
  sales: ["modules.view", "content.edit", "catalog.edit", "comms.manage", "usage.view"],
  support: ["modules.view"],
  readonly: ["modules.view", "usage.view"],
};

export type CapabilityOverrides = Partial<Record<CorporateCapability, boolean>>;

/** Rol por defecto + ajustes de la persona. El superadministrador no admite ajustes a la baja. */
export function effectiveCapabilities(role: string, overrides: CapabilityOverrides = {}): Set<CorporateCapability> {
  const base = new Set<CorporateCapability>(ROLE_DEFAULT_CAPABILITIES[role as Role] ?? []);
  if (role === "superadmin") return base;
  for (const [cap, allowed] of Object.entries(overrides)) {
    if (!isCapability(cap)) continue;
    if (allowed) base.add(cap);
    else base.delete(cap);
  }
  return base;
}

/**
 * Capacidad que exige abrir cada pantalla de módulo (por prefijo de ruta del panel); sin regla = basta `modules.view`.
 * Studio exige administrar o editar/publicar contenidos; comunicaciones, `comms.manage`.
 */
export function entryRequirement(path: string | null): CorporateCapability[] | null {
  if (!path) return null;
  if (path.startsWith("/admin/configuracion/dominios") || path.startsWith("/admin/configuracion/marca")) return ["studio.admin"];
  if (path.startsWith("/admin/studio") || path.startsWith("/admin/cms")) return ["studio.admin", "content.edit", "content.publish"];
  if (/^\/admin\/(productos|marketing\/(descuentos|codigos-descuento))/.test(path)) return ["catalog.edit", "catalog.publish", "catalog.admin"];
  if (/^\/admin\/(whatsapp|campanas|campaigns|newsletter|comunicaciones|mensajeria)/.test(path)) return ["comms.manage"];
  return null;
}

/**
 * Rol del empleado en el panel de la empresa interna al crearlo en su primera entrada (un usuario que ya existe conserva el suyo).
 * Solo administrar Studio da administrador del panel. Editar y publicar contenidos NO lo dan: viajan como capacidades firmadas en la
 * sesión (ver `studioPermissions.ts`) y el servidor de Studio las exige procedimiento a procedimiento; así quien publica no hereda
 * los ajustes, usuarios ni dominios del resto del panel. Editar, publicar o gestionar comunicaciones → equipo (`agente`); solo consulta → solo lectura.
 */
export function panelRoleFor(caps: ReadonlySet<CorporateCapability>): "admin" | "agente" | "readonly" {
  if (caps.has("studio.admin")) return "admin";
  if (caps.has("content.edit") || caps.has("content.publish") || caps.has("catalog.edit") || caps.has("catalog.publish") || caps.has("catalog.admin") || caps.has("comms.manage") || caps.has("connectors.configure")) return "agente";
  return "readonly";
}

export interface CapabilityStore {
  /** Ajustes de una persona (solo los que se apartan del rol). */
  get(operatorId: number): Promise<CapabilityOverrides>;
  all(): Promise<Record<number, CapabilityOverrides>>;
  /** `null` borra el ajuste (vuelve a lo que da el rol). */
  set(operatorId: number, cap: CorporateCapability, allowed: boolean | null, actor: string, at: number): Promise<void>;
}

export class MemoryCapabilityStore implements CapabilityStore {
  private rows = new Map<number, CapabilityOverrides>();
  async get(id: number) {
    return { ...(this.rows.get(id) ?? {}) };
  }
  async all() {
    return Object.fromEntries(Array.from(this.rows.entries()).map(([k, v]) => [k, { ...v }]));
  }
  async set(id: number, cap: CorporateCapability, allowed: boolean | null) {
    const cur = { ...(this.rows.get(id) ?? {}) };
    if (allowed === null) delete cur[cap];
    else cur[cap] = allowed;
    this.rows.set(id, cur);
  }
}

import type mysql from "mysql2/promise";
const noTable = (e: unknown) => (e as { code?: string }).code === "ER_NO_SUCH_TABLE";

export class MysqlCorporateCapabilityStore implements CapabilityStore {
  constructor(private pool: mysql.Pool) {}
  async all() {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT operator_id, capability, allowed FROM internal_corporate_capabilities");
      const out: Record<number, CapabilityOverrides> = {};
      for (const r of rows) if (isCapability(r.capability)) (out[Number(r.operator_id)] ??= {})[r.capability] = !!r.allowed;
      return out;
    } catch (e) {
      if (noTable(e)) return {};
      throw e;
    }
  }
  async get(id: number) {
    return (await this.all())[id] ?? {};
  }
  async set(id: number, cap: CorporateCapability, allowed: boolean | null, actor: string, at: number) {
    if (allowed === null) await this.pool.query("DELETE FROM internal_corporate_capabilities WHERE operator_id = ? AND capability = ?", [id, cap]);
    else
      await this.pool.query(
        "INSERT INTO internal_corporate_capabilities (operator_id, capability, allowed, updated_by, updated_at) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE allowed = VALUES(allowed), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)",
        [id, cap, allowed ? 1 : 0, actor, at],
      );
  }
}
