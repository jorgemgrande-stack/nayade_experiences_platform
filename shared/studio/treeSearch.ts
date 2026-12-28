/** Elephant Studio: búsqueda en el árbol de Estructura (ES-029). Pura: devuelve los bloques que se muestran. */
import { walk } from "./tree";
import type { PageBlock } from "../pageBlocks";

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Con una búsqueda, los ids de los bloques que coinciden más sus contenedores (para poder llegar a ellos).
 * Sin búsqueda (o solo espacios) devuelve `null`: se muestra todo.
 */
export function visibleIds(blocks: PageBlock[], query: string, textOf: (b: PageBlock) => string): Set<string> | null {
  const q = norm(query.trim());
  if (!q) return null;
  const parentOf = new Map<string, string | null>();
  const hits: string[] = [];
  walk(blocks, ({ block, parent }) => {
    parentOf.set(block.id, parent);
    if (norm(textOf(block)).includes(q)) hits.push(block.id);
  });
  const out = new Set<string>();
  for (const id of hits) {
    let cur: string | null | undefined = id;
    while (cur && !out.has(cur)) { out.add(cur); cur = parentOf.get(cur); }
  }
  return out;
}

/** Ids de las secciones que se pliegan: los de `folded` que existen aún; una búsqueda activa siempre despliega. */
export function foldedIds(folded: ReadonlySet<string>, searching: boolean): ReadonlySet<string> {
  return searching ? new Set<string>() : folded;
}
