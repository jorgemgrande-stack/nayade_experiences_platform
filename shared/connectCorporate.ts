/**
 * Elephant Connect en la empresa corporativa interna (Mi Big Elephant).
 *
 * PRINCIPIO (permanente): hay UN solo marketplace, el de Elephant Core (`/admin/ampliar`). La empresa interna lo usa con el
 * mismo código, las mismas fichas, imágenes, buscador y filtros que los clientes. Lo único que cambia es el CONTEXTO, que
 * decide el servidor (`connect.catalog → corporate`): qué acción ofrece cada producto, cómo se presenta el precio y adónde
 * lleva la acción (la activación corporativa vive en el CRM, con permisos por empleado, autorización de costes externos y
 * auditoría). Nada de esto es accesible a un cliente comercial: sin `corporate` en la vista, todo funciona como siempre.
 *
 * Lógica pura (sin consultas): la usan el servidor (qué contexto devuelve) y el panel (qué botón y qué texto pintar).
 */
import { isNotYetSellable, type ConnectState } from "./connectMarketplace";

/** Contexto corporativo del marketplace (solo lo envía el servidor a la empresa interna). */
export interface CorporateConnectView {
  /** Dirección del CRM para gestionar un producto (activar, configurar, desactivar), o null si el contexto no la conoce. */
  manageBase: string | null;
  /** El empleado puede activar y desactivar módulos (permiso corporativo «modules.manage»). */
  canManage: boolean;
}

/** Acciones corporativas, en correspondencia con las comerciales (todas llevan al CRM o a la ficha; ninguna cobra). */
export type CorporateActionKind = "activate" | "activate_configure" | "configure_capacity" | "manage" | "requirements" | "view" | "none";

export interface CorporateAction {
  kind: CorporateActionKind;
  /** Texto del botón (vacío con `none`). */
  label: string;
  /** Destino en el CRM (null si no lo hay: solo se muestra la ficha). */
  href: string | null;
}

/** Equivalencias de textos: acción comercial → acción corporativa (se muestran en el informe y las usa la prueba). */
export const CORPORATE_LABELS = {
  activate: "Activar", // Contratar ahora
  activate_configure: "Activar y configurar", // Contratar e iniciar implantación
  configure_capacity: "Configurar capacidad", // Elegir cupo y contratar
  active: "Activo", // Contratado
  manage: "Gestionar", // Renovar / Gestionar
  requirements: "Consultar requisitos", // Solicitar información
  view: "Ver ficha", // Ver ficha
} as const;

/** Estado en palabras corporativas (no hay contratación: se activa). */
export const CORPORATE_STATE_SHORT: Record<ConnectState, string> = {
  available: "Disponible para activar",
  active: "Activo",
  pending_setup: "Activo · falta configurar",
  activating: "Activándose",
  not_eligible: "No disponible",
  on_request: "Bajo solicitud",
  coming_soon: "Próximamente",
  incident: "Con incidencia",
};

export interface CorporateItemFacts {
  key: string;
  state: ConnectState;
  kind: "module" | "quantity";
  /** Se puede activar hoy (producto técnicamente disponible y a la venta o a petición con activación directa). */
  purchasable: boolean;
  assisted?: unknown | null;
  tiers?: readonly unknown[] | null;
  openPath?: string | null;
}

const crmItem = (base: string | null, key: string) => (base ? `${base.replace(/\/$/, "")}/${encodeURIComponent(key)}` : null);

/**
 * Acción principal en el contexto corporativo. Misma matriz de estados que la comercial (`primaryAction`), sin compra:
 *  - Activo / pendiente de configurar → «Gestionar» (su pantalla operativa; sin ruta propia, la gestión en el CRM).
 *  - Disponible → «Activar» (con asistente de implantación: «Activar y configurar»; con cupos: «Configurar capacidad»).
 *  - Bajo solicitud → «Consultar requisitos» (la ficha con requisitos y dependencias); próximamente → sin acción.
 * Sin permiso de gestión no hay acciones que cambien nada: solo «Ver ficha».
 */
