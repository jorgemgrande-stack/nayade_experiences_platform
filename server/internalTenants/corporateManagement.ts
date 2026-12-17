/**
 * Guarda común de los permisos corporativos de GESTIÓN por área (telefonía, WhatsApp IA…) en la empresa interna.
 * Una sola implementación; cada área solo aporta su clasificación de rutas (`ManagementArea`). Ver
 * docs/telefonia-permiso-gestion-corporativa.md y docs/whatsapp-ai-permiso-gestion-corporativa.md.
 *
 *  - Licencia y rol de panel son independientes y NO los sustituye la capacidad (los comprueban `adminProcedure` y la puerta de cada módulo).
 *  - Denegar por defecto: sin sesión corporativa válida (entrada local, cookie ajena, caducada o revocada) se deniega la gestión.
 *  - Estado de permisos no verificable (plano de control sin respuesta, #1415): se consulta con lo último conocido, pero no se gestiona (mutaciones).
 *  - Empresas clientes y soporte delegado no cambian. La revocación en sesión abierta es la de `_core/corporate/currentCaps.ts`.
 */
import type { CorporateCapability } from "./capabilities";

export class ManagementCapabilityError extends Error {
  constructor(readonly appCode: string, message: string) {
    super(message);
    this.name = "ManagementCapabilityError";
  }
}

export interface ManagementArea {
  id: string;
  capability: CorporateCapability;
  /** Filtro barato por nombre de ruta: ¿puede esta ruta ser de esta área? */
  mayApply(path: string): boolean;
  /** Algunas rutas genéricas (p. ej. integraciones) dependen de su entrada. */
  needsInput?(path: string): boolean;
  /** ¿Es de gestión? Todo lo que no esté en la lista cerrada de equipo/consulta de la propia área lo es (fail-closed). */
  isManagement(path: string, input?: unknown): boolean;
  denied(): ManagementCapabilityError;
}

export type CorporateSession = { caps: ReadonlySet<CorporateCapability>; verified?: boolean } | null | undefined;

/** Área cuya gestión exige la capacidad para esta ruta (o null si la ruta no es de gestión de ninguna). */
export function managementAreaFor(areas: readonly ManagementArea[], path: string, input?: unknown): ManagementArea | null {
  return areas.find((a) => a.mayApply(path) && a.isManagement(path, input)) ?? null;
}

export const managementAllowed = (corporate: CorporateSession, capability: CorporateCapability): boolean => !!corporate && corporate.caps.has(capability);
