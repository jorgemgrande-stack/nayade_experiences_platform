/**
 * Elephant Studio: enlazar un botón con una sección de la misma página, sin escribir direcciones. El enlace es
 * `#bloque-<id>`: el identificador no cambia al renombrar ni al mover la sección. Solo llevan ese `id` en la web los
 * bloques a los que de verdad apunta algún enlace (las páginas sin enlaces así se pintan igual que antes).
 */
import { connectorTargets } from "./vector";
import { blockLabel, type PageBlock } from "../pageBlocks";
import { BLOCK_HASH } from "./groups";
import { walk } from "./tree";

/** Bloques que no se ofrecen como destino: no se ven como una sección. */
const NOT_A_TARGET = new Set(["separator", "spacer", "modal", "button", "button_group", "icon", "breadcrumbs"]);
/** Cómo llama una persona a la sección, cuando no es el nombre del módulo. */
const FRIENDLY: Record<string, string> = { contact_form: "Contacto", faq: "Preguntas", accordion: "Preguntas" };

const titleOf = (b: PageBlock): string => {
  const d = b.data as unknown as { title?: unknown; slides?: Array<{ title?: string }> };
  return (typeof d.title === "string" && d.title.trim()) || d.slides?.[0]?.title?.trim() || "";
};

export interface SectionTarget {
  id: string;
  url: string;
  /** «¿Hablamos? (Contacto)»; sin título, el nombre del módulo. Los repetidos se numeran. */
  label: string;
}

export function sectionTargets(blocks: PageBlock[], tx: (s: string) => string): SectionTarget[] {
  const out: SectionTarget[] = [];
  const seen = new Map<string, number>();
  walk(blocks, ({ block }) => {
    if (NOT_A_TARGET.has(block.type)) return;
    const kind = tx(FRIENDLY[block.type] ?? blockLabel(block.type));
    const title = titleOf(block);
    const name = title && title !== kind ? `${title.length > 40 ? title.slice(0, 39) + "…" : title} (${kind})` : kind;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    out.push({ id: block.id, url: `${BLOCK_HASH}${block.id}`, label: n > 1 ? `${name} · ${n}` : name });
  });
  return out;
}

/** Identificadores de los bloques a los que apunta algún enlace de la página (también desde un texto con formato). */
export function linkedBlockIds(blocks: PageBlock[]): Set<string> {
  const found = new Set<string>();
  const text = JSON.stringify(blocks);
  const re = /#bloque-([a-z0-9_-]{1,64})/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) found.add(m[1]);
  // ES-040: los conectores localizan sus extremos por el identificador del bloque
  walk(blocks, ({ block }) => { connectorTargets(block).forEach((id) => found.add(id)); });
  return found;
}