export function corporateAction(item: CorporateItemFacts, view: CorporateConnectView): CorporateAction {
  if (item.state === "active" || item.state === "pending_setup") {
    if (item.openPath) return { kind: "manage", label: CORPORATE_LABELS.manage, href: item.openPath };
    return view.canManage && view.manageBase ? { kind: "manage", label: CORPORATE_LABELS.manage, href: crmItem(view.manageBase, item.key) } : { kind: "none", label: "", href: null };
  }
  if (item.state === "activating" || item.state === "incident") return { kind: "none", label: "", href: null };
  if (item.state === "coming_soon" || item.state === "not_eligible") return { kind: "none", label: "", href: null };
  if (item.state === "on_request") return { kind: "requirements", label: CORPORATE_LABELS.requirements, href: null };
  // Disponible
  if (!view.canManage || !view.manageBase) return { kind: "view", label: CORPORATE_LABELS.view, href: null };
  if (item.tiers && item.tiers.length > 0) return { kind: "configure_capacity", label: CORPORATE_LABELS.configure_capacity, href: crmItem(view.manageBase, item.key) };
  if (item.assisted) return { kind: "activate_configure", label: CORPORATE_LABELS.activate_configure, href: crmItem(view.manageBase, item.key) };
  return { kind: "activate", label: CORPORATE_LABELS.activate, href: crmItem(view.manageBase, item.key) };
}

/** Un precio publicado del catálogo, tal como llega al panel (solo se usa su importe mensual de referencia). */
export interface ReferencePrice {
  amountCents: number;
  currency: string;
  kind: string;
}

export interface CorporatePriceNote {
  /** Siempre: la empresa interna no paga ni se factura. */
  included: "Incluido en tu licencia corporativa";
  /** Precio comercial de referencia verificable del catálogo (null si el producto no publica precio). */
  reference: ReferencePrice | null;
  /** Costes externos que asume Big Elephant (texto del catálogo), distintos del valor comercial equivalente. */
  externalCosts: string | null;
}

/**
 * Presentación del precio en la empresa interna: el valor comercial de referencia NO es un cargo («Incluido en tu licencia
 * corporativa») y los costes externos reales (Meta, Vapi, proveedores…) se muestran aparte, porque sí los paga Big Elephant.
 */
export function corporatePriceNote(item: { prices: readonly ReferencePrice[]; thirdPartyCosts: string | null }): CorporatePriceNote {
  const monthly = item.prices.find((p) => p.kind === "monthly") ?? item.prices[0] ?? null;
  return { included: "Incluido en tu licencia corporativa", reference: monthly, externalCosts: item.thirdPartyCosts?.trim() ? item.thirdPartyCosts.trim() : null };
}

/** Textos del estado de un producto en la empresa corporativa (tabla de Dirección 16/12/2026). */
export const CORPORATE_STATE_LABELS = {
  available: "Disponible",
  pilot: "Piloto interno",
  granted: "Activado",
  pending_setup: "Pendiente de configuración",
  active: "Activo",
  coming_soon: "Próximamente",
  in_preparation: "En preparación",
  requires_setup: "Requiere configuración",
} as const;

export interface CorporateStateInput {
  key: string;
  state: ConnectState;
  /** Claves de los productos de los que depende. */
  dependencies: readonly string[];
  /** Desarrollo técnico del producto (catálogo central); sin el dato se conserva el estado comercial. */
  technical?: string | null;
  /** El servicio responde de verdad (comprobación del conector). `false` = concedido pero sin servicio; null/ausente = sin dato. */
  serviceReady?: boolean | null;
  /** Estado comercial publicado: lo que está en preparación o próximamente no se ofrece activar (salvo piloto). */
  commercialStatus?: string | null;
}

/** Filtros del escaparate corporativo (sustituyen a «Bajo solicitud» y «Contratados», que son comerciales). */
export type CorporateKind = "active" | "available" | "pilot" | "pending" | "upcoming";
export type CorporateFilter = "all" | CorporateKind;

export const CORPORATE_FILTERS: ReadonlyArray<{ id: CorporateFilter; label: string }> = [
  { id: "all", label: "connect.filters.all" },
  { id: "active", label: "connect.filtersCorporate.active" },
  { id: "available", label: "connect.filtersCorporate.available" },
  { id: "pilot", label: "connect.filtersCorporate.pilot" },
  { id: "pending", label: "connect.filtersCorporate.pending" },
  { id: "upcoming", label: "connect.filtersCorporate.upcoming" },
];

