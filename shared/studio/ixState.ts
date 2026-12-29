/**
 * Claves del estado de la página compartidas por interacciones (ES-038), vectorial (ES-040) y animaciones (ES-042).
 * Además de las claves libres del diseñador, hay claves reservadas por componente:
 *  - `vis:<id>`   visibilidad (shown/hidden)          - `tab:<id>`   pestaña o diapositiva activa (índice)
 *  - `open:<id>`  apartados abiertos de un acordeón (índices separados por coma; vacío = todo cerrado)
 *  - `sel:<id>`   componente seleccionado ("1")       - `play:<id>`  contador de «ejecutar animación»
 *  - `pause:<id>` animación en pausa ("1")
 *  - `done:<id>`  la animación del componente ha terminado ("1"; anima en cadena)   - `seq:<grupo>`  secuencia coordinada ya iniciada ("1")
 * Puro (sin DOM).
 */
export const RESERVED_KEY_PREFIXES = ["vis", "tab", "open", "sel", "play", "pause", "done", "seq"] as const;
const RESERVED = RESERVED_KEY_PREFIXES.join("|");
/** Clave libre del diseñador o clave reservada de un componente. */
export const STATE_KEY_RE = new RegExp(`^(?:[a-z0-9][a-z0-9_-]{0,39}|(?:${RESERVED}):[a-z0-9_-]{1,64})$`, "i");
export const RESERVED_KEY_RE = new RegExp(`^(?:${RESERVED}):[a-z0-9_-]{1,64}$`, "i");

export const openKey = (id: string): string => `open:${id}`;
export const selKey = (id: string): string => `sel:${id}`;
export const playKey = (id: string): string => `play:${id}`;
export const pauseKey = (id: string): string => `pause:${id}`;
export const doneKey = (id: string): string => `done:${id}`;
export const seqKey = (group: string): string => `seq:${group}`;

/** Índices de un valor `open:` ("0,2"). */
export function parseOpen(v: string | undefined): number[] {
  if (!v) return [];
  return Array.from(new Set(v.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0))).sort((a, b) => a - b);
}
export const formatOpen = (list: number[]): string => Array.from(new Set(list)).sort((a, b) => a - b).join(",");

/**
 * ¿La clave vale `is`? Para `open:` el valor comparado es un conjunto: «2» significa «el apartado 3 está abierto» (basta con que esté
 * entre los abiertos), «0,2» que los dos lo están y «» que todos están cerrados. El resto de claves se comparan por igualdad.
 */
export function stateIs(state: Readonly<Record<string, string>>, key: string, is: string): boolean {
  const v = state[key] ?? "";
  if (key.startsWith("open:")) {
    if (is === "") return parseOpen(v).length === 0;
    const want = parseOpen(is);
    const have = parseOpen(v);
    return want.length > 0 && want.every((n) => have.includes(n));
  }
  return v === is;
}
