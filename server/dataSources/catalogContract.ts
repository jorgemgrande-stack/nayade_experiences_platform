/**
 * D2 — BORRADOR del contrato canónico del catálogo (colección «experiences» de la plataforma) para fuentes de Studio.
 *
 * NO registra ninguna fuente, NO crea concesiones y NO figura en `SOURCE_DESCRIPTORS` (sigue vacía): es la lista explícita de
 * qué columna es pública, reservada o interna, para revisión de Dirección antes de implementar la fuente real. Cerrado por
 * defecto: toda columna nueva de `experiences` sin clasificar hace fallar el test y, mientras tanto, es INTERNA.
 *
 *  - public:   puede mostrarse en la web de una empresa con acceso concedido (si la concesión no nombra campos, solo estos).
 *  - reserved: no público; solo si la concesión lo nombra y se confirma el aviso (estado interno de la ficha, no de venta).
 *  - internal: jamás exponible (márgenes, comisiones, proveedores, liquidaciones, régimen fiscal, ajustes de operación).
 *
 * Los nombres públicos son los de la columna; la fuente real puede exponerlos con otro nombre canónico (decisión de D2).
 */
export type Exposure = "public" | "reserved" | "internal";

export const CATALOG_PRODUCTS_CONTRACT: Readonly<Record<string, Exposure>> = {
  // Identidad y contenido comercial
  id: "internal", // el identificador interno no se publica; se usa `slug`
  slug: "public",
  title: "public",
  shortDescription: "public",
  description: "public",
  coverImageUrl: "public",
  gallery: "public",
  image1: "public",
  image2: "public",
  image3: "public",
  image4: "public",
  categoryId: "internal", // la categoría se expone resuelta (nombre), nunca su id interno
  locationId: "internal",
  metaTitle: "public",
  metaDescription: "public",
  // Venta visible
  basePrice: "public", // precio de venta; cualquier uso en web dinámica debe ir de esta fuente, nunca manual
  currency: "public",
  discountPercent: "public",
  discountExpiresAt: "public",
  duration: "public",
  durationDays: "public",
  minPersons: "public",
  maxPersons: "public",
  difficulty: "public",
  includes: "public",
  excludes: "public",
  requirements: "public",
  isFeatured: "reserved",
  sortOrder: "reserved",
  offerMode: "reserved",
  requestCtaLabel: "public",
  requestDatesFrom: "reserved",
  requestDatesUntil: "reserved",
  // Estado: solo se sirve lo publicado y activo; el estado en sí no se expone
  isActive: "internal",
  isPublished: "internal",
  // Operación y reglas de reserva
  taxRate: "reserved",
  pricingType: "reserved",
  unitCapacity: "reserved",
  maxUnits: "reserved",
  hasTimeSlots: "reserved",
  serviceDateMode: "reserved",
  isPresentialSale: "internal",
  productType: "reserved",
  // Económico interno: NUNCA exponible
  fiscalRegime: "internal",
  providerPercent: "internal",
  agencyMarginPercent: "internal",
  supplierId: "internal",
  supplierCommissionPercent: "internal",
  supplierCostType: "internal",
  settlementFrequency: "internal",
  isSettlable: "internal",
  createdAt: "internal",
  updatedAt: "reserved", // «última actualización» sirve para caché/versión de la fuente
};

/** Columnas que una concesión podría llegar a nombrar (nunca las internas). */
export const grantableCatalogFields = (c: Readonly<Record<string, Exposure>> = CATALOG_PRODUCTS_CONTRACT) => Object.keys(c).filter((k) => c[k] !== "internal");
/** Exposición de una columna; lo no clasificado es interno (cerrado por defecto). */
export const exposureOf = (column: string, c: Readonly<Record<string, Exposure>> = CATALOG_PRODUCTS_CONTRACT): Exposure => c[column] ?? "internal";
