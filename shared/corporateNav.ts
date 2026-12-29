/**
 * Navegación corporativa (Mi Big Elephant) dentro del panel operativo. Lógica pura, compartida por el servidor
 * (valida y construye los destinos) y por el cliente (decide qué enlaces enseña).
 *
 *  - Los módulos corporativos NO son un menú estático: salen de las licencias reales de la empresa interna
 *    (`activeInternalModules` sobre las capacidades vivas del panel). Una pantalla nueva se incorpora añadiendo una fila a
 *    `INTERNAL_MODULES` (la prueba comprueba que su ruta existe en la navegación del panel).
 *  - Los destinos del CRM son una lista cerrada (`CRM_TARGETS`); el servidor los construye sobre la base del CRM que ya
 *    validó `safeReturnUrl` y nunca acepta una URL del navegador.
 *  - Cada enlace respeta los permisos corporativos del empleado (los viajan firmados en el pase de entrada).
 */

/** Clase de licencia de la empresa propia de Big Elephant. */
export const CORPORATE_LICENSE_CLASS = "corporate_internal" as const;
export type CorporateLicenseClass = typeof CORPORATE_LICENSE_CLASS;

export interface InternalModuleEntry {
  id: string;
  label: string;
  icon: string;
  /** Todas deben estar concedidas (licencia activa) para que aparezca. */
  capabilities: string[];
  /** Capacidades de otros productos que INCLUYEN este módulo: con cualquiera de ellas también aparece. */
  alternatives?: string[];
  /** Ruta del panel de la plataforma. */
  href: string;
}

/**
 * Entradas de Mi Big Elephant por producto. Cada una apunta a la pantalla ORIGINAL del producto en el panel de la
 * plataforma (no hay copias) y aparece sola cuando la empresa tiene activadas las capacidades que la gobiernan.
 * Contrato provisional: el destino es mover estos metadatos al catálogo (`presentation.openPath`).
 */
export const INTERNAL_MODULES: readonly InternalModuleEntry[] = [
  { id: "studio", label: "Elephant Studio", icon: "sparkles", capabilities: ["cms-pages-forms", "cms-editor"], href: "/admin/studio" },
  { id: "web-pages", label: "Páginas", icon: "globe", capabilities: ["cms-pages-forms", "cms-editor"], href: "/admin/cms/paginas" },
  { id: "web-blog", label: "Blog", icon: "file", capabilities: ["cms-blog"], href: "/admin/cms/blog" },
  { id: "web-content", label: "Contenido", icon: "image", capabilities: ["cms-editor"], href: "/admin/cms" },
  { id: "web-brand", label: "Marca y tema", icon: "sparkles", capabilities: ["cms-editor"], href: "/admin/configuracion/marca" },
  { id: "web-domain", label: "Dominio propio", icon: "globe", capabilities: ["cms-domain"], href: "/admin/configuracion/dominios" },
  { id: "catalog-products", label: "Productos y servicios", icon: "package", capabilities: ["shop-catalog"], href: "/admin/productos/experiencias" },
  { id: "catalog-categories", label: "Categorías", icon: "tag", capabilities: ["shop-catalog", "shop-variants"], href: "/admin/productos/categorias" },
  { id: "catalog-variants", label: "Variantes y precios", icon: "tag", capabilities: ["shop-variants"], href: "/admin/productos/variantes" },
  { id: "catalog-locations", label: "Lugares de servicio", icon: "building", capabilities: ["shop-catalog"], href: "/admin/productos/ubicaciones" },
  { id: "catalog-discounts", label: "Descuentos y cupones", icon: "tag", capabilities: ["shop-coupons"], href: "/admin/marketing/descuentos" },
  { id: "whatsapp-ai", label: "WhatsApp AI", icon: "message", capabilities: ["whatsapp-ai"], href: "/admin/atencion-comercial/whatsapp-business" },
  { id: "voice-ai", label: "Elephant Voice · llamadas con IA", icon: "bot", capabilities: ["voice-ai"], href: "/admin/atencion-comercial/agente-ia" },
  // Telefonía (cuenta del proveedor, catálogo de numeración, números y servicios): la abre Elephant Phone, o Elephant Voice, que la incluye
  { id: "telephony", label: "Telefonía", icon: "phone", capabilities: ["phone"], alternatives: ["voice-ai"], href: "/admin/atencion-comercial/centralita" },
  { id: "reception-ai", label: "Recepcionista IA", icon: "bot", capabilities: ["reception-ai"], href: "/admin/atencion-comercial/recepcionista" },
  { id: "copilot", label: "Copilot", icon: "sparkles", capabilities: ["copilot-advanced"], href: "/admin/copilot" },
  { id: "campaigns", label: "Campaigns", icon: "mail", capabilities: ["email-campaigns"], href: "/admin/marketing/campanas" },
  { id: "ads", label: "Ads Manager", icon: "chart", capabilities: ["ads-manager"], href: "/admin/marketing/ads" },
  { id: "seo", label: "SEO Control", icon: "chart", capabilities: ["seo-control"], href: "/admin/marketing/seo" },
];

