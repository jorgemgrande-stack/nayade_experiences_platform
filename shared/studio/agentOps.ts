/**
 * Elephant Studio ES-049: operaciones sobre la página que usan las herramientas para agentes de IA (y, al ser puras, cualquier otro cliente).
 * Reutilizan EXACTAMENTE las funciones del editor (`tree.ts`, `batch.ts`, `createBlock`, `duplicateBlock`): ni lógica propia del árbol ni acceso a datos.
 * Nunca mutan la página original. El saneado final (`normalizeBlocks`) lo aplica quien las ejecuta sobre la página completa.
 */
import { BLOCK_TYPES, createBlock, duplicateBlock, type BlockType, type Device, type PageBlock } from "../pageBlocks";
import { BLOCK_EXT_KEYS } from "./blockExt";
import { duplicateCost, removeMany, setHiddenOn } from "./batch";
import { countBlocks, findBlock, insertBlocks, mapBlock, moveBlock, placeProblem, syncSectionColumns, walk, type Place } from "./tree";

/** Lugar de destino en el lenguaje de las herramientas: `padre` null = la propia página. */
export interface AgentPlace { padre?: string | null; columna?: number; posicion?: number }

/** Cambios sobre un bloque. `datos` y `estilo` se fusionan campo a campo; el resto de propiedades se sustituyen enteras. */
export interface AgentPatch {
  datos?: Record<string, unknown>;
  estilo?: Record<string, unknown>;
  /** Propiedades de nivel de bloque: responsive, space, label, layers, divider, group, effects, parts, interact, typo, look, pos, box, vec, anim, vis */
  propiedades?: Record<string, unknown>;
  /** Propiedades de nivel de bloque que se eliminan (vuelven a su valor por defecto) */
  quitar?: string[];
}

export type AgentOp =
  | { op: "crear"; tipo: BlockType; datos?: Record<string, unknown>; cambios?: AgentPatch; lugar?: AgentPlace }
  | { op: "modificar"; id: string; cambios: AgentPatch }
  | { op: "mover"; id: string; lugar: AgentPlace }
  | { op: "duplicar"; id: string }
  | { op: "eliminar"; id: string }
  | { op: "visibilidad"; ids: string[]; dispositivo: Device; oculto: boolean };

/** Propiedades de bloque (fuera de `data` y `style`) que una herramienta puede escribir: las del registro `blockExt` y las universales. */
export const BLOCK_LEVEL_PROPS = ["responsive", "space", "label", "layers", "divider", "group", "effects", "parts", ...BLOCK_EXT_KEYS] as const;
const LEVEL_SET = new Set<string>(BLOCK_LEVEL_PROPS);

