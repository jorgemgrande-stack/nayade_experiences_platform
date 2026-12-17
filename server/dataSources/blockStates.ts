/**
 * Web — calcula, para una página publicada, el estado de sus bloques dinámicos según el contrato de Studio (Core #1429).
 * Función pura sobre cargadores inyectados: NO toca componentes de cliente ni `getTenantPage`; el integrador (Studio) decide dónde
 * enganchar `computeBlockStates`. Solo se devuelve `blockId`, `state` y `count`; cualquier otro dato del catálogo se queda aquí.
 */
import { safeBlockState, type BlockState, type CatalogRowLike } from "./emptyState";

export interface DynamicBlockRef {
  id: string;
  /** Tipo de bloque dinámico (p. ej. «products»). */
  type: string;
  /** Límite del bloque (3/6/9/12…); si no es válido el estado es `unavailable`. */
  limit: number;
}
export type RowLoader = (block: DynamicBlockRef) => Promise<readonly CatalogRowLike[] | null | undefined>;

/**
 * Un estado por cada bloque dinámico CON cargador. Los demás tipos no aparecen (el cliente se comporta como hoy). Un fallo de un
 * bloque no afecta a los demás (cada uno es `unavailable` por separado).
 */
export async function computeBlockStates(blocks: readonly DynamicBlockRef[], loaders: Readonly<Record<string, RowLoader>>, ctx: { tenantId: string; lang: string }): Promise<BlockState[]> {
  const out: BlockState[] = [];
  for (const b of blocks) {
    const load = loaders[b.type];
    if (!load) continue;
    out.push(await safeBlockState(b.id, () => load(b), { tenantId: ctx.tenantId, lang: ctx.lang, limit: b.limit }));
  }
  return out;
}

/** Añade los estados a la respuesta de página sin tocar nada más; sin estados no añade el campo (cliente antiguo = igual que hoy). */
export function withBlockStates<T extends object>(page: T, states: readonly BlockState[]): T & { blockStates?: BlockState[] } {
  return states.length ? { ...page, blockStates: states.map((s) => ({ ...s })) } : { ...page };
}
