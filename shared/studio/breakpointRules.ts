/**
 * Puntos de cambio personalizados (BE-13, compartido con BE-09): intervalos de anchura en píxeles EXACTOS. Funciones PURAS,
 * sin dependencias, que valen tanto para el ancho de la VENTANA (media queries: visibilidad por intervalos de BE-13) como para el
 * ancho de un CONTENEDOR medido (puntos de cambio del escalado de BE-09, `fit.ts`): quien llama decide contra qué ancho evalúa.
 *
 * Criterio de píxeles (documentado y probado):
 * - Un intervalo es `{ min, max }`, ambos incluidos, en px enteros. `min = 0` = «desde cero»; `max = Infinity` = «sin límite».
 * - «Hasta 560» es `[0, 560]` y su complemento es `[561, ∞)`: el CSS es `(max-width:560px)` y `(min-width:561px)`, los mismos
 *   límites que escribiría a mano quien mantiene el original. No hay solape en enteros (560 y 561 nunca caen en los dos).
 * - Un ancho fraccionario entre dos enteros (560,5 por zoom o escala) cae en el intervalo cuyo `min-width`/`max-width` lo
 *   admite, exactamente como lo resuelve el navegador; `rangeMatches` aplica la misma comparación inclusiva que la media query.
 */

/** Límites de una anchura introducida por la persona (px). Los mismos que los puntos de cambio de BE-09. */
export const WIDTH_BOUNDS = { min: 200, max: 4000 } as const;
/** Máximo de reglas por componente (igual que los puntos de cambio de BE-09). */
export const MAX_WIDTH_RULES = 6;

export interface WidthRange {
  /** Incluido. 0 = sin límite inferior. */
  min: number;
  /** Incluido. `Infinity` = sin límite superior. */
  max: number;
}

/**
 * Anchura en px válida: entero (acepta número o texto numérico) dentro de límites. Fuera de límites o con decimales → `undefined`
 * (no se corrige en silencio: quien llama decide si descarta la regla o avisa).
 */
export function widthPx(raw: unknown, bounds: { min: number; max: number } = WIDTH_BOUNDS): number | undefined {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < bounds.min || n > bounds.max) return undefined;
  return n;
}

/** Intervalo válido (min ≤ max) o `undefined`. */
export function makeRange(min: number, max: number): WidthRange | undefined {
  if (!(min >= 0) || !(max >= min) || Number.isNaN(min) || Number.isNaN(max)) return undefined;
  return { min, max };
}

/** ¿Cae esta anchura (px) en el intervalo? Comparación inclusiva, la misma que la media query. */
export const rangeMatches = (r: WidthRange, width: number): boolean => Number.isFinite(width) && width >= r.min && width <= r.max;

/** ¿Cae en alguno? */
export const anyRangeMatches = (list: readonly WidthRange[], width: number): boolean => list.some((r) => rangeMatches(r, width));

/** Ordena y une intervalos que se solapan o son contiguos en enteros ([0,560] y [561,∞) forman [0,∞)). */
export function mergeRanges(list: readonly WidthRange[]): WidthRange[] {
  const sorted = list.slice().sort((a, b) => a.min - b.min || a.max - b.max);
  const out: WidthRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.min <= last.max + 1) last.max = Math.max(last.max, r.max);
    else out.push({ min: r.min, max: r.max });
  }
  return out;
}

/** Complemento de la unión de intervalos dentro de [0, ∞). */
export function complementRanges(list: readonly WidthRange[]): WidthRange[] {
  const merged = mergeRanges(list);
  const out: WidthRange[] = [];
  let from = 0;
  for (const r of merged) {
    if (r.min > from) out.push({ min: from, max: r.min - 1 });
    from = r.max === Infinity ? Infinity : r.max + 1;
    if (from === Infinity) break;
  }
  if (from !== Infinity) out.push({ min: from, max: Infinity });
  return out;
}

/** Media query EXACTA de un intervalo, sin el `@media`: `(max-width:560px)`, `(min-width:561px) and (max-width:767px)`, … */
export function rangeQuery(r: WidthRange): string {
  const lo = r.min > 0 ? `(min-width:${r.min}px)` : "";
  const hi = r.max !== Infinity ? `(max-width:${r.max}px)` : "";
  return lo && hi ? `${lo} and ${hi}` : lo || hi || "all";
}

/** Media query de la unión de intervalos (separados por coma = «o»). Vacío = `""` (nunca coincide). */
export const rangesQuery = (list: readonly WidthRange[]): string => mergeRanges(list).map(rangeQuery).join(",");

/**
 * Punto de cambio «hasta X»: primer intervalo de una lista de límites superiores ordenados (`w` ascendente) cuyo límite alcanza
 * la anchura dada, o `undefined`. Es la regla que usa BE-09 con `pts` (`containerW <= p.w`).
 */
export function firstUpTo<T extends { w: number }>(points: readonly T[], width: number): T | undefined {
  return points.slice().sort((a, b) => a.w - b.w).find((p) => width <= p.w);
}

/**
 * Normaliza una lista de elementos con anchura(s): descarta lo que no sea objeto, limita a `max` elementos y elimina duplicados
 * exactos. `read` devuelve el elemento limpio o `undefined` si es inválido.
 */
export function normalizeList<T>(raw: unknown, read: (item: Record<string, unknown>) => T | undefined, max: number = MAX_WIDTH_RULES): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  const seen: string[] = [];
  for (const it of raw) {
    if (out.length >= max) break;
    if (typeof it !== "object" || it === null || Array.isArray(it)) continue;
    const v = read(it as Record<string, unknown>);
    if (v === undefined) continue;
    const key = JSON.stringify(v);
    if (seen.indexOf(key) >= 0) continue;
    seen.push(key);
    out.push(v);
  }
  return out;
}
