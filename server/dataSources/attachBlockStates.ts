/**
 * Web/D2 — Enganche de `computeBlockStates` en `public.getTenantPage` (contrato Core #1429, decisión de Studio 17/12).
 * Solo se llama tras `renderBlockTokens` + `filterScheduledBlocks`, en los dos `return` que devuelven bloques (traducida y
 * principal/respaldo). Nunca en redirecciones, `notFound` ni `cms.pagePreview`. Un fallo aquí jamás rompe la página.
 */
import type { PageBlock } from "../../shared/pageBlocks";
import { computeBlockStates, withBlockStates, type DynamicBlockRef } from "./blockStates";
import { productsBlockLimit, productsBlockLoader, type ProductsBlockData, type ProductsBlockDeps } from "./productsBlock";
import type { I18nConfig } from "../../shared/i18n";

type AnyBlock = { id?: string; type?: string; data?: unknown };

/** Bloques dinámicos de la página, también dentro de las columnas de secciones y ventanas. */
export function collectProductsBlocks(blocks: readonly AnyBlock[] | null | undefined, out: AnyBlock[] = []): AnyBlock[] {
  for (const b of blocks ?? []) {
    if (b?.type === "products" && typeof b.id === "string") out.push(b);
    const cols = (b?.data as { columns?: unknown } | undefined)?.columns;
    if (Array.isArray(cols)) for (const c of cols) collectProductsBlocks((c as { blocks?: AnyBlock[] } | null)?.blocks, out);
  }
  return out;
}

export interface AttachDeps<P extends { id: number; isPublished: boolean }> extends ProductsBlockDeps<P & { slug?: string | null; categoryId?: number | null; tenantId?: string | null }> {
  tenantId: () => string;
  i18n: () => Promise<Pick<I18nConfig, "defaultLocale" | "locales">>;
}

export async function attachBlockStates<T extends { blocks?: unknown }, P extends { id: number; isPublished: boolean }>(page: T, locale: string | null | undefined, deps: AttachDeps<P>): Promise<T & { blockStates?: import("./emptyState").BlockState[] }> {
  const blocks = Array.isArray(page.blocks) ? (page.blocks as PageBlock[]) : null;
  if (!blocks || !blocks.length) return page;
  try {
    const found = collectProductsBlocks(blocks as AnyBlock[]);
    if (!found.length) return page;
    const dataById = new Map(found.map((b) => [b.id as string, b.data as ProductsBlockData]));
    const refs: DynamicBlockRef[] = found.map((b) => ({ id: b.id as string, type: "products", limit: productsBlockLimit(b.data as ProductsBlockData) }));
    const states = await computeBlockStates(refs, { products: productsBlockLoader(deps, locale, (id) => dataById.get(id)) }, { tenantId: deps.tenantId(), requestedLocale: locale, i18n: await deps.i18n() });
    return withBlockStates(page, states);
  } catch {
    return page;
  }
}
