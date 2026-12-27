/**
 * Web/D2 — Estado del bloque «Productos» para la primera visita (contrato Core #1429). El cargador usa LA MISMA consulta que el
 * bloque en el cliente (`public.getExperiences` con `includeSoldOut`, precio «desde» y el idioma de la URL), el MISMO listado
 * (`publicProductListing`, compartido con el procedimiento) y la MISMA selección (categoría, `firstSlugs`, límite): la copia de
 * `PageBlocksView` (bloque «Productos») sigue las mismas reglas; si cambian allí, cambian aquí (ver la prueba de paridad).
 *
 * Reglas medidas con Studio (#1429 §3): el idioma no cambia el CONJUNTO, solo textos y slug; un publicado e inactivo SÍ sale
 * (se pinta como agotado o bajo petición), así que las filas ya filtradas por la consulta se marcan `isActive: true`; con
 * `limit: "all"` no hay límite entero → `unavailable`.
 */
import type { DynamicBlockRef, RowLoader } from "./blockStates";
import type { CatalogRowLike } from "./emptyState";

/** Argumentos fijos de la consulta del bloque (iguales a `catalogArgs` del cliente, sin `locale`, que va aparte). */
export const PRODUCTS_BLOCK_QUERY = { limit: 50, offset: 0, includeSoldOut: true, withFromPrice: true } as const;

export interface ProductsBlockData { categorySlug?: string; limit?: string; firstSlugs?: string }
interface ProductLike { id: number; slug?: string | null; categoryId?: number | null; isPublished: boolean; tenantId?: string | null }
interface CategoryLike { id: number; slug: string }

/** Límite entero del bloque, o NaN (`all`/ilegible) → el estado será `unavailable`. */
export function productsBlockLimit(data: ProductsBlockData | undefined): number {
  const raw = data?.limit;
  if (raw == null || raw === "") return 4;
  if (raw === "all") return Number.NaN;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 4;
}

/** Misma selección que el cliente: sin categoría, los primeros; con categoría, `firstSlugs` delante y luego los de la categoría. */
export function selectProductsForBlock<P extends ProductLike>(list: readonly P[], data: ProductsBlockData | undefined, categories: readonly CategoryLike[], limit: number): P[] {
  const cut = Number.isFinite(limit) ? limit : Number.POSITIVE_INFINITY;
  if (!data?.categorySlug) return list.slice(0, cut);
  const cat = categories.find((c) => c.slug === data.categorySlug);
  if (!cat) return [];
  const first = (data.firstSlugs ?? "").split(",").map((x) => x.trim()).filter(Boolean).flatMap((slug) => list.filter((p) => p.slug === slug));
  return [...first, ...list.filter((p) => p.categoryId === cat.id && !first.includes(p))].slice(0, cut);
}

export interface ProductsBlockDeps<P extends ProductLike> {
  /** El listado de la consulta pública (ya con precio «desde» y textos del idioma pedido, si lo hay). */
  listing: (args: typeof PRODUCTS_BLOCK_QUERY & { locale?: string }) => Promise<readonly P[]>;
  /** Categorías públicas en el idioma pedido (las mismas que `public.getCategories`). */
  categories: (locale: string | undefined) => Promise<readonly CategoryLike[]>;
}

/**
 * Cargador del bloque «Productos». `requestedLocale` es el de la petición de la página (el que el cliente pasa como prefijo de la URL);
 * se entrega tal cual a la consulta, que ya aplica su propio fallback (`publicExtraLocale`). Nunca el `htmlLang`.
 */
export function productsBlockLoader<P extends ProductLike>(deps: ProductsBlockDeps<P>, requestedLocale: string | null | undefined, dataOf: (blockId: string) => ProductsBlockData | undefined): RowLoader {
  const locale = requestedLocale || undefined;
  return async (block: DynamicBlockRef): Promise<readonly CatalogRowLike[]> => {
    const data = dataOf(block.id);
    const list = await deps.listing({ ...PRODUCTS_BLOCK_QUERY, ...(locale ? { locale } : {}) });
    const categories = data?.categorySlug ? await deps.categories(locale) : [];
    return selectProductsForBlock(list, data, categories, block.limit).map((p) => ({ isPublished: p.isPublished, isActive: true, tenantId: p.tenantId ?? null }));
  };
}
