/**
 * Catálogo de Elephant Connect para la empresa corporativa interna: EL MISMO catálogo y la MISMA construcción que el de los
 * clientes (`buildConnectCatalog`), con dos ajustes propios de la licencia corporativa:
 *  - la oferta es la corporativa (sin planes base, ampliaciones, servicios ni heredados: la licencia interna no depende de
 *    un plan comercial), igual que `internalOffer` en la activación;
 *  - Elephant Studio (producto virtual de la licencia interna, que en un cliente es parte de su plan) aparece como tarjeta y
 *    ficha propias, con su identidad dentro del mismo marketplace.
 * Nada de esto se aplica a una empresa comercial. Puro: sin consultas.
 */
import type { ChannelCatalogItem } from "./connectMarketplace";
import { INTERNAL_COMMERCE_CAPABILITIES, INTERNAL_STUDIO_CAPABILITIES } from "./internalTenants/activation";

export const INTERNAL_STUDIO_KEY = "internal-studio";
export const INTERNAL_COMMERCE_KEY = "internal-commerce";

/** Producto virtual «Catálogo y comercio» (el catálogo propio del tenant); sin precio propio, no sustituye al catálogo central de Big Elephant. */
export function internalCommerceChannelItem(): ChannelCatalogItem {
  return {
    key: INTERNAL_COMMERCE_KEY,
    sortOrder: 20,
    name: "Catálogo y comercio",
    family: "internal_module",
    kind: "module",
    metric: null,
    step: null,
    commercialStatus: "available",
    capabilities: [...INTERNAL_COMMERCE_CAPABILITIES],
    monthly: null,
    purchasable: false,
    card: {
      tagline: "Productos, servicios, variantes, precios y descuentos propios de la empresa.",
      description: "El catálogo del tenant: fichas de producto y servicio, categorías, variantes y precios, lugares de servicio y descuentos. Los planes y condiciones de contratación de Big Elephant siguen gestionándose en el CRM central.",
      includes: ["Productos y servicios", "Categorías", "Variantes y precios", "Lugares de servicio", "Descuentos y cupones", "Permisos de edición, publicación y administración por empleado"],
      requirements: ["Dominio técnico de la empresa activo"],
      dependencies: [],
      thirdPartyCosts: null,
      presentation: { icon: "package", highlight: false, forWho: "Quien mantiene el catálogo propio de la empresa." },
      group: "web",
    },
  } as unknown as ChannelCatalogItem;
}

/** Familias que la licencia corporativa no ofrece (coinciden con `internalOffer`). */
const EXCLUDED_FAMILIES = new Set(["core_plan", "addon", "service"]);

/** Producto virtual Elephant Studio con su ficha (tarjeta, descripción y requisitos); sin precio propio. */
export function internalStudioChannelItem(): ChannelCatalogItem {
  return {
    key: INTERNAL_STUDIO_KEY,
    sortOrder: 10,
    name: "Elephant Studio",
    family: "internal_module",
    kind: "module",
    metric: null,
    step: null,
    commercialStatus: "available",
    capabilities: [...INTERNAL_STUDIO_CAPABILITIES],
    monthly: null,
    purchasable: false,
    card: {
      tagline: "Crea y publica las páginas de tu web, sin programar.",
      description: "El editor visual de Elephant Core: páginas, secciones, formularios, biblioteca de medios y publicación con control de versiones. Es el mismo Studio que usan nuestros clientes.",
      includes: ["Editor visual de páginas y secciones", "Formularios y su bandeja de solicitudes", "Biblioteca de medios", "Blog y gestión editorial", "Web multidioma", "Dominio propio", "SEO técnico integrado", "Borradores, vista previa, publicación y versionado", "Permisos de edición y de publicación por empleado"],
      requirements: ["Dominio técnico de la empresa activo"],
      dependencies: [],
      thirdPartyCosts: null,
      presentation: { icon: "sparkles", highlight: false, forWho: "Quien mantiene la web y los contenidos de Big Elephant." },
      group: "web",
    },
  } as unknown as ChannelCatalogItem;
}

/** Oferta corporativa del canal: lo comercial menos planes base, ampliaciones y servicios, más Studio. */
export function corporateChannelItems(items: readonly ChannelCatalogItem[]): ChannelCatalogItem[] {
  const own = items.filter((i) => !EXCLUDED_FAMILIES.has(String(i.family)) && i.key !== INTERNAL_STUDIO_KEY && i.key !== INTERNAL_COMMERCE_KEY);
  return [internalStudioChannelItem(), internalCommerceChannelItem(), ...own];
}