export interface CorporateStateResult {
  /** Estado que se usa para decidir la acción (no es el comercial). */
  state: ConnectState;
  label: string;
  /** Grupo de filtro corporativo; null si el producto no pertenece a ninguno (p. ej. no disponible o en incidencia). */
  kind: CorporateKind | null;
}

/** Filtra por grupo corporativo (los productos sin grupo solo aparecen en «Todos»). */
export function filterByCorporateKind<T extends { corporateKind?: CorporateKind | null }>(items: T[], filter: CorporateFilter): T[] {
  return filter === "all" ? items : items.filter((i) => i.corporateKind === filter);
}

/**
 * Estado visible de un producto PARA LA EMPRESA CORPORATIVA, independiente del estado comercial de los clientes:
 *  - licencia concedida y sin configuración pendiente → «Activo» (el mismo criterio de «operativo» que la gestión del CRM);
 *    con configuración pendiente → «Pendiente de configuración». «Activado» = licencia concedida cuyo servicio NO responde (comprobación del conector), mismo criterio que el CRM;
 *  - piloto interno autorizado (lista del servidor) → «Piloto interno» (nunca «Próximamente»), salvo dependencias pendientes;
 *  - dependencias pendientes → «Requiere configuración»; desarrollo insuficiente → «Próximamente»; el resto activable → «Disponible».
 */
export function corporateStateOf(item: CorporateStateInput, isPilot: boolean, isActiveKey: (key: string) => boolean): CorporateStateResult {
  if (item.state === "active") {
    // Licencia concedida pero el conector no responde: no se presenta como operativo, aunque alguien lo diera por configurado
    if (item.serviceReady === false) return { state: "active", label: CORPORATE_STATE_LABELS.granted, kind: "pending" };
    return { state: "active", label: CORPORATE_STATE_LABELS.active, kind: "active" };
  }
  if (item.state === "pending_setup") return { state: "pending_setup", label: CORPORATE_STATE_LABELS.pending_setup, kind: "pending" };
  if (item.state === "activating" || item.state === "incident") return { state: item.state, label: CORPORATE_STATE_SHORT[item.state], kind: null };
  const unmet = item.dependencies.some((d) => !isActiveKey(d));
  if (isPilot) {
    if (unmet) return { state: "not_eligible", label: CORPORATE_STATE_LABELS.requires_setup, kind: "pending" };
    return { state: "available", label: CORPORATE_STATE_LABELS.pilot, kind: "pilot" };
  }
  // CATALOG-01: publicado «En preparación» o «Próximamente» (y sin piloto autorizado) no se presenta como disponible
  if (isNotYetSellable(item.commercialStatus)) {
    return { state: "coming_soon", label: item.commercialStatus === "in_preparation" ? CORPORATE_STATE_LABELS.in_preparation : CORPORATE_STATE_LABELS.coming_soon, kind: "upcoming" };
  }
  // Desarrollo suficiente (parcial o completo): se puede activar internamente aunque comercialmente siga «Próximamente» o «Bajo solicitud»
  const built = item.technical === "partial" || item.technical === "available";
  if (built && (item.state === "coming_soon" || item.state === "on_request")) {
    return unmet ? { state: "not_eligible", label: CORPORATE_STATE_LABELS.requires_setup, kind: "pending" } : { state: "available", label: CORPORATE_STATE_LABELS.available, kind: "available" };
  }
  if (item.technical === "planned" && item.state === "on_request") return { state: "coming_soon", label: CORPORATE_STATE_LABELS.coming_soon, kind: "upcoming" };
  if (item.state === "coming_soon") return { state: "coming_soon", label: CORPORATE_STATE_LABELS.coming_soon, kind: "upcoming" };
  if (item.state === "not_eligible") return { state: "not_eligible", label: unmet ? CORPORATE_STATE_LABELS.requires_setup : CORPORATE_STATE_SHORT.not_eligible, kind: unmet ? "pending" : null };
  if (item.state === "available") return unmet ? { state: "not_eligible", label: CORPORATE_STATE_LABELS.requires_setup, kind: "pending" } : { state: "available", label: CORPORATE_STATE_LABELS.available, kind: "available" };
  return { state: item.state, label: CORPORATE_STATE_SHORT[item.state], kind: null };
}
