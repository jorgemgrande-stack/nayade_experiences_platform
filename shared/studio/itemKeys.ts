/**
 * Identidad estable de los elementos de una lista del documento (diapositivas, imágenes de una galería, tarjetas…).
 * El esquema no guarda identificadores, así que se asocian al objeto en memoria: al editar un elemento, la copia hereda
 * la clave; al reordenar o deshacer, los objetos son los mismos. Sirve para que una subida que termina tarde escriba en
 * el elemento donde empezó, y no en el que ahora ocupa su posición.
 */
const keys = new WeakMap<object, string>();
let next = 0;

export function itemKey(item: object): string {
  let k = keys.get(item);
  if (!k) keys.set(item, (k = `i${++next}`));
  return k;
}

/** La copia editada sigue siendo el mismo elemento. */
export function carryKey<T extends object>(from: object, to: T): T {
  keys.set(to, itemKey(from));
  return to;
}

const copies = new WeakMap<object, object>();

/** La copia nace de otro elemento: lo que éste tenga propio (estilos de sus partes) se copia con ella. */
export function markCopy<T extends object>(copy: T, source: object): T {
  copies.set(copy, source);
  return copy;
}
export const copySource = (item: object): object | undefined => copies.get(item);

/** Cambia el elemento con esa clave; si ya no está (se quitó), la lista queda como estaba. */
export function patchByKey<T extends object>(list: T[], key: string, patch: (item: T) => Partial<T>): T[] {
  const i = list.findIndex((it) => itemKey(it) === key);
  if (i < 0) return list;
  const copy = [...list];
  copy[i] = carryKey(list[i], { ...list[i], ...patch(list[i]) });
  return copy;
}
