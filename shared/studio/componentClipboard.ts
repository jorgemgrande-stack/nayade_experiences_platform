/**
 * Elephant Studio ES-037: portapapeles de componentes entre páginas. Guarda uno o varios bloques (con todo lo que llevan
 * dentro) en el almacenamiento del navegador, así que sobrevive al cambio de página y a recargar. Al pegar, cada copia
 * recibe identificadores, anclas y direcciones de ventana nuevos. Lee también el formato antiguo (un solo bloque).
 */
import { BLOCK_TYPES, type PageBlock } from "../pageBlocks";
import { copyBlocks } from "./groups";
import { effectiveIds } from "./batch";
import { findBlock } from "./tree";

export const COMPONENT_CLIPBOARD_KEY = "elephant-studio-portapapeles";
export const COMPONENT_CLIPBOARD_MAX = 30;

export interface ComponentClip { v: 2; blocks: PageBlock[]; from?: string; at?: number }

const okBlock = (b: unknown): b is PageBlock => !!b && typeof b === "object" && typeof (b as PageBlock).id === "string" && (BLOCK_TYPES as readonly string[]).includes((b as PageBlock).type) && !!(b as PageBlock).data;

/** Lo que hay en el portapapeles (formato nuevo o el bloque suelto de antes); null si no sirve. */
export function readComponentClip(raw: unknown): ComponentClip | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.blocks)) {
    const blocks = r.blocks.filter(okBlock).slice(0, COMPONENT_CLIPBOARD_MAX);
    return blocks.length ? { v: 2, blocks, ...(typeof r.from === "string" ? { from: r.from } : {}) } : null;
  }
  return okBlock(raw) ? { v: 2, blocks: [raw] } : null;
}

/** Lo que se copia: los bloques de esas ids (sin los que ya van dentro de otro elegido), en el orden de la página. Un conjunto elegido por uno de sus miembros va entero. */
export function buildComponentClip(blocks: PageBlock[], ids: readonly string[], from?: string): ComponentClip | null {
  const want = new Set(ids);
  for (const id of ids) {
    const g = findBlock(blocks, id)?.block.group;
    if (g) blocks.forEach((b) => b.group?.id === g.id && want.add(b.id));
  }
  const top = effectiveIds(blocks, want);
  const picked = top.map((id) => findBlock(blocks, id)?.block).filter((b): b is PageBlock => !!b).slice(0, COMPONENT_CLIPBOARD_MAX);
  return picked.length ? { v: 2, blocks: JSON.parse(JSON.stringify(picked)) as PageBlock[], ...(from ? { from } : {}) } : null;
}

/** Copias listas para insertar en `page` (ids nuevos; las ventanas emergentes no se pegan dos veces con la misma dirección). */
export function pasteComponents(clip: ComponentClip, page: readonly PageBlock[]): PageBlock[] {
  return copyBlocks(clip.blocks, page);
}
