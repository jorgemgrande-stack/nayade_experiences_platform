/**
 * Elephant Studio: conjuntos de bloques. Una sección prediseñada o un diseño guardado con varias piezas se comporta
 * como una unidad (se ven sus límites y lo nuevo puede ir antes o después), sin dejar de poder editar cada pieza.
 *
 * Un conjunto son los bloques SEGUIDOS de la página con el mismo `group.id`: si alguien separa una pieza, deja de
 * formar parte del tramo sin necesidad de limpiar nada. Aquí están también las copias independientes: al insertar un
 * diseño, cada copia recibe identificadores nuevos y sus enlaces internos apuntan a sus propias piezas.
 */
import { duplicateBlocks, newBlockId, type PageBlock } from "../pageBlocks";
import { remapEffects } from "./effects";

/** Enlace a un bloque de la misma página (`#bloque-<id>`). */
export const BLOCK_HASH = "#bloque-";

export interface Run {
  id: string;
  name: string;
  /** Primer y último índice del conjunto en la página */
  from: number;
  to: number;
}

/** El conjunto de la página al que pertenece el bloque de ese índice (null si va suelto). */
export function groupRun(blocks: readonly PageBlock[], index: number): Run | null {
  const g = blocks[index]?.group;
  if (!g) return null;
  let from = index;
  let to = index;
  while (blocks[from - 1]?.group?.id === g.id) from--;
  while (blocks[to + 1]?.group?.id === g.id) to++;
  return { id: g.id, name: g.name, from, to };
}

/** Marca varios bloques nuevos como un conjunto; uno solo no lo es. */
export function asGroup(added: PageBlock[], name: string): PageBlock[] {
  if (added.length < 2) return added.map(ungrouped);
  const id = newBlockId();
  // Los efectos que apuntaban al conjunto de origen pasan a apuntar a este
  const renamed = new Map(added.flatMap((b) => (b.group ? [[b.group.id, id] as const] : [])));
  const grouped = added.map((b) => ({ ...b, group: { id, name } }));
  return renamed.size ? remapEffects(grouped, renamed) : grouped;
}

export function ungrouped(b: PageBlock): PageBlock {
  if (!b.group) return b;
  const { group: _g, ...rest } = b;
  return rest as PageBlock;
}

/** Lo que se mete en medio de un conjunto pasa a formar parte de él, para que no quede partido en dos. */
export function joinGroupAt(blocks: readonly PageBlock[], index: number, added: PageBlock[]): PageBlock[] {
  const before = blocks[index - 1]?.group;
  return before && blocks[index]?.group?.id === before.id ? added.map((b) => ({ ...b, group: before })) : added;
}

/** Cambia cada texto igual a un enlace interno antiguo (o su `href` dentro de un texto con formato) por el nuevo. */
function relink(value: unknown, links: Map<string, string>): unknown {
  if (typeof value === "string") {
    const exact = links.get(value);
    if (exact) return exact;
    return value.replace(/href="(#[a-z0-9_-]+)"/gi, (all, hash: string) => (links.has(hash) ? `href="${links.get(hash)}"` : all));
  }
  if (Array.isArray(value)) return value.map((v) => relink(v, links));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, relink(v, links)]));
  return value;
}

function everyBlock(list: readonly PageBlock[], visit: (b: PageBlock) => void): void {
  for (const b of list) {
    visit(b);
    if (b.type === "section" || b.type === "modal") for (const c of b.data.columns) everyBlock(c.blocks, visit);
  }
}

/** Primer nombre libre: `nombre`, `nombre-2`, `nombre-3`… */
function free(name: string, taken: Set<string>): string {
  let out = name;
  for (let n = 2; taken.has(out); n++) out = `${name.slice(0, 36)}-${n}`;
  taken.add(out);
  return out;
}

/**
 * Copia independiente de varios bloques para insertarlos en `page`: identificadores, anclas y direcciones de ventana
 * nuevas, y los enlaces que iban de una pieza a otra del conjunto apuntan a la copia.
 */
export function copyBlocks(source: readonly PageBlock[], page: readonly PageBlock[]): PageBlock[] {
  const anchors = new Set<string>();
  const slugs = new Set<string>();
  everyBlock(page, (b) => {
    if (b.style?.anchor) anchors.add(b.style.anchor);
    if (b.type === "modal") slugs.add(b.data.slug);
  });
  const originals: PageBlock[] = [];
  everyBlock(source, (b) => originals.push(b));
  const copies = duplicateBlocks(source);
  const flat: PageBlock[] = [];
  everyBlock(copies, (b) => flat.push(b));
  const links = new Map<string, string>();
  flat.forEach((c, i) => {
    const o = originals[i];
    links.set(`${BLOCK_HASH}${o.id}`, `${BLOCK_HASH}${c.id}`);
    if (c.style?.anchor) {
      const anchor = free(c.style.anchor, anchors);
      if (anchor !== o.style?.anchor) links.set(`#${o.style!.anchor}`, `#${anchor}`);
      c.style = { ...c.style, anchor };
    }
    if (c.type === "modal" && o.type === "modal") {
      const slug = free(o.data.slug, slugs);
      c.data = { ...c.data, slug };
      if (slug !== o.data.slug) links.set(`#modal-${o.data.slug}`, `#modal-${slug}`);
    }
  });
  const apply = (b: PageBlock): PageBlock => {
    if (b.type !== "section" && b.type !== "modal") return { ...b, data: relink(b.data, links) } as PageBlock;
    const { columns, ...own } = b.data;
    return { ...b, data: { ...(relink(own, links) as object), columns: columns.map((c) => ({ blocks: c.blocks.map(apply) })) } } as PageBlock;
  };
  return copies.map(apply);
}
