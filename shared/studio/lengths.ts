/**
 * Medidas con unidad para el constructor (ES-035/036): números acotados con una unidad de lista cerrada. El CSS se construye siempre a
 * partir de estos números (nunca texto libre del usuario).
 */
export const LEN_UNITS = ["px", "%", "rem", "em", "vw", "vh", "dvh"] as const;
export type LenUnit = (typeof LEN_UNITS)[number];
export interface Len { v: number; u: LenUnit }

/** Rangos por unidad: desplazamientos (admiten negativos) y dimensiones (solo positivas). */
const OFFSET: Record<LenUnit, readonly [number, number]> = { px: [-5000, 5000], "%": [-400, 400], rem: [-300, 300], em: [-300, 300], vw: [-400, 400], vh: [-400, 400], dvh: [-400, 400] };
const SIZE: Record<LenUnit, readonly [number, number]> = { px: [0, 10000], "%": [0, 1000], rem: [0, 600], em: [0, 600], vw: [0, 1000], vh: [0, 1000], dvh: [0, 1000] };

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Medida válida (unidad conocida, número finito, dentro del rango) o `undefined`. Se redondea a 2 decimales. */
export function normalizeLen(raw: unknown, kind: "offset" | "size" = "offset"): Len | undefined {
  if (!isObj(raw)) return undefined;
  const u = (LEN_UNITS as readonly unknown[]).includes(raw.u) ? (raw.u as LenUnit) : undefined;
  const n = typeof raw.v === "number" ? raw.v : NaN;
  if (!u || !Number.isFinite(n)) return undefined;
  const [lo, hi] = (kind === "offset" ? OFFSET : SIZE)[u];
  return { v: Math.round(Math.min(hi, Math.max(lo, n)) * 100) / 100, u };
}

export const lenCss = (l: Len): string => `${l.v}${l.u}`;
export const len = (v: number, u: LenUnit = "px"): Len => ({ v, u });

/** Número acotado y redondeado, o `undefined`. */
export function num(raw: unknown, min: number, max: number, decimals = 2): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  const f = 10 ** decimals;
  return Math.round(Math.min(max, Math.max(min, raw)) * f) / f;
}

export function oneOf<T extends string>(list: readonly T[], v: unknown): T | undefined {
  return typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;
}
