/**
 * Mapa procedimiento → nivel de autorización del CATÁLOGO (Productos y servicios, Categorías, Variantes y precios,
 * Lugares de servicio, Descuentos y cupones) para la sesión CORPORATIVA (Mi Big Elephant).
 *
 * Mismo esquema que Elephant Studio (./studioPermissions.ts), con capacidades propias para que quien edita contenido web
 * no toque el catálogo por accidente y al revés:
 *  - `edit`    crear y modificar fichas, categorías, lugares, variantes y descuentos (siguen sin publicar) → catalog.edit (o publish / admin).
 *  - `publish` activar o desactivar lo que ve el público (visibilidad de producto, categoría, lugar, descuento) → catalog.publish (o admin).
 *  - `admin`   borrado definitivo y duplicados masivos de configuración                                        → catalog.admin.
 *
 * Solo restringe a quien entró desde Mi Big Elephant (capacidades firmadas en su sesión). El resto de usuarios no cambia.
 * Fail-closed: un procedimiento nuevo de `products.*` o `discounts.*` sin clasificar exige `admin`.
 */
import type { CorporateCapability } from "./capabilities";

export type CatalogLevel = "edit" | "publish" | "admin";

export const CATALOG_LEVEL_CAPABILITIES: Record<CatalogLevel, readonly CorporateCapability[]> = {
  edit: ["catalog.edit", "catalog.publish", "catalog.admin"],
  publish: ["catalog.publish", "catalog.admin"],
  admin: ["catalog.admin"],
};

export const CATALOG_ERROR_CODE = "CATALOG_CAPABILITY_REQUIRED";

export const CATALOG_LEVEL_MESSAGE: Record<CatalogLevel, string> = {
  edit: "Necesitas permiso de edición del catálogo",
  publish: "Necesitas permiso de publicación del catálogo",
  admin: "Necesitas permiso de administración del catálogo",
};

export class CatalogCapabilityError extends Error {
  readonly appCode = CATALOG_ERROR_CODE;
  constructor(readonly level: CatalogLevel) {
    super(CATALOG_LEVEL_MESSAGE[level]);
    this.name = "CatalogCapabilityError";
  }
}

const PRODUCTS_EDIT = [
  "getAll", "create", "update", "clone", "reorder", "testSaleIds", "setTestSale",
  "getCategories", "updateCategory", "cloneCategory", "reorderCategories",
  "getLocations", "updateLocation", "cloneLocation", "reorderLocations", "setSupplementScope",
  "getVariants", "createVariant", "updateVariant",
] as const;
// Una categoría o un lugar nuevos nacen activos (sin campo de estado): crearlos equivale a publicarlos.
const PRODUCTS_PUBLISH = ["toggleActive", "toggleCategoryActive", "toggleLocationActive", "createCategory", "createLocation"] as const;
const PRODUCTS_ADMIN = ["delete", "hardDelete", "deleteCategory", "hardDeleteCategory", "deleteLocation", "hardDeleteLocation", "deleteVariant"] as const;

// Un código nuevo (o su copia) nace activo: crearlo equivale a publicarlo, así que exige «publicar».
/** Informa a la interfaz de lo que puede hacer la persona; no es una pantalla del catálogo y no se restringe. */
const PRODUCTS_OPEN = new Set(["catalogPermissions"]);

const DISCOUNTS_EDIT = ["list", "getById", "getUses", "update"] as const;
const DISCOUNTS_PUBLISH = ["toggleStatus", "create", "duplicate"] as const;
const DISCOUNTS_ADMIN = ["delete"] as const;
/** Abiertos al público (checkout, TPV): no son del panel y nunca se restringen. */
const DISCOUNTS_OPEN = new Set(["validate", "verifyVoucher"]);

const BY_PRODUCTS = new Map<string, CatalogLevel>([
  ...PRODUCTS_EDIT.map((n) => [n, "edit"] as [string, CatalogLevel]),
  ...PRODUCTS_PUBLISH.map((n) => [n, "publish"] as [string, CatalogLevel]),
  ...PRODUCTS_ADMIN.map((n) => [n, "admin"] as [string, CatalogLevel]),
]);
const BY_DISCOUNTS = new Map<string, CatalogLevel>([
  ...DISCOUNTS_EDIT.map((n) => [n, "edit"] as [string, CatalogLevel]),
  ...DISCOUNTS_PUBLISH.map((n) => [n, "publish"] as [string, CatalogLevel]),
  ...DISCOUNTS_ADMIN.map((n) => [n, "admin"] as [string, CatalogLevel]),
]);

/** Nivel que exige un procedimiento tRPC (`router.procedimiento`), o `null` si no es del catálogo. */
export function catalogLevelFor(path: string): CatalogLevel | null {
  if (path.startsWith("products.")) {
    const n = path.slice(9);
    // Los subrouters (products.editions.*, products.<área>.*) son otras funciones y llevan su propia guarda: aquí solo las pantallas del catálogo
    return n.includes(".") || PRODUCTS_OPEN.has(n) ? null : (BY_PRODUCTS.get(n) ?? "admin");
  }
  if (path.startsWith("discounts.")) {
    const n = path.slice(10);
    return DISCOUNTS_OPEN.has(n) ? null : (BY_DISCOUNTS.get(n) ?? "admin");
  }
  return null;
}

export const CLASSIFIED_PRODUCTS_PROCEDURES: readonly string[] = [...Array.from(BY_PRODUCTS.keys()), ...Array.from(PRODUCTS_OPEN)];
export const CLASSIFIED_DISCOUNTS_PROCEDURES: readonly string[] = [...Array.from(BY_DISCOUNTS.keys()), ...Array.from(DISCOUNTS_OPEN)];

/**
 * Quien solo edita guarda sus cambios, pero no cambia la publicación por la puerta de atrás: en las altas y ediciones de
 * productos, categorías, lugares, variantes y descuentos se descartan los campos que activan o publican.
 * Las altas de productos nacen en borrador; el resto conserva el estado que ya tenían.
 */
const PUBLICATION_FIELDS = ["isActive", "isPublished", "status"] as const;
export function stripPublicationFields(path: string, raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const k of PUBLICATION_FIELDS) delete out[k];
  if (path === "products.create" || path === "products.createVariant") {
    out.isActive = false;
    if (path === "products.create") out.isPublished = false;
  }
  return out;
}

export function catalogLevelAllowed(caps: ReadonlySet<CorporateCapability>, level: CatalogLevel): boolean {
  return CATALOG_LEVEL_CAPABILITIES[level].some((c) => caps.has(c));
}

export function catalogPermissionsFor(caps: ReadonlySet<CorporateCapability>) {
  return { edit: catalogLevelAllowed(caps, "edit"), publish: catalogLevelAllowed(caps, "publish"), admin: catalogLevelAllowed(caps, "admin") };
}
