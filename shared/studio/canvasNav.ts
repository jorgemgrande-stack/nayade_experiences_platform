/**
 * Elephant Studio: navegación y reordenación por teclado del lienzo. Lógica pura (sin React ni DOM) para poder
 * probarla: dado el árbol de bloques, a qué bloque pasa el foco con cada tecla, si un bloque puede subir o bajar dentro
 * de su lista y en qué sitio queda tras un cambio. Un bloque nunca sale de su sección o ventana por teclado: subir y
 * bajar solo recorren a sus hermanos (para cambiar de columna se sigue arrastrando).
 */
import type { PageBlock } from "../pageBlocks";
import { findBlock, type Found } from "./tree";

export type NavKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

/** Bloques con módulos dentro: una sección (varias columnas) o una ventana emergente (una). */
const childLists = (b: PageBlock): PageBlock[][] => (b.type === "section" || b.type === "modal" ? b.data.columns.map((c) => c.blocks) : []);

/** La lista (página o columna) donde está el bloque, con su sitio. */
export function siblingsOf(blocks: PageBlock[], id: string): { list: PageBlock[]; found: Found } | null {
  const found = findBlock(blocks, id);
  if (!found) return null;
  if (found.parent === null) return { list: blocks, found };
  const host = findBlock(blocks, found.parent);
  const list = host ? childLists(host.block)[found.col] : undefined;
  return list ? { list, found } : null;
}

/** Primer bloque de la página, o null si está vacía. */
export const firstBlockId = (blocks: PageBlock[]): string | null => blocks[0]?.id ?? null;

/**
 * A qué bloque pasa el foco con una tecla de navegación, o null si se queda donde está (extremo de la lista, bloque que
 * no contiene otros…). Abajo y arriba recorren hermanos; Inicio y Fin, el primero y el último; derecha entra en el primer
 * bloque del contenedor; izquierda sube al contenedor.
 */
export function navTarget(blocks: PageBlock[], id: string, key: NavKey): string | null {
  const s = siblingsOf(blocks, id);
  if (!s) return null;
  const { list, found } = s;
  switch (key) {
    case "ArrowDown":
      return list[found.index + 1]?.id ?? null;
    case "ArrowUp":
      return found.index > 0 ? list[found.index - 1].id : null;
    case "Home":
      return found.index > 0 ? list[0].id : null;
    case "End":
      return found.index < list.length - 1 ? list[list.length - 1].id : null;
    case "ArrowRight":
      return childLists(found.block).find((l) => l.length > 0)?.[0]?.id ?? null;
    case "ArrowLeft":
      return found.parent;
  }
}

export type MoveCheck = { ok: true; index: number; count: number } | { ok: false; reason: "start" | "end" | "missing" };

/** Si el bloque puede subir (-1) o bajar (1) un puesto dentro de su lista, y el puesto (desde 0) que ocuparía. */
export function moveStep(blocks: PageBlock[], id: string, dir: -1 | 1): MoveCheck {
  const s = siblingsOf(blocks, id);
  if (!s) return { ok: false, reason: "missing" };
  const index = s.found.index + dir;
  if (index < 0) return { ok: false, reason: "start" };
  if (index >= s.list.length) return { ok: false, reason: "end" };
  return { ok: true, index, count: s.list.length };
}

export interface BlockPosition {
  /** Puesto entre sus hermanos, desde 1 */
  pos: number;
  count: number;
  parent: string | null;
  col: number;
  /** Nivel del árbol, desde 1 (la página) */
  level: number;
}

export function positionOf(blocks: PageBlock[], id: string): BlockPosition | null {
  const s = siblingsOf(blocks, id);
  return s ? { pos: s.found.index + 1, count: s.list.length, parent: s.found.parent, col: s.found.col, level: s.found.depth + 1 } : null;
}

/** El nuevo puesto del bloque si ha cambiado de sitio entre dos versiones del documento; si no, null. */
export function movedTo(prev: PageBlock[], next: PageBlock[], id: string): BlockPosition | null {
  const a = positionOf(prev, id);
  const b = positionOf(next, id);
  if (!a || !b) return null;
  return a.pos !== b.pos || a.parent !== b.parent || a.col !== b.col ? b : null;
}

/** Bloque al que va el foco si el que lo tenía ya no existe: el hermano siguiente o anterior, el contenedor, o el primero. */
export function fallbackFocus(prev: PageBlock[], next: PageBlock[], id: string): string | null {
  if (findBlock(next, id)) return id;
  const s = siblingsOf(prev, id);
  if (s) {
    for (const cand of [s.list[s.found.index + 1], s.list[s.found.index - 1]]) if (cand && findBlock(next, cand.id)) return cand.id;
    if (s.found.parent && findBlock(next, s.found.parent)) return s.found.parent;
  }
  return firstBlockId(next);
}
