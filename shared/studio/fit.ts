/**
 * Escalado proporcional de composiciones gráficas responsive (BE-09). Propiedad OPCIONAL de bloque contenedor (`block.fit`, registro
 * `blockExt`): la composición se maqueta a un ancho de diseño y se escala por un factor único s = clamp(ancho real del contenedor
 * / ancho de diseño, mín, máx). Posiciones, imágenes, iconos, textos y conectores comparten el mismo sistema de coordenadas, así
 * que no se separan. Funciones PURAS: el editor, la vista previa y la web publicada usan este mismo cálculo.
 *
 * - Límites de escala (mín/máx, en %) y suelo de legibilidad: tamaño de texto de diseño y mínimo efectivo (px).
 * - `alt: "natural"`: si la escala proporcional baja del suelo, se abandona el escalado y el contenido se maqueta como siempre
 *   (disposición apilada de tableta/móvil de las capacidades responsive existentes).
 * - `stack`: ancho del contenedor por debajo del cual se usa la disposición natural.
 * - `pts`: puntos de cambio propios del componente (ancho del contenedor, no de la ventana): «hasta este ancho» → ajustar,
 *   escala fija o disposición natural.
 * Sin `fit` el bloque se pinta exactamente igual que antes.
 */
import { isObj, num, oneOf } from "./lengths";
import { MAX_WIDTH_RULES, firstUpTo } from "./breakpointRules";

export const FIT_MODES = ["fit", "fixed", "off"] as const;
export type FitMode = (typeof FIT_MODES)[number];
export const FIT_LIMITS = { w: [200, 4000], min: [10, 100], max: [100, 400], fixed: [10, 400], txt: [6, 96], minTxt: [0, 32], stack: [200, 4000] } as const;
export const FIT_DEFAULTS = { w: 1200, min: 30, max: 100, txt: 16 } as const;
export const FIT_MAX_POINTS = MAX_WIDTH_RULES;

export interface FitPoint { w: number; mode: FitMode; /** % (modo fijo) */ scale?: number }
export interface BlockFit {
  on: true;
  /** Ancho de diseño (px) */
  w: number;
  /** Límites de escala (%) */
  min?: number;
  max?: number;
  /** Mantener la relación de aspecto (por defecto sí); `false` = solo se escala el ancho */
  keep?: false;
  /** Con escala por debajo del suelo: conservar el suelo (por defecto) o pasar a la disposición natural */
  alt?: "natural";
  /** Ancho del contenedor (px) por debajo del cual se usa la disposición natural */
  stack?: number;
  /** Tamaño de texto de diseño (px) y mínimo efectivo (px): fijan un suelo de escala = minTxt / txt */
  txt?: number;
  /** Texto mínimo efectivo (px); ausente = sin suelo de legibilidad */
  minTxt?: number;
  pts?: FitPoint[];
}

const int = (raw: unknown, [lo, hi]: readonly [number, number]): number | undefined => {
  const n = num(raw, lo, hi, 0);
  return n === undefined ? undefined : Math.round(n);
};

