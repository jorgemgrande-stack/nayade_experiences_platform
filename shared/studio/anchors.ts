/**
 * Anclas de pestañas, apartados de acordeón y filas del comparador (CAP-11, CAP-21, CAP-05).
 *
 * Cada elemento puede llevar un ancla propia y legible (`#como-funciona`, `#hotel-net-pms`). Sin ancla propia se deriva del nombre
 * del elemento (no de su posición), así reordenarlo no rompe el enlace; si dos elementos darían la misma, el segundo lleva «-2».
 * Todo es puro: el mismo cálculo en el editor (para enseñarlo), la web (para leer `#hash`) y las pruebas.
 */
const fold = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Ancla válida: minúsculas, números y guiones, de 1 a 40 caracteres, sin guion al principio ni al final. */
export function cleanAnchor(v: unknown): string {
  if (typeof v !== "string") return "";
  return fold(v).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
}

export interface AnchorItem { anchor?: unknown; name?: unknown }

/** Anclas efectivas de una lista de elementos (en el mismo orden), únicas dentro de la lista. */
export function itemAnchors(items: AnchorItem[], prefix = ""): string[] {
  const used = new Set<string>();
  // Primero se reservan las escritas a mano para que una derivada nunca les quite el sitio
  items.forEach((it) => { const own = cleanAnchor(it.anchor); if (own) used.add(own); });
  const taken = new Set<string>();
  return items.map((it, i) => {
    const own = cleanAnchor(it.anchor);
    let base = own || cleanAnchor(`${prefix}${typeof it.name === "string" ? it.name : ""}`) || `${cleanAnchor(prefix) || "elemento"}-${i + 1}`;
    if (!own) {
      let n = 2;
      const root = base;
      while (used.has(base) || taken.has(base)) base = `${root.slice(0, 36)}-${n++}`;
    }
    taken.add(base);
    return base;
  });
}

/** Índice del elemento al que apunta un `#hash` (con o sin «#», con o sin «?…»), o -1. */
export function indexForHash(anchors: string[], hash: string): number {
  let raw = hash.replace(/^#/, "").split("?")[0];
  try { raw = decodeURIComponent(raw); } catch { /* se usa tal cual */ }
  const want = raw.trim().toLowerCase();
  return want ? anchors.indexOf(want) : -1;
}

/** Hash que se escribe en la dirección al elegir un elemento (conserva lo que no es ancla del propio bloque: nada). */
export const hashFor = (anchor: string): string => `#${anchor}`;

/** Elementos abiertos de un acordeón tras «abrir todo» / «cerrar todo». */
export function setAll(count: number, open: boolean): number[] { return open ? Array.from({ length: count }, (_, i) => i) : []; }

/** Texto del contador de un grupo («3 de 12 abiertos»); vacío si no hay elementos. */
export function openCounter(open: number, total: number, words: { of: string; open: string }): string {
  return total > 0 ? `${open} ${words.of} ${total} ${words.open}` : "";
}

/**
 * Anclas efectivas de un bloque: las escritas a mano siempre; las derivadas del nombre solo si el bloque lo pide (`auto`), para que un
 * enlace `#planes` hacia otra sección de la página no abra por error una pestaña que se llame «Planes». Vacío = sin ancla.
 */
export function effectiveAnchors(items: AnchorItem[], auto: boolean, prefix = ""): string[] {
  if (auto) return itemAnchors(items, prefix);
  const all = itemAnchors(items, prefix);
  return items.map((it, i) => (cleanAnchor(it.anchor) ? all[i] : ""));
}