/** Error de una operación (con el número de la operación dentro del lote, desde 1). */
export class AgentOpError extends Error {
  constructor(message: string, readonly opIndex?: number) {
    super(opIndex ? `Operación ${opIndex}: ${message}` : message);
    this.name = "AgentOpError";
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Copia superficial que descarta claves peligrosas (el objeto viene de fuera). */
function safeAssign(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const k of Object.keys(extra)) if (!FORBIDDEN_KEYS.has(k)) out[k] = extra[k];
  return out;
}

export function toPlace(blocks: PageBlock[], lugar: AgentPlace | undefined): Place {
  const parent = lugar?.padre ?? null;
  const col = lugar?.columna ?? 0;
  if (lugar?.posicion !== undefined) return { parent, col, index: lugar.posicion };
  // Sin posición: al final de la lista de destino
  if (parent === null) return { parent, col, index: blocks.length };
  const host = findBlock(blocks, parent);
  const cols = host && (host.block.type === "section" || host.block.type === "modal") ? host.block.data.columns : null;
  return { parent, col, index: cols?.[col]?.blocks.length ?? 0 };
}

/** Aplica los cambios a UN bloque (sin tocar sus hijos: `data.columns` no se puede sustituir desde aquí). */
export function patchBlock(b: PageBlock, p: AgentPatch): PageBlock {
  let next: Record<string, unknown> = { ...(b as unknown as Record<string, unknown>) };
  if (p.datos) {
    if ("columns" in p.datos) throw new AgentOpError("El contenido de las columnas no se cambia con «datos.columns»: crea, mueve o elimina los bloques de dentro.");
    next.data = safeAssign(next.data as Record<string, unknown>, p.datos);
    // BE-05: si se escribe el titular como texto sin dar su versión con formato, la versión con formato anterior deja de valer
    if ("title" in p.datos && !("titleRich" in p.datos)) delete (next.data as Record<string, unknown>).titleRich;
  }
  if (p.estilo) next.style = safeAssign((isRecord(next.style) ? next.style : {}), p.estilo);
  for (const k of Object.keys(p.propiedades ?? {})) {
    if (!LEVEL_SET.has(k)) throw new AgentOpError(`La propiedad «${k}» no existe. Admitidas: ${BLOCK_LEVEL_PROPS.join(", ")}.`);
    next[k] = (p.propiedades as Record<string, unknown>)[k];
  }
  for (const k of p.quitar ?? []) {
    if (!LEVEL_SET.has(k)) throw new AgentOpError(`No se puede quitar «${k}». Admitidas: ${BLOCK_LEVEL_PROPS.join(", ")}.`);
    delete next[k];
  }
  return syncSectionColumns(next as unknown as PageBlock);
}

export interface OpsResult {
  blocks: PageBlock[];
  /** Identificadores de los bloques creados o copiados, en el orden de las operaciones */
  creados: string[];
}

/**
 * Aplica las operaciones EN ORDEN sobre la página; si una falla se lanza `AgentOpError` y no queda nada a medias (la página original no se toca).
 * `maxBloques` es el límite de bloques de la página (el saneado lo vuelve a comprobar).
 */
export function applyOps(blocks: PageBlock[], ops: readonly AgentOp[], maxBloques: number): OpsResult {
  let out = blocks;
  const creados: string[] = [];
  ops.forEach((op, i) => {
    const n = i + 1;
    const need = (id: string) => {
      const f = findBlock(out, id);
      if (!f) throw new AgentOpError(`El bloque «${id}» no existe en la página.`, n);
      return f;
    };
    try {
      switch (op.op) {
        case "crear": {
          if (!(BLOCK_TYPES as readonly string[]).includes(op.tipo)) throw new AgentOpError(`El tipo «${op.tipo}» no existe.`);
          let b: PageBlock = createBlock(op.tipo, op.datos as never);
          if (op.cambios) b = patchBlock(b, op.cambios);
          const place = toPlace(out, op.lugar);
          if (place.parent !== null) need(place.parent);
          const problem = placeProblem(out, place, [b]);
          if (problem) throw new AgentOpError(problem);
          if (countBlocks(out) + countBlocks([b]) > maxBloques) throw new AgentOpError(`La página admite hasta ${maxBloques} bloques.`);
          out = insertBlocks(out, place, [b]);
          creados.push(b.id);
          break;
        }
        case "modificar": {
          need(op.id);
          const patch = op.cambios;
          out = mapBlock(out, op.id, (b) => patchBlock(b, patch));
          break;
        }
        case "mover": {
          const f = need(op.id);
          const place = toPlace(out, op.lugar);
          if (place.parent !== null) need(place.parent);
          const before = out;
          out = moveBlock(out, op.id, place);
          // `moveBlock` devuelve la misma página cuando el destino no vale (dentro de sí mismo, demasiado anidado) o no hay cambio
          if (out === before) {
            const problem = placeProblem(before, place, [f.block]);
            const same = f.parent === place.parent && f.col === place.col && (f.index === place.index || f.index + 1 === place.index);
            if (problem) throw new AgentOpError(problem);
            if (!same) throw new AgentOpError("Ese destino no es válido (un bloque no puede ir dentro de sí mismo).");
          }
          break;
        }
        case "duplicar": {
          const f = need(op.id);
          if (f.block.type === "modal") throw new AgentOpError("Las ventanas emergentes no se duplican (llevan una dirección única).");
          if (countBlocks(out) + duplicateCost(out, [op.id]) > maxBloques) throw new AgentOpError(`La página admite hasta ${maxBloques} bloques.`);
          const copy = duplicateBlock(f.block);
          out = insertBlocks(out, { parent: f.parent, col: f.col, index: f.index + 1 }, [copy]);
          creados.push(copy.id);
          break;
        }
        case "eliminar": {
          need(op.id);
          out = removeMany(out, [op.id]);
          break;
        }
        case "visibilidad": {
          op.ids.forEach(need);
          out = setHiddenOn(out, op.ids, op.dispositivo, op.oculto);
          break;
        }
      }
    } catch (e) {
      if (e instanceof AgentOpError && e.opIndex === undefined) throw new AgentOpError(e.message, n);
      throw e;
    }
  });
  return { blocks: out, creados };
}

// ─── Lectura ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OutlineNode { id: string; tipo: string; nombre?: string; resumen: string; hijos?: Array<{ columna: number; bloques: OutlineNode[] }> }

const strOf = (v: unknown): string => (typeof v === "string" ? v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "");

/** Resumen de una línea de lo que dice el bloque (para que un agente se oriente sin leer todo). */
export function blockSummary(b: PageBlock): string {
  const d = b.data as unknown as Record<string, unknown>;
  const text = strOf(d.title) || strOf(d.heading) || strOf(d.label) || strOf(d.buttonLabel) || strOf(d.html) || strOf(d.text) || strOf(d.caption) || strOf(d.alt);
  return text.slice(0, 80);
}

/** Jerarquía de la página: tipo, nombre, resumen e hijos por columna. */
export function pageOutline(blocks: PageBlock[]): OutlineNode[] {
  const node = (b: PageBlock): OutlineNode => {
    const n: OutlineNode = { id: b.id, tipo: b.type, ...(b.label ? { nombre: b.label } : {}), resumen: blockSummary(b) };
    if (b.type === "section" || b.type === "modal") n.hijos = b.data.columns.map((c, i) => ({ columna: i, bloques: c.blocks.map(node) }));
    return n;
  };
  return blocks.map(node);
}

/** Dónde está un bloque (para leer_bloque). */
export function locate(blocks: PageBlock[], id: string): { padre: string | null; columna: number; posicion: number; profundidad: number } | null {
  const f = findBlock(blocks, id);
  return f ? { padre: f.parent, columna: f.col, posicion: f.index, profundidad: f.depth } : null;
}

/** Todos los ids de bloque de la página (para comprobar que dos páginas no comparten). */
export function allIds(blocks: PageBlock[]): string[] {
  const ids: string[] = [];
  walk(blocks, ({ block }) => ids.push(block.id));
  return ids;
}
