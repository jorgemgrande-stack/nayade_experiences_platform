/**
 * D2/Web — Estado de un bloque dinámico para la primera visita, según el contrato de Studio (Core #1429,
 * docs/studio/contrato-estado-vacio-primera-visita.md). Función pura, sin acceso a datos: recibe las filas que la consulta pública
 * real ya obtuvo (o un fallo) y devuelve SOLO `blockId`, `state` y `count` recortado al límite del bloque.
 *  - `ready`: hay al menos un elemento visible para el visitante; `empty`: ninguno; `unavailable`: no se pudo calcular
 *    (nunca se convierte en `empty` por defecto: el cliente se comporta como hoy).
 *  - Mismo filtro público que la consulta real: `isVisibleTo(…, "public")` + mismo idioma + misma empresa.
 */
import { isVisibleTo } from "./catalogContract";

export type BlockStateName = "ready" | "empty" | "unavailable";
export interface BlockState {
  blockId: string;
  state: BlockStateName;
  count?: number;
}
export interface CatalogRowLike {
  isPublished: boolean;
  isActive: boolean;
  tenantId?: string | null;
  /** Idioma de la ficha (null/ausente = vale para todos). */
  lang?: string | null;
}
export interface BlockContext {
  tenantId: string;
  lang: string;
  /** Límite del bloque (p. ej. 3/6/9/12). */
  limit: number;
}

export function blockStateOf(blockId: string, rows: readonly CatalogRowLike[], ctx: BlockContext): BlockState {
  if (!Number.isInteger(ctx.limit) || ctx.limit < 1) return { blockId, state: "unavailable" };
  const visible = rows.filter((r) => isVisibleTo(r, "public").visible && (r.tenantId == null || r.tenantId === ctx.tenantId) && (r.lang == null || r.lang === ctx.lang)).length;
  if (visible === 0) return { blockId, state: "empty" };
  return { blockId, state: "ready", count: Math.min(visible, ctx.limit) };
}

/** Variante con carga: cualquier fallo o resultado no válido es `unavailable` (jamás `empty`). */
export async function safeBlockState(blockId: string, load: () => Promise<readonly CatalogRowLike[] | null | undefined>, ctx: BlockContext): Promise<BlockState> {
  try {
    const rows = await load();
    if (!Array.isArray(rows)) return { blockId, state: "unavailable" };
    return blockStateOf(blockId, rows, ctx);
  } catch {
    return { blockId, state: "unavailable" };
  }
}
