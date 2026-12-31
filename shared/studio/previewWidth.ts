/**
 * Ancho de previsualización del lienzo (ES-020). El lienzo es un iframe cuyo ancho real activa las media queries de la web:
 * un ancho libre permite comprobar cualquier tamaño, y el dispositivo cuya configuración se edita se deduce de ese ancho
 * con los cortes del sitio (por defecto 768 / 1024; ES-047 permite definir otros).
 */
import type { Device } from "../pageBlocks";
import { deviceAtWidth, getActiveBreakpoints, type SiteBreakpoints } from "./siteBreakpoints";

export const PREVIEW_WIDTH_MIN = 280;
export const PREVIEW_WIDTH_MAX = 2560;

/** Referencias habituales (móvil, tableta, portátil, escritorio). */
export const PREVIEW_WIDTH_PRESETS = [320, 360, 375, 390, 414, 430, 768, 820, 1024, 1280, 1366, 1440, 1536, 1920, 2560] as const;

/** Anchos que recorre el informe de desbordes (ES-047): móvil pequeño a pantalla ancha. */
export const REPORT_WIDTHS = [320, 375, 390, 430, 768, 1024, 1280, 1366, 1440, 1920, 2560] as const;

/** Máximo de anchos de referencia propios que se guardan. */
export const CUSTOM_WIDTHS_MAX = 12;

/**
 * Anchos de referencia propios (ES-047): lista saneada, sin repetidos ni los que ya son de serie, ordenada.
 * Solo añaden referencias al lienzo y al informe: los cortes de la web son los del ajuste «Puntos de ruptura del sitio».
 */
export function normalizeCustomWidths(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const w = clampPreviewWidth(raw[i]);
    if (w == null || seen.indexOf(w) >= 0 || (PREVIEW_WIDTH_PRESETS as readonly number[]).indexOf(w) >= 0) continue;
    seen.push(w);
  }
  return seen.sort((a, b) => a - b).slice(0, CUSTOM_WIDTHS_MAX);
}

/** Anchos del informe: los de serie más los propios, sin repetir. */
export function reportWidths(custom: number[]): number[] {
  const all = (REPORT_WIDTHS as readonly number[]).slice();
  normalizeCustomWidths(custom).forEach((w) => { if (all.indexOf(w) < 0) all.push(w); });
  return all.sort((a, b) => a - b);
}

/** Entero dentro de los límites, o null si no es un ancho válido. */
export function clampPreviewWidth(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(PREVIEW_WIDTH_MAX, Math.max(PREVIEW_WIDTH_MIN, Math.round(n)));
}

/** Dispositivo que corresponde a un ancho: los cortes activos del sitio (por defecto <768 móvil, <1024 tableta). */
export function deviceForWidth(width: number): Device {
  return deviceAtWidth(width, getActiveBreakpoints());
}

/**
 * Ancho del lienzo para el botón de un dispositivo (BE-19): el habitual, o el más cercano que caiga DENTRO de su tramo con los cortes del
 * sitio. Con el escritorio desde 1366 px, un lienzo «Ordenador» de 1280 px pintaba los valores de tableta.
 */
export function canvasWidthFor(device: Device, usual: number, bp: SiteBreakpoints = getActiveBreakpoints()): number {
  if (device === "mobile") return Math.min(usual, bp.tablet - 1);
  if (device === "tablet") return Math.min(bp.desktop - 1, Math.max(usual, bp.tablet));
  return Math.max(usual, bp.desktop);
}

/**
 * Ancho del lienzo al arrastrar su borde lateral (ES-020). `dx` = píxeles que se ha movido el puntero; `scale` = zoom;
 * `centered` = el lienzo está centrado (el borde se mueve la mitad de lo que crece), si no, crece pegado a la izquierda.
 */
export function widthFromDrag(startWidth: number, dx: number, scale: number, centered: boolean): number {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const grow = (centered ? 2 : 1) * (Number.isFinite(dx) ? dx : 0) / s;
  return clampPreviewWidth(Math.round(startWidth + grow)) ?? startWidth;
}
