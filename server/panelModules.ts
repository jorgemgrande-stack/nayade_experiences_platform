/**
 * Módulos y ampliaciones en el panel de la empresa: el catálogo publicado (plano de control) cruzado con las licencias
 * de ESTA empresa. Pura: no consulta nada ni cambia nada.
 */
import type { ConnectState } from "../shared/connectMarketplace";
import type { CapabilityGrant } from "./_core/capabilities/model";
import { effectiveStatus } from "./subscriptionOverview";

export type PanelModuleState = "active" | "pending_setup" | "activating" | "incident" | "read_only" | "available" | "on_request" | "in_preparation" | "coming_soon";

export interface PanelCatalogItemView {
  key: string;
  name: string;
  family: string;
  kind: "module" | "quantity";
  metric: string | null;
  step: number | null;
  commercialStatus: "coming_soon" | "in_preparation" | "on_request" | "available";
  capabilities: string[];
  monthly: { amountCents: number; currency: string; taxIncluded: boolean; unit: string | null } | null;
  purchasable: boolean;
  /** Cupos de alumnos de Academy entre los que se elige. */
  tiers?: Array<{ key: string; name: string; students?: number; credits?: number; monthly: { amountCents: number; currency: string; taxIncluded: boolean; unit: string | null } | null; purchasable: boolean }>;
  /** Por qué no se puede contratar en línea. */
  blockedReason?: string;
}

export interface PanelModule extends PanelCatalogItemView {
  state: PanelModuleState;
  /** Módulo contratado aparte (suscripción de módulos) y sin baja programada: se puede dar de baja desde el panel. */
  removable?: boolean;
  /** Dónde lleva «Gestionar» (solo lo que la empresa ya tiene y Elephant Connect sabe abrir). */
  manageHref?: string;
}

/** Lo que Elephant Connect dice de un producto para esta empresa. */
export interface PanelConnectState {
  state: ConnectState;
  openPath: string | null;
}

/** Origen de las licencias de un módulo comprado junto a un plan concedido (server/courtesyModules). */
const MODULE_PURCHASE_SOURCE = "module-purchase:";

export interface PanelModules {
  purchasesEnabled: boolean;
  modules: PanelModule[];
}

/**
 * Estado de cada módulo para esta empresa:
 *  - `active`: todas sus capacidades activas; `read_only`: todas visibles y alguna en solo lectura.
 *  - `pending_setup`, `activating`, `incident`: contratado y aún sin poder usarse.
 *  - Con `connect`, manda el estado de Elephant Connect (el mismo cálculo, también para los paquetes): lo que allí consta
 *    como contratado no se ofrece aquí.
 *  - Si no lo tiene: su estado comercial (`available`, `on_request`, `in_preparation`, `coming_soon`).
 * Las ampliaciones por cantidad siempre muestran su estado comercial (se compran por unidades).
 */
export function panelModules(
  catalog: { purchasesEnabled: boolean; items: PanelCatalogItemView[] },
  grants: CapabilityGrant[],
  now: number,
  connect: ReadonlyMap<string, PanelConnectState> = new Map(),
): PanelModules {
  const own = (item: PanelCatalogItemView): PanelModule => {
    if (item.kind === "module" && item.capabilities.length > 0) {
      const states = item.capabilities.map((c) => effectiveStatus(grants, c, now));
      if (states.every((s) => s === "active")) {
        const removable = item.capabilities.every((c) => grants.some((g) => g.capabilityId === c && g.status === "active" && g.validUntil === null && g.source.startsWith(MODULE_PURCHASE_SOURCE)));
        return { ...item, state: "active", purchasable: false, ...(removable ? { removable: true } : {}) };
      }
      if (states.every((s) => s === "active" || s === "read_only")) return { ...item, state: "read_only", purchasable: false };
      if (states.every((s) => s === "active" || s === "pending_setup")) return { ...item, state: "pending_setup", purchasable: false };
    }
    return { ...item, state: item.commercialStatus };
  };
  const modules = catalog.items.map((item): PanelModule => {
    const mine = own(item);
    const c = item.kind === "module" ? connect.get(item.key) : undefined;
    if (!c || mine.state === "read_only") return mine;
    // Contratación asistida: Connect la ofrece «bajo solicitud» aunque el catálogo diga «en preparación»
    if (c.state === "on_request" && mine.state !== "active") return { ...mine, state: "on_request", purchasable: false };
    if (c.state !== "active" && c.state !== "pending_setup" && c.state !== "activating" && c.state !== "incident") return mine;
    const manage = c.state === "active" || c.state === "pending_setup" ? { manageHref: c.openPath ?? `/admin/ampliar/${item.key}` } : {};
    return { ...mine, state: c.state, purchasable: false, ...manage };
  });
  return { purchasesEnabled: catalog.purchasesEnabled, modules };
}
