/**
 * Elephant Studio: insertar desde la biblioteca. Lo que comparten el panel y el «+» (qué elementos se ofrecen al
 * buscar), dónde caerá lo nuevo (para decirlo antes de insertar) y cuándo un arrastre era en realidad un clic.
 */
import type { PageBlock } from "../pageBlocks";
import { LIBRARY_ELEMENTS, libraryMatch, type ModuleDef } from "./modules";
import { findBlock, type Place } from "./tree";

type Tx = (s: string) => string;

/** Los elementos por categoría que coinciden con la búsqueda (nombre y descripción en el idioma del editor, o categoría). */
export function libraryElements(modules: readonly ModuleDef[], q: string, tx: Tx) {
  const byType = new Map(modules.map((m) => [m.type as string, m]));
  return LIBRARY_ELEMENTS.map((g) => ({
    ...g,
    list: g.types
      .map((t) => byType.get(t))
      .filter((m): m is ModuleDef => !!m && (libraryMatch(q, tx(m.label), tx(m.description), m.keywords, m.label) || libraryMatch(q, tx(g.label), g.label))),
  })).filter((g) => g.list.length > 0);
}

export type Destination =
  | { kind: "end" }
  | { kind: "start" }
  | { kind: "after"; block: PageBlock }
  | { kind: "inside"; section: PageBlock; col: number; after: PageBlock | null };

/** Dónde queda un sitio, contado con los bloques que lo rodean. */
export function destinationOf(blocks: PageBlock[], place: Place): Destination {
  if (place.parent !== null) {
    const host = findBlock(blocks, place.parent)?.block;
    if (host && (host.type === "section" || host.type === "modal")) {
      return { kind: "inside", section: host, col: place.col, after: host.data.columns[place.col]?.blocks[place.index - 1] ?? null };
    }
    return { kind: "end" };
  }
  if (place.index >= blocks.length) return { kind: "end" };
  return place.index <= 0 ? { kind: "start" } : { kind: "after", block: blocks[place.index - 1] };
}

/** Un botón arrastrable que se suelta casi donde se pulsó, sin destino, era un clic con el pulso de una persona. */
export function wasClick(start: { x: number; y: number } | null, end: { x: number; y: number }, dropEffect: string): boolean {
  return !!start && dropEffect === "none" && Math.hypot(end.x - start.x, end.y - start.y) < 10;
}
