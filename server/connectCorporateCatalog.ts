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
      tagline: "Gestiona productos, servicios, categorías, variantes, precios y descuentos desde Elephant Core. Mantén organizada la oferta de tu negocio en un único catálogo.",
      description: "Crea y actualiza las fichas de tus productos y servicios. Organiza la oferta por categorías, configura variantes y precios y administra los lugares de prestación de los servicios.\n\nGestiona descuentos y cupones propios y distribuye las tareas de edición y administración entre las personas autorizadas de tu empresa.",
      commercial: { headline: "Organiza los productos y servicios de tu empresa.", valueProposition: "Gestiona productos, servicios, categorías, variantes, precios y descuentos desde Elephant Core. Mantén organizada la oferta de tu negocio en un único catálogo.", longDescription: "Crea y actualiza las fichas de tus productos y servicios. Organiza la oferta por categorías, configura variantes y precios y administra los lugares de prestación de los servicios.\n\nGestiona descuentos y cupones propios y distribuye las tareas de edición y administración entre las personas autorizadas de tu empresa." },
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
      tagline: "Diseña, gestiona y publica tu página web desde Big Elephant. Crea páginas, organiza contenidos y recibe solicitudes mediante formularios desde un editor visual, sin necesidad de programar.",
      description: "Construye y actualiza las páginas de tu web con el editor visual de Elephant Studio. Organiza secciones, imágenes, textos, formularios y contenidos desde el mismo entorno en el que gestionas tu empresa.\n\nTrabaja con borradores, revisa los cambios antes de publicarlos y recupera versiones anteriores cuando lo necesites. Gestiona también el blog, la biblioteca de medios, los idiomas y las opciones de posicionamiento disponibles en tu configuración.",
      commercial: { headline: "Tu página web, conectada con toda tu empresa.", valueProposition: "Diseña, gestiona y publica tu página web desde Big Elephant. Crea páginas, organiza contenidos y recibe solicitudes mediante formularios desde un editor visual, sin necesidad de programar.", longDescription: "Construye y actualiza las páginas de tu web con el editor visual de Elephant Studio. Organiza secciones, imágenes, textos, formularios y contenidos desde el mismo entorno en el que gestionas tu empresa.\n\nTrabaja con borradores, revisa los cambios antes de publicarlos y recupera versiones anteriores cuando lo necesites. Gestiona también el blog, la biblioteca de medios, los idiomas y las opciones de posicionamiento disponibles en tu configuración." },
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
export function corporateChannelItems(items: readonly ChannelCatalogItem[], published: Record<string, { name: string; sortOrder: number; card: Record<string, unknown> }> = {}): ChannelCatalogItem[] {
  const own = items.filter((i) => !EXCLUDED_FAMILIES.has(String(i.family)) && i.key !== INTERNAL_STUDIO_KEY && i.key !== INTERNAL_COMMERCE_KEY);
  // Lo publicado desde el CRM sustituye a la ficha de partida (también en sus campos vacíos); lo demás no cambia
  const internal = [internalStudioChannelItem(), internalCommerceChannelItem()].map((i) => {
    const p = published[i.key];
    return p ? ({ ...i, name: p.name, sortOrder: p.sortOrder, card: p.card } as unknown as ChannelCatalogItem) : i;
  });
  return [...internal, ...own];
}
