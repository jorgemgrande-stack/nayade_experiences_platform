/**
 * BE-12: resolución necesaria de una imagen a partir de su tamaño REAL en pantalla. Lógica pura (sin DOM), reutilizable por
 * cualquier componente de Studio con imágenes (carrusel, hero, tarjetas, galería...).
 *
 * Uso: el cliente mide el `<img>` renderizado (getBoundingClientRect del lienzo, ver client/src/lib/studioImageMeasure.ts) y
 * llama a `classifyImageIssue`. Solo si no hay medida se usa `estimateRenderedWidth` (columnas, anchura máxima, márgenes,
 * rellenos y separaciones conocidos del bloque).
 */

/** Anchura máxima que se pide jamás (la mayor variante que ofrece el servidor) */
export const MAX_REQUEST_WIDTH = 2400;
const DPR_DEFAULT = 2;
/** Recorte a partir del cual se avisa (fracción del marco o de la imagen que se pierde) */
export const CROP_WARN = 0.15;

export interface RequiredWidthInput {
  /** Ancho (px CSS) con que se pinta la imagen de verdad */
  renderedWidth: number;
  /** Densidad de pantalla objetivo (2 = alta densidad) */
  dpr?: number;
  /** Ancho del original, si se conoce: no se pide más de lo que aporta ganar sobre él (nunca se pide por encima del máximo) */
  originalWidth?: number;
  /** Tope de la petición */
  max?: number;
}
export interface RequiredWidth { need1x: number; needDpr: number; recommended: number }

const up10 = (n: number): number => Math.ceil(n / 10) * 10;

/** Píxeles que hacen falta: `need1x` (nítida a 1×), `needDpr` (a la densidad pedida) y `recommended` (acotada al máximo). */
export function requiredWidth(i: RequiredWidthInput): RequiredWidth {
  const w = Number.isFinite(i.renderedWidth) && i.renderedWidth > 0 ? i.renderedWidth : 0;
  const dpr = i.dpr && i.dpr >= 1 ? i.dpr : DPR_DEFAULT;
  const max = i.max && i.max > 0 ? i.max : MAX_REQUEST_WIDTH;
  const need1x = Math.ceil(w);
  const needDpr = up10(w * dpr);
  return { need1x, needDpr, recommended: Math.min(max, Math.max(need1x, needDpr)) };
}

export type ImageIssue =
  | { kind: "none" }
  /** Pocos píxeles para el ancho mostrado (borrosa incluso a 1×) */
  | { kind: "low-resolution"; original: number; shown: number; recommended: number }
  /** Nítida a 1×; a alta densidad quedaría justa (aviso suave, opcional) */
  | { kind: "hd-optional"; original: number; shown: number; recommended: number }
  /** Se recorta por object-fit/aspecto del marco */
  | { kind: "crop"; lostPct: number; boxW: number; boxH: number };

export interface ClassifyInput {
  originalWidth: number;
  originalHeight?: number;
  /** Medidas reales del marco de la imagen (px CSS) */
  renderedWidth: number;
  renderedHeight?: number;
  /** object-fit del `<img>`; «cover» recorta, «contain» no */
  fit?: string;
  dpr?: number;
}

/** Ancho de la imagen ya escalada para cubrir su marco (con `cover` puede pasar del ancho del marco). */
export function effectiveShownWidth(i: ClassifyInput): number {
  const { originalWidth: ow, originalHeight: oh, renderedWidth: rw, renderedHeight: rh } = i;
  if ((i.fit ?? "cover") === "cover" && oh && rh && ow > 0 && oh > 0) return Math.max(rw, rh * (ow / oh));
  return rw;
}

/** Fracción de la imagen que se pierde por recorte (0 si no hay medidas o no recorta). */
export function cropFraction(i: ClassifyInput): number {
  const { originalWidth: ow, originalHeight: oh, renderedWidth: rw, renderedHeight: rh } = i;
  if ((i.fit ?? "cover") !== "cover" || !oh || !rh || ow <= 0 || oh <= 0 || rw <= 0 || rh <= 0) return 0;
  const a = ow / oh, b = rw / rh;
  return 1 - Math.min(a, b) / Math.max(a, b);
}

/**
 * Diagnóstico único por imagen: la resolución manda sobre el recorte (son problemas distintos con arreglos distintos:
 * subir una foto mayor frente a cambiar el encuadre). Sin aviso si el original cubre el ancho real; el 2× es solo opcional.
 */
