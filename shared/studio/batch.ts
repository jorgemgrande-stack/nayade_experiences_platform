/** Elephant Studio: operaciones en lote sobre varios bloques a la vez (ES-028). Puras: devuelven la página nueva, sin tocar la original. */
import { duplicateBlock, type Device, type PageBlock } from "../pageBlocks";
import { countBlocks, findBlock, insertBlocks, removeBlock, walk } from "./tree";
import { asGroup } from "./groups";

export type BatchAction = "hide" | "show" | "duplicate" | "delete" | "group";

/** Ids elegidos que existen aún, sin los que ya van dentro de otro elegido (al tocar el contenedor ya se toca su contenido). */
export function effectiveIds(blocks: PageBlock[], ids: ReadonlySet<string>): string[] {
  const out: string[] = [];
  walk(blocks, ({ block, parent }) => {
    if (!ids.has(block.id)) return;
    let p: string | null = parent;
    while (p) { if (ids.has(p)) return; p = findBlock(blocks, p)?.parent ?? null; }
    out.push(block.id);
  });
  return out;
}

/** Aplica `fn` al bloque con ese id (y deja el resto igual), a cualquier profundidad. */
function mapBlock(blocks: PageBlock[], id: string, fn: (b: PageBlock) => PageBlock): PageBlock[] {
  return blocks.map((b) => {
    if (b.id === id) return fn(b);
    if (b.type === "section" || b.type === "modal") {
      const columns = b.data.columns.map((c) => ({ ...c, blocks: mapBlock(c.blocks, id, fn) }));
      return { ...b, data: { ...b.data, columns } } as PageBlock;
    }
    return b;
  });
}

/** Oculta o muestra los bloques en un dispositivo; la vigencia y el resto del estilo no cambian. */
export function setHiddenOn(blocks: PageBlock[], ids: readonly string[], device: Device, hidden: boolean): PageBlock[] {
  let out = blocks;
  for (const id of ids) {
    out = mapBlock(out, id, (b) => {
      const cur = b.style?.hideOn ?? [];
      const next = hidden ? (cur.includes(device) ? cur : [...cur, device]) : cur.filter((d) => d !== device);
      if (!b.style && !hidden) return b;
      return { ...b, style: { ...(b.style as NonNullable<PageBlock["style"]>), hideOn: next } } as PageBlock;
    });
  }
  return out;
}

/**
 * Crea un conjunto (ES-037) con los bloques de primer nivel elegidos: se juntan, en su orden, donde está el primero, y comparten
 * el mismo `group`. Los que van dentro de una columna o ya están bloqueados no se mueven (`skipped`). Menos de dos = no hay conjunto.
 */
export function groupMany(blocks: PageBlock[], ids: readonly string[], name: string, locked: ReadonlySet<string> = new Set()): { blocks: PageBlock[]; grouped: string[]; skipped: string[] } {
  const wanted = new Set(ids);
  const top = blocks.filter((b) => wanted.has(b.id) && !locked.has(b.id));
  const skipped = ids.filter((id) => !top.some((b) => b.id === id));
  if (top.length < 2) return { blocks, grouped: [], skipped };
  const grouped = asGroup(top, name);
  const first = blocks.findIndex((b) => b.id === top[0].id);
  const rest = blocks.filter((b) => !top.some((t) => t.id === b.id));
  const before = blocks.slice(0, first).filter((b) => !top.some((t) => t.id === b.id)).length;
  return { blocks: [...rest.slice(0, before), ...grouped, ...rest.slice(before)], grouped: grouped.map((b) => b.id), skipped };
}

export function removeMany(blocks: PageBlock[], ids: readonly string[]): PageBlock[] {
  return ids.reduce((acc, id) => removeBlock(acc, id), blocks);
}

/** Duplica cada bloque justo detrás del original. Las ventanas emergentes se saltan (llevan una dirección única). */
export function duplicateMany(blocks: PageBlock[], ids: readonly string[]): { blocks: PageBlock[]; copies: string[] } {
  let out = blocks;
  const copies: string[] = [];
  // de atrás hacia delante: los índices de los anteriores no se mueven
  const ordered: Array<{ id: string; at: ReturnType<typeof findBlock> }> = ids.map((id) => ({ id, at: findBlock(blocks, id) })).filter((x) => x.at && x.at.block.type !== "modal");
  ordered.sort((a, b) => (b.at!.depth - a.at!.depth) || (b.at!.index - a.at!.index));
  for (const { id } of ordered) {
    const f = findBlock(out, id);
    if (!f) continue;
    const copy = duplicateBlock(f.block);
    out = insertBlocks(out, { parent: f.parent, col: f.col, index: f.index + 1 }, [copy]);
    copies.push(copy.id);
  }
  return { blocks: out, copies };
}

/** Cuántos bloques sumaría duplicar estos (para respetar el límite de la página). */
export function duplicateCost(blocks: PageBlock[], ids: readonly string[]): number {
  return ids.reduce((n, id) => { const f = findBlock(blocks, id); return n + (f && f.block.type !== "modal" ? countBlocks([f.block]) : 0); }, 0);
}
