/**
 * Ancho de previsualización del lienzo (ES-020). El lienzo es un iframe cuyo ancho real activa las media queries de la web:
 * un ancho libre permite comprobar cualquier tamaño, y el dispositivo cuya configuración se edita se deduce de ese ancho
 * con los mismos cortes que usa la web (767 / 1023).
 */
import type { Device } from "../pageBlocks";

export const PREVIEW_WIDTH_MIN = 280;
export const PREVIEW_WIDTH_MAX = 2560;

/** Referencias habituales (móvil, tableta, portátil, escritorio). */
export const PREVIEW_WIDTH_PRESETS = [320, 360, 375, 390, 414, 430, 768, 820, 1024, 1280, 1366, 1440, 1536, 1920] as const;

/** Entero dentro de los límites, o null si no es un ancho válido. */
export function clampPreviewWidth(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(PREVIEW_WIDTH_MAX, Math.max(PREVIEW_WIDTH_MIN, Math.round(n)));
}

/** Dispositivo que corresponde a un ancho: los mismos cortes que `useDeviceKind` (≤767 móvil, ≤1023 tableta). */
export function deviceForWidth(width: number): Device {
  return width <= 767 ? "mobile" : width <= 1023 ? "tablet" : "desktop";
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
