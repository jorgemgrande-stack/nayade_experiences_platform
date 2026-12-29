/**
 * Elephant Studio ES-037: gestor de capas. Operaciones puras sobre el árbol de la página (devuelven la lista nueva, sin
 * mutar). Lo que se guarda con la página es `label` (nombre) y `locked`; ocultar temporalmente en el editor es solo de
 * sesión y no pasa por aquí. Un bloque conserva siempre su id al moverse, bloquearse, renombrarse o cambiar de contenedor.
 */
import { cleanBlockLabel, type Device, type PageBlock } from "../pageBlocks";
import { asGroup, copyBlocks } from "./groups";
import { findBlock, insertBlocks, mapBlock, walk, type Place } from "./tree";

/** Ids de un bloque y de todo lo que lleva dentro. */
export function subtreeIds(block: PageBlock): string[] {
  const out: string[] = [];
  walk([block], (f) => out.push(f.block.id));
  return out;
}

/** Bloquea o desbloquea. `locked` solo existe cuando es `true` (así las páginas existentes no cambian). */
export function setLocked(blocks: PageBlock[], ids: readonly string[], locked: boolean): PageBlock[] {
  let out = blocks;
  for (const id of ids) {
    out = mapBlock(out, id, (b) => {
      if (locked) return b.locked ? b : ({ ...b, locked: true } as PageBlock);
      if (!b.locked) return b;
      const { locked: _l, ...rest } = b;
      return rest as PageBlock;
    });
  }
  return out;
}

/** El bloque está bloqueado él mismo o por un contenedor bloqueado. */
export function isLocked(blocks: PageBlock[], id: string): boolean {
  let cur: string | null = id;
  while (cur) {
    const f = findBlock(blocks, cur);
    if (!f) return false;
    if (f.block.locked) return true;
    cur = f.parent;
  }
  return false;
}

/** Cuántos de estos bloques están bloqueados (por sí mismos o por un contenedor). */
export function lockedCount(blocks: PageBlock[], ids: readonly string[]): number {
  return ids.filter((id) => isLocked(blocks, id)).length;
}

/**
 * Por qué no se puede mover `id` a `place`, o null si se puede: el bloque o su contenedor de origen están bloqueados,
 * o el destino es un contenedor bloqueado.
 */
export function moveLockProblem(blocks: PageBlock[], id: string, place: Place): string | null {
  if (isLocked(blocks, id)) return "Este bloque está bloqueado: desbloquéalo en Estructura para moverlo.";
  if (place.parent && isLocked(blocks, place.parent)) return "Ese contenedor está bloqueado: no se pueden añadir bloques dentro.";
  return null;
}

/** Cambia el nombre de capa; vacío restablece el nombre del módulo. El id no cambia. */
export function renameLayer(blocks: PageBlock[], id: string, name: string): PageBlock[] {
  const label = cleanBlockLabel(name);
  return mapBlock(blocks, id, (b) => {
    if (label) return b.label === label ? b : ({ ...b, label } as PageBlock);
    if (!b.label) return b;
    const { label: _l, ...rest } = b;
    return rest as PageBlock;
  });
}

/** Oculta o muestra UN bloque en UN dispositivo (visibilidad publicada por dispositivo, no la del editor). */
export function toggleDevice(blocks: PageBlock[], id: string, device: Device): PageBlock[] {
  return mapBlock(blocks, id, (b) => {
    const cur = b.style?.hideOn ?? [];
    const next = cur.includes(device) ? cur.filter((d) => d !== device) : [...cur, device];
    if (!b.style) return { ...b, style: { hideOn: next } } as unknown as PageBlock;
    return { ...b, style: { ...b.style, hideOn: next } } as PageBlock;
  });
}

/** Dispositivos en los que el bloque se oculta al publicar. */
export const hiddenDevices = (b: PageBlock): Device[] => (b.style?.hideOn ?? []) as Device[];

/** Ids de los bloques de un conjunto (los seguidos de la página con el mismo `group.id`). */
export function groupMembers(blocks: readonly PageBlock[], groupId: string): PageBlock[] {
  return blocks.filter((b) => b.group?.id === groupId);
}

/** Duplica un conjunto entero: copia con ids nuevos, justo detrás del último y como conjunto nuevo «nombre (copia)». */
export function duplicateGroup(blocks: PageBlock[], groupId: string, copySuffix = "copia"): { blocks: PageBlock[]; copies: string[] } | null {
  const members = groupMembers(blocks, groupId);
  if (members.length < 2) return null;
  const last = members[members.length - 1];
  const at = blocks.findIndex((b) => b.id === last.id);
  const name = `${members[0].group!.name.slice(0, 50)} (${copySuffix})`;
  const copies = asGroup(copyBlocks(members, blocks), name);
  return { blocks: insertBlocks(blocks, { parent: null, col: 0, index: at + 1 }, copies), copies: copies.map((c) => c.id) };
}

/** Ids a ocultar del lienzo (solo editor) con los bloques que ya no existen descartados. */
export function aliveIds(blocks: PageBlock[], ids: Iterable<string>): string[] {
  const all = new Set<string>();
  walk(blocks, (f) => all.add(f.block.id));
  return Array.from(ids).filter((id) => all.has(id));
}

/** Pila de bloques bajo el puntero (de arriba abajo): solo los que existen y sin repetir. */
export function cleanStack(blocks: PageBlock[], ids: readonly string[]): string[] {
  const all = new Set<string>();
  walk(blocks, (f) => all.add(f.block.id));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) if (all.has(id) && !seen.has(id)) { seen.add(id); out.push(id); }
  return out;
}

/** Siguiente de la pila tras el actual (Alt+clic repetido recorre las capas superpuestas); si no está, el primero. */
export function nextInStack(stack: readonly string[], current: string | null): string | null {
  if (!stack.length) return null;
  const i = current ? stack.indexOf(current) : -1;
  return stack[(i + 1) % stack.length];
}