export function normalizeFit(raw: unknown): BlockFit | undefined {
  if (!isObj(raw) || raw.on !== true) return undefined;
  const out: BlockFit = { on: true, w: int(raw.w, FIT_LIMITS.w) ?? FIT_DEFAULTS.w };
  const min = int(raw.min, FIT_LIMITS.min);
  const max = int(raw.max, FIT_LIMITS.max);
  if (min !== undefined && min !== FIT_DEFAULTS.min) out.min = min;
  if (max !== undefined && max !== FIT_DEFAULTS.max) out.max = max;
  if (raw.keep === false) out.keep = false;
  if (raw.alt === "natural") out.alt = "natural";
  const stack = int(raw.stack, FIT_LIMITS.stack);
  if (stack !== undefined) out.stack = stack;
  const txt = int(raw.txt, FIT_LIMITS.txt);
  const minTxt = int(raw.minTxt, FIT_LIMITS.minTxt);
  if (txt !== undefined && txt !== FIT_DEFAULTS.txt) out.txt = txt;
  if (minTxt) out.minTxt = minTxt;
  if (Array.isArray(raw.pts)) {
    const seen: number[] = [];
    const pts: FitPoint[] = [];
    for (const p of raw.pts.slice(0, FIT_MAX_POINTS)) {
      if (!isObj(p)) continue;
      const w = int(p.w, FIT_LIMITS.w);
      const mode = oneOf(FIT_MODES, p.mode);
      if (w === undefined || !mode || seen.indexOf(w) >= 0) continue;
      seen.push(w);
      const pt: FitPoint = { w, mode };
      if (mode === "fixed") pt.scale = int(p.scale, FIT_LIMITS.fixed) ?? 100;
      pts.push(pt);
    }
    pts.sort((a, b) => a.w - b.w);
    if (pts.length) out.pts = pts;
  }
  return out;
}

export interface FitResult {
  /** Factor de escala (1 = tamaño de diseño) */
  scale: number;
  /** Disposición natural (sin escalado): el contenido se maqueta al ancho del contenedor */
  natural: boolean;
  /** Motivo, para pruebas y diagnóstico */
  why: "fit" | "min" | "max" | "fixed" | "point-off" | "stack" | "alt" | "unmeasured";
}

/** Suelo de escala (fracción): el mayor entre el mínimo configurado y la legibilidad del texto. */
export function fitFloor(fit: BlockFit): number {
  const byText = fit.minTxt ? fit.minTxt / (fit.txt ?? FIT_DEFAULTS.txt) : 0;
  return Math.min(1, Math.max((fit.min ?? FIT_DEFAULTS.min) / 100, byText));
}

/** Factor para un ancho REAL de contenedor (px). */
export function fitScale(fit: BlockFit, containerW: number): FitResult {
  if (!Number.isFinite(containerW) || containerW <= 0) return { scale: 1, natural: false, why: "unmeasured" };
  const pt = firstUpTo(fit.pts ?? [], containerW);
  if (pt?.mode === "off") return { scale: 1, natural: true, why: "point-off" };
  if (pt?.mode === "fixed") return { scale: Math.round(((pt.scale ?? 100) / 100) * 10000) / 10000, natural: false, why: "fixed" };
  if (fit.stack !== undefined && containerW < fit.stack) return { scale: 1, natural: true, why: "stack" };
  const raw = containerW / fit.w;
  const floor = fitFloor(fit);
  const ceil = Math.max(floor, (fit.max ?? FIT_DEFAULTS.max) / 100);
  if (raw < floor) return fit.alt === "natural" ? { scale: 1, natural: true, why: "alt" } : { scale: round(floor), natural: false, why: "min" };
  if (raw > ceil) return { scale: round(ceil), natural: false, why: "max" };
  return { scale: round(raw), natural: false, why: "fit" };
}

const round = (n: number) => Math.round(n * 10000) / 10000;

/** Medidas de la caja escalada: ancho/alto visibles a partir del alto natural del contenido maquetado al ancho de diseño. */
export function fitBox(fit: BlockFit, r: FitResult, naturalH: number): { width: number | null; height: number | null } {
  if (r.natural) return { width: null, height: null };
  return { width: Math.round(fit.w * r.scale * 100) / 100, height: Math.round(naturalH * (fit.keep === false ? 1 : r.scale) * 100) / 100 };
}

/** Posición visual de un punto del diseño (px de diseño) tras escalar: la que ve la persona y la que usa la zona interactiva. */
export function fitPoint(fit: BlockFit, r: FitResult, x: number, y: number): { x: number; y: number } {
  return { x: x * r.scale, y: y * (fit.keep === false ? 1 : r.scale) };
}

/** Escala efectiva del texto (px) con un tamaño de diseño. */
export const fitTextPx = (designPx: number, r: FitResult): number => designPx * r.scale;
