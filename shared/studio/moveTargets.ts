/**
 * «Mover a…» (ST-12): destinos a los que se puede llevar un bloque sin arrastrarlo (teclado, móvil, lectores de
 * pantalla). Solo salen destinos válidos: nunca dentro del propio bloque, ni donde la estructura no lo admite.
 */
import { blockLabel, type PageBlock } from "../pageBlocks";
import { placeProblem, walk, type Place } from "./tree";

export interface MoveTarget {
  /** Frase en español con {parámetros}, para traducirla en el editor */
  label: string;
  params?: Record<string, string | number>;
  place: Place;
}

export function moveTargets(blocks: PageBlock[], id: string): MoveTarget[] {
  const out: MoveTarget[] = [];
  let self: PageBlock | null = null;
  const inside = new Set<string>();
  walk(blocks, (f) => { if (f.block.id === id) { self = f.block; walk([f.block], (x) => inside.add(x.block.id)); } });
  if (!self) return out;
  const me = self as PageBlock;
  const top = blocks;
  const myIdx = top.findIndex((b) => b.id === id);
  const n = (i: number) => i + 1;
  // Nivel de página: al principio, tras cada bloque y al final (sin repetir el sitio donde ya está)
  const spots: Array<{ index: number; label: string; params?: Record<string, string | number> }> = [{ index: 0, label: "Al principio de la página" }];
  top.forEach((b, i) => { if (b.id !== id) spots.push({ index: i + 1, label: "Después del bloque {n}: {type}", params: { n: n(i), type: blockLabel(b.type) } }); });
  for (const s of spots) {
    const stays = myIdx >= 0 && (s.index === myIdx || s.index === myIdx + 1);
    if (!stays) out.push({ label: s.label, params: s.params, place: { parent: null, col: 0, index: s.index } });
  }
  // Dentro de columnas de secciones (al final de la columna), si la estructura lo admite
  walk(blocks, (f) => {
    const b = f.block;
    if ((b.type !== "section" && b.type !== "modal") || inside.has(b.id)) return;
    b.data.columns.forEach((c, ci) => {
      const place: Place = { parent: b.id, col: ci, index: c.blocks.length };
      const already = c.blocks.some((x) => x.id === id);
      if (already || placeProblem(blocks, place, [me])) return;
      out.push({ label: "Dentro de «{type}» ({n}), columna {col}, al final", params: { type: blockLabel(b.type), n: n(top.findIndex((x) => x.id === (f.parent ?? b.id))), col: ci + 1 }, place });
    });
  });
  return out;
}
