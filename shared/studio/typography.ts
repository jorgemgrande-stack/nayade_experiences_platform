/**
 * Elephant Studio: tipografía exacta de una parte (tamaño, interlineado, espaciado de letras, grosor).
 * Complementa los ajustes predefinidos de `parts.ts`: si no se configura nada, nada cambia.
 * Solo se guardan números dentro de límites y unidades de una lista cerrada; el CSS lo genera el servidor/cliente
 * a partir de ellos, nunca se acepta texto libre.
 */
export const TYPE_UNITS = ["px", "rem", "em", "%", "vw"] as const;
export type TypeUnit = (typeof TYPE_UNITS)[number];
export interface TypeValue { v: number; u: TypeUnit }
/** Tamaño fluido: crece con el ancho de pantalla entre un mínimo y un máximo (en rem) */
export interface FluidSize { min: number; max: number }
export const TYPE_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;

export interface PartType {
  fontSize?: TypeValue | FluidSize;
  /** Interlineado: número sin unidad (0.8–3) */
  lineHeight?: number;
  /** Espaciado entre letras en em (-0.1 a 1) */
  letterSpacing?: number;
  /** 100-900, también intermedios (650…) si la tipografía es variable */
  fontWeight?: number;
}

const LIMITS: Record<TypeUnit, [number, number]> = { px: [8, 400], rem: [0.5, 25], em: [0.5, 25], "%": [50, 1000], vw: [0.5, 30] };
const round = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const clampTo = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export const isFluid = (s: TypeValue | FluidSize): s is FluidSize => "min" in s;

export function normalizeTypeValue(raw: unknown): TypeValue | FluidSize | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const min = num(r.min), max = num(r.max);
  if (min !== undefined && max !== undefined) {
    const lo = clampTo(min, 0.5, 25), hi = clampTo(max, 0.5, 25);
    return { min: round(Math.min(lo, hi)), max: round(Math.max(lo, hi)) };
  }
  const v = num(r.v);
  const u = (TYPE_UNITS as readonly string[]).includes(r.u as string) ? (r.u as TypeUnit) : undefined;
  if (v === undefined || !u) return undefined;
  return { v: round(clampTo(v, ...LIMITS[u])), u };
}

export function normalizeType(raw: unknown): PartType | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: PartType = {};
  const fs = normalizeTypeValue(r.fontSize);
  if (fs) out.fontSize = fs;
  const lh = num(r.lineHeight);
  if (lh !== undefined) out.lineHeight = round(clampTo(lh, 0.8, 3));
  const ls = num(r.letterSpacing);
  if (ls !== undefined) out.letterSpacing = round(clampTo(ls, -0.1, 1));
  const fw = num(r.fontWeight);
  if (fw !== undefined && fw >= 100 && fw <= 900) out.fontWeight = Math.round(fw);
  return Object.keys(out).length ? out : undefined;
}

/** Declaraciones CSS (con !important) de una tipografía exacta; vacío si no hay nada. */
export function typeCss(t: PartType | undefined): string {
  if (!t) return "";
  let css = "";
  if (t.fontSize) {
    const s = t.fontSize;
    css += isFluid(s)
      ? `font-size:clamp(${s.min}rem,${round(((s.min + s.max) / 2) * 0.4)}vw + ${round((s.min + s.max) / 4)}rem,${s.max}rem)!important;`
      : `font-size:${s.v}${s.u}!important;`;
  }
  if (t.lineHeight !== undefined) css += `line-height:${t.lineHeight}!important;`;
  if (t.letterSpacing !== undefined) css += `letter-spacing:${t.letterSpacing}em!important;`;
  if (t.fontWeight !== undefined) css += `font-weight:${t.fontWeight}!important;`;
  return css;
}

/** Cambia una propiedad; `undefined` la quita y, si no queda nada, devuelve undefined. */
export function setTypeProp<K extends keyof PartType>(t: PartType | undefined, key: K, value: PartType[K] | undefined): PartType | undefined {
  const next: PartType = { ...(t ?? {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return normalizeType(next);
}

/** Medidas exactas del logotipo (ES-001): alto y ancho máximo, por dispositivo. Opcionales: sin ellas rige el tamaño predefinido. */
export interface LogoBox { height?: TypeValue; maxWidth?: TypeValue }
const LOGO_LIMITS = {
  height: { px: [16, 320], rem: [1, 20] } as Partial<Record<TypeUnit, [number, number]>>,
  maxWidth: { px: [32, 1200], rem: [2, 75], "%": [10, 100], vw: [5, 100] } as Partial<Record<TypeUnit, [number, number]>>,
};
function logoValue(raw: unknown, prop: keyof typeof LOGO_LIMITS): TypeValue | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const v = num(r.v);
  const lim = typeof r.u === "string" ? LOGO_LIMITS[prop][r.u as TypeUnit] : undefined;
  if (v === undefined || !lim) return undefined;
  return { v: round(clampTo(v, lim[0], lim[1])), u: r.u as TypeUnit };
}
export function normalizeLogoBox(raw: unknown): LogoBox | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: LogoBox = {};
  const h = logoValue(r.height, "height");
  const w = logoValue(r.maxWidth, "maxWidth");
  if (h) out.height = h;
  if (w) out.maxWidth = w;
  return Object.keys(out).length ? out : undefined;
}
export function logoBoxCss(b: LogoBox | undefined): string {
  if (!b) return "";
  let css = "";
  if (b.height) css += `height:${b.height.v}${b.height.u}!important;width:auto!important;max-height:none!important;`;
  if (b.maxWidth) css += `max-width:${b.maxWidth.v}${b.maxWidth.u}!important;object-fit:contain!important;`;
  return css;
}
export function setLogoProp(b: LogoBox | undefined, key: keyof LogoBox, value: TypeValue | undefined): LogoBox | undefined {
  const next: LogoBox = { ...(b ?? {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return normalizeLogoBox(next);
}