/** Módulos que corresponden a las capacidades concedidas (orden del contrato). */
export function activeInternalModules(granted: ReadonlySet<string>, modules: readonly InternalModuleEntry[] = INTERNAL_MODULES): InternalModuleEntry[] {
  return modules.filter((m) => m.capabilities.every((c) => granted.has(c)) || !!m.alternatives?.some((c) => granted.has(c)));
}

/**
 * El marketplace de Elephant Connect (el mismo de los clientes): es la puerta para activar módulos, así que se abre aunque aún no
 * haya ningún módulo activo. Lista cerrada: el escaparate y la ficha de un producto, nunca otra ruta.
 */
export const isConnectShowcasePath = (p: string | null): boolean => !!p && /^\/admin\/ampliar(\/[a-z0-9][a-z0-9_-]{0,79})?$/.test(p);

/** Módulos corporativos con licencia activa según una consulta de capacidades reales (`can`): nunca una lista fija. */
export function modulesWhere(can: (capabilityId: string) => boolean, modules: readonly InternalModuleEntry[] = INTERNAL_MODULES): InternalModuleEntry[] {
  return modules.filter((m) => m.capabilities.every((c) => can(c)));
}

/** Destinos del CRM central a los que se puede ir desde el panel corporativo (lista cerrada). */
export const CRM_TARGETS = ["dashboard", "space", "connect", "resources"] as const;
export type CrmTarget = (typeof CRM_TARGETS)[number];
export const isCrmTarget = (v: unknown): v is CrmTarget => typeof v === "string" && (CRM_TARGETS as readonly string[]).includes(v);

/** Ruta (hash) de cada destino en el CRM y el permiso corporativo que exige (null = sin permiso especial). */
const CRM_ROUTES: Record<CrmTarget, { hash: string; needs: string | null }> = {
  dashboard: { hash: "#/dashboard", needs: null },
  space: { hash: "#/mi-big-elephant/espacio", needs: "modules.view" },
  connect: { hash: "#/mi-big-elephant/connect", needs: "modules.view" },
  resources: { hash: "#/mi-big-elephant/recursos", needs: "usage.view" },
};

/** Permisos corporativos que la barra necesita conocer (el resto no cambia lo que se muestra). */
export const NAV_CAPABILITIES = ["modules.view", "usage.view"] as const;

/** Del conjunto de permisos del pase se conserva solo lo que la navegación usa (lista cerrada, sin duplicados). */
export function navCapabilities(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return (NAV_CAPABILITIES as readonly string[]).filter((c) => v.includes(c));
}

/** Base del CRM (origen + ruta, sin hash ni consulta) a partir de la dirección de regreso ya validada. */
export function crmBase(returnUrl: string): string | null {
  try {
    const u = new URL(returnUrl);
    u.hash = "";
    u.search = "";
    return u.toString();
  } catch {
    return null;
  }
}

/** URL de un destino del CRM, o null si el empleado no tiene el permiso que exige. Solo destinos de la lista cerrada. */
export function crmTargetUrl(returnUrl: string, target: CrmTarget, caps: readonly string[]): string | null {
  const base = crmBase(returnUrl);
  const r = CRM_ROUTES[target];
  if (!base || !r) return null;
  if (r.needs && !caps.includes(r.needs)) return null;
  return base + r.hash;
}

/** Enlaces al CRM que se enseñan: solo los destinos permitidos, ya resueltos por el servidor. */
export function crmLinks(returnUrl: string, caps: readonly string[]): Array<{ target: CrmTarget; href: string }> {
  const out: Array<{ target: CrmTarget; href: string }> = [];
  for (const t of CRM_TARGETS) {
    const href = crmTargetUrl(returnUrl, t, caps);
    if (href) out.push({ target: t, href });
  }
  return out;
}

/**
 * Menú del panel de la empresa corporativa: con la entrada de suscripción convertida en su licencia corporativa (misma ruta)
 * y «Amplía tu empresa» como «Elephant Connect»: el MISMO marketplace de los clientes, en contexto corporativo. Genérico sobre las secciones ya resueltas; no toca el resto del menú.
 */
/** Título de la sección de módulos en la empresa interna (en los clientes comerciales sigue siendo «Módulos contratados»). */
export const CORPORATE_ACTIVATED_SECTION = "Módulos activados";

export function corporateNavSections<S extends { id: string; label: string | null; items: Array<{ key?: string; label: string }> }>(sections: S[], labels: { sectionLabel: string; itemLabel: string }): S[] {
  return sections.map((s) =>
    // La empresa interna no «contrata» (no hay compra): sus módulos se activan
    s.id === "contratados" && s.label !== null
      ? { ...s, label: CORPORATE_ACTIVATED_SECTION }
      : s.id !== "suscripcion"
      ? s
      : { ...s, label: labels.sectionLabel, items: s.items.map((i) => (i.key === "t-suscripcion" ? { ...i, label: labels.itemLabel } : i.key === "t-ampliar" ? { ...i, label: "Elephant Connect" } : i)) },
  );
}
