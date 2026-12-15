/**
 * Entradas de Mi Big Elephant por producto. Cada una apunta a la pantalla ORIGINAL del producto en el panel de la
 * plataforma (no hay copias) y aparece sola cuando la empresa tiene activadas las capacidades que la gobiernan.
 *
 * Contrato provisional: mientras el catálogo no publique ruta, icono y permiso por producto, una pantalla nueva se
 * incorpora añadiendo aquí una fila (la prueba comprueba que su ruta existe en la navegación del panel). El destino es
 * mover estos metadatos al catálogo (`presentation.openPath`) y que esta tabla desaparezca.
 */
export interface InternalModuleEntry {
  id: string;
  label: string;
  icon: string;
  /** Todas deben estar concedidas (licencia activa) para que aparezca. */
  capabilities: string[];
  /** Ruta del panel de la plataforma. */
  href: string;
}

export const INTERNAL_MODULES: readonly InternalModuleEntry[] = [
  { id: "studio", label: "Elephant Studio", icon: "sparkles", capabilities: ["cms-pages-forms", "cms-editor"], href: "/admin/studio" },
  { id: "whatsapp-ai", label: "WhatsApp AI", icon: "message", capabilities: ["whatsapp-ai"], href: "/admin/atencion-comercial/whatsapp-business" },
  { id: "voice-ai", label: "Voice AI", icon: "bot", capabilities: ["voice-ai"], href: "/admin/atencion-comercial/agente-ia" },
  { id: "reception-ai", label: "Recepcionista IA", icon: "bot", capabilities: ["reception-ai"], href: "/admin/atencion-comercial/recepcionista" },
  { id: "copilot", label: "Elephant IA", icon: "sparkles", capabilities: ["copilot-advanced"], href: "/admin/copilot" },
  { id: "campaigns", label: "Campaigns", icon: "mail", capabilities: ["email-campaigns"], href: "/admin/marketing/campanas" },
  { id: "ads", label: "Ads Manager", icon: "chart", capabilities: ["ads-manager"], href: "/admin/marketing/ads" },
  { id: "seo", label: "SEO Control", icon: "chart", capabilities: ["seo-control"], href: "/admin/marketing/seo" },
];

/** Módulos que corresponden a las capacidades concedidas (orden del contrato). */
export function activeInternalModules(granted: ReadonlySet<string>, modules: readonly InternalModuleEntry[] = INTERNAL_MODULES): InternalModuleEntry[] {
  return modules.filter((m) => m.capabilities.every((c) => granted.has(c)));
}