export function classifyImageIssue(i: ClassifyInput): ImageIssue {
  if (!(i.originalWidth > 0) || !(i.renderedWidth > 0)) return { kind: "none" };
  const shown = effectiveShownWidth(i);
  const req = requiredWidth({ renderedWidth: shown, dpr: i.dpr });
  if (i.originalWidth < req.need1x) return { kind: "low-resolution", original: i.originalWidth, shown: Math.round(shown), recommended: req.recommended };
  const lost = cropFraction(i);
  if (lost >= CROP_WARN) return { kind: "crop", lostPct: Math.round(lost * 100), boxW: Math.round(i.renderedWidth), boxH: Math.round(i.renderedHeight ?? 0) };
  if (i.originalWidth < req.needDpr && req.recommended > i.originalWidth) return { kind: "hd-optional", original: i.originalWidth, shown: Math.round(shown), recommended: req.recommended };
  return { kind: "none" };
}

export interface EstimateInput {
  /** Ancho de pantalla/lienzo */
  viewport: number;
  /** Ancho máximo del contenedor de página (0/ausente = sin tope) */
  maxWidth?: number;
  /** Margen lateral del contenedor (cada lado) */
  containerPad?: number;
  /** Anclaje en columnas: «span» de «cols» columnas con separación `colGap` */
  cols?: number;
  span?: number;
  colGap?: number;
  /** Relleno lateral de cada nivel anidado (suma de izquierda+derecha por nivel) */
  nestedPadX?: number[];
  /** Diapositivas/tarjetas a la vista con separación entre ellas */
  perRow?: number;
  gap?: number;
}

/** Estimación del ancho real cuando no hay medida: contenedor → columnas → rellenos anidados → reparto con separaciones. */
export function estimateRenderedWidth(e: EstimateInput): number {
  let w = e.maxWidth && e.maxWidth > 0 ? Math.min(e.viewport, e.maxWidth) : e.viewport;
  w -= 2 * (e.containerPad ?? 0);
  const cols = e.cols && e.cols > 1 ? e.cols : 1;
  const span = Math.min(cols, Math.max(1, e.span ?? 1));
  if (cols > 1) {
    const g = e.colGap ?? 0;
    w = ((w - g * (cols - 1)) / cols) * span + g * (span - 1);
  }
  for (const p of e.nestedPadX ?? []) w -= p;
  const n = e.perRow && e.perRow > 1 ? e.perRow : 1;
  if (n > 1) w = (w - (e.gap ?? 0) * (n - 1)) / n;
  return Math.max(0, Math.round(w * 100) / 100);
}

/** Una imagen medida en el lienzo */
export interface MeasuredImage {
  /** Identidad estable (url sin variante) */
  key: string;
  width: number;
  height: number;
  fit: string;
  /** El elemento está oculto de verdad (display/visibility/opacidad, sr-only o sin caja) */
  hidden: boolean;
  /** Copia interna del carrusel (clon de bucle, `aria-hidden` duplicado) */
  clone: boolean;
  /** `aria-hidden`: una diapositiva fuera de vista también lo lleva y sigue siendo un hueco real */
  ariaHidden: boolean;
}

/**
 * Una medida por imagen real: se descartan ocultas y se colapsan duplicados por clave; entre copias gana la visible,
 * no clon y sin `aria-hidden`, y a igualdad la primera en el documento.
 */
export function pickRealImages(list: readonly MeasuredImage[]): Map<string, MeasuredImage> {
  const out = new Map<string, MeasuredImage>();
  const rank = (m: MeasuredImage): number => (m.clone ? 2 : 0) + (m.ariaHidden ? 1 : 0);
  for (const m of list) {
    if (m.hidden || !(m.width > 0)) continue;
    const cur = out.get(m.key);
    if (!cur || rank(m) < rank(cur)) out.set(m.key, m);
  }
  return out;
}

/** Clave estable de una URL de imagen: sin parámetros de variante (`?w=…&f=…`) ni almohadilla. */
export const imageKey = (url: string): string => {
  try { return decodeURIComponent(url.replace(/[?#].*$/, "")).replace(/^https?:\/\/[^/]+/i, ""); } catch { return url.replace(/[?#].*$/, ""); }
};
