/**
 * Elephant Studio, lienzo con muchos bloques: cada bloque se vuelve a pintar solo si cambia algo de lo que lo afecta.
 * Solo lo usa el lienzo del editor; la web publicada no pasa por aquí.
 *
 * Qué afecta a un bloque y cómo se cubre:
 * - Propiedades (`CanvasItemProps`): el bloque y lo que lleva dentro, posición, columna, vista previa, título de la página,
 *   titular principal, conjunto y puntos de ruptura. Se comparan todas por identidad; `shareStructure` conserva la de lo que
 *   llega igual en cada mensaje del editor.
 * - Edición (`StudioEdit`): ver `sameEditForBlock`. Un campo que no conozca se compara por identidad (repinta). El bloque
 *   seleccionado sigue la misma regla: se repinta cuando cambia algo suyo, no con cada mensaje.
 * - Contextos (idioma, datos de la página, efectos, colecciones, enlaces internos…), consultas y estado propio: React los
 *   hace llegar aunque el bloque esté memorizado.
 */
import { memo, type ReactNode } from "react";
import type { PageBlock } from "@shared/pageBlocks";
import { walk } from "@shared/studio/tree";
import type { StudioEdit } from "./PageBlocksView";

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const idOf = (v: unknown): string | null => (isPlain(v) && typeof v.id === "string" ? v.id : null);

/**
 * Devuelve `next` reutilizando de `prev` cada objeto o lista de contenido idéntico: así «no ha cambiado» es «es el mismo».
 * Los elementos con `id` se emparejan por él, para que mover o insertar uno no cambie a sus vecinos.
 */
export function shareStructure<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(prev)) return next;
    const byId = new Map<string, unknown>();
    for (const v of prev) {
      const id = idOf(v);
      if (id !== null) byId.set(id, v);
    }
    let same = prev.length === next.length;
    const out = next.map((v, i) => {
      const id = idOf(v);
      const shared = shareStructure(id !== null && byId.has(id) ? byId.get(id) : prev[i], v);
      if (shared !== prev[i]) same = false;
      return shared;
    });
    return (same ? prev : out) as T;
  }
  if (!isPlain(next) || !isPlain(prev)) return next;
  const keys = Object.keys(next);
  let same = keys.length === Object.keys(prev).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    out[k] = shareStructure(prev[k], (next as Record<string, unknown>)[k]);
    if (!Object.prototype.hasOwnProperty.call(prev, k) || out[k] !== prev[k]) same = false;
  }
  return (same ? prev : out) as T;
}

/** Los ids que un bloque pinta: el suyo, los de sus columnas y los del contenido de un bloque global. */
export function subtreeIds(block: PageBlock): Set<string> {
  const ids = new Set<string>();
  const add = (list: PageBlock[]) =>
    walk(list, ({ block: b }) => {
      ids.add(b.id);
      if (b.type === "global_ref") add(b.data.resolved ?? []);
    });
  add([block]);
  return ids;
}

const sameValue = (a: unknown, b: unknown) => shareStructure(a, b) === a;

/** ¿Pinta este bloque lo mismo con `next` que con `prev`? */
export function sameEditForBlock(prev: StudioEdit, next: StudioEdit, block: PageBlock, parent: string | null): boolean {
  if (prev === next) return true;
  const ids = subtreeIds(block);
  const mine = (id: string | null | undefined) => !!id && ids.has(id);
  const keys = Array.from(new Set([...Object.keys(prev), ...Object.keys(next)])) as (keyof StudioEdit)[];
  return keys.every((key) => {
    switch (key) {
      case "selectedId":
        // Solo importa si la selección está dentro de este bloque y en cuál
        return (mine(prev.selectedId) ? prev.selectedId : null) === (mine(next.selectedId) ? next.selectedId : null);
      case "selectedPart":
      case "itemFocus": {
        const own = (v: StudioEdit) => (mine(v[key]?.blockId) ? v[key] : null);
        return sameValue(own(prev), own(next));
      }
      case "raw":
        // El texto guardado (sin sustituir los datos de la empresa) y el tipo del contenedor
        return Array.from(ids).every((id) => prev.raw.get(id) === next.raw.get(id)) && (parent === null || prev.raw.get(parent)?.type === next.raw.get(parent)?.type);
      case "a11y": {
        const a = prev.a11y;
        const b = next.a11y;
        if (!a || !b) return a === b;
        const names = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])) as (keyof typeof a)[];
        return names.every((n) => (n === "rovingId" ? (mine(a.rovingId) ? a.rovingId : null) === (mine(b.rovingId) ? b.rovingId : null) : Object.is(a[n], b[n])));
      }
      default:
        return Object.is(prev[key], next[key]);
    }
  });
}

export interface CanvasItemProps {
  ed: StudioEdit;
  block: PageBlock;
  index: number;
  count: number;
  parent: string | null;
  col: number;
  preview?: boolean;
  pageTitle?: string;
  /** Es el bloque que lleva el titular principal */
  first: boolean;
  /** Sus capas de fondo las pinta el envoltorio común del tramo de fondo continuo */
  sharedBg: boolean;
  /** Puntos de ruptura del sitio: el CSS por dispositivo se genera al pintar */
  breakpoints: unknown;
  /** Nombre del conjunto al que pertenece, si es de uno */
  group: string | null;
  groupStart: boolean;
  groupEnd: boolean;
  render: (props: CanvasItemProps) => ReactNode;
}

export function sameCanvasItem(prev: CanvasItemProps, next: CanvasItemProps): boolean {
  const keys = Array.from(new Set([...Object.keys(prev), ...Object.keys(next)])) as (keyof CanvasItemProps)[];
  // `ed` al final: primero lo barato, y para entonces ya se sabe que el bloque es el mismo
  return keys.every((k) => k === "ed" || Object.is(prev[k], next[k])) && sameEditForBlock(prev.ed, next.ed, next.block, next.parent);
}

export const CanvasItem = memo(function CanvasItem(props: CanvasItemProps) {
  return props.render(props);
}, sameCanvasItem);
