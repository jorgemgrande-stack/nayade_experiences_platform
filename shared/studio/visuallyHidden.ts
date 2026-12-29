/**
 * BE-11: textos solo para lectores de pantalla (sr-only / visually-hidden). Parte pura: recibe un descriptor del elemento
 * (clases y estilo calculado ya leídos) y decide si está oculto SOLO visualmente. Esos elementos miden 1 px y su texto
 * "sobra" por diseño: no son contenido recortado y no deben entrar en el diagnóstico de desbordamiento.
 * Nunca se cambia el HTML: sigue en el DOM para la accesibilidad.
 */
export interface HiddenDescriptor {
  classes?: string[];
  position?: string;
  /** Caja visible (getBoundingClientRect) */
  width?: number;
  height?: number;
  overflow?: string;
  overflowX?: string;
  clip?: string;
  clipPath?: string;
  marginLeft?: string;
  marginTop?: string;
}

const HIDDEN_CLASSES = ["sr-only", "visually-hidden", "visuallyhidden", "screen-reader-text", "screen-reader-only", "sr-only-focusable-off"];

const px = (v: string | undefined): number | null => {
  if (v == null || v === "") return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/** ¿Este elemento (por sí mismo) es texto solo para lectores de pantalla? Los descendientes se resuelven con `inheritsHidden`. */
export function isVisuallyHidden(d: HiddenDescriptor): boolean {
  const cls = (d.classes ?? []).map((c) => c.toLowerCase());
  if (cls.some((c) => HIDDEN_CLASSES.indexOf(c) >= 0)) return true;
  const abs = d.position === "absolute" || d.position === "fixed";
  if (!abs) return false;
  const w = d.width ?? Infinity;
  const h = d.height ?? Infinity;
  const tiny = w <= 1.5 && h <= 1.5;
  const clipped = /rect\(\s*0(px)?[ ,]+0(px)?[ ,]+0(px)?[ ,]+0(px)?\s*\)/.test(d.clip ?? "")
    || /inset\(\s*(50%|100%)/.test(d.clipPath ?? "")
    || /rect\(\s*0(px)?[ ,]+0(px)?[ ,]+0(px)?[ ,]+0(px)?\s*\)/.test(d.clipPath ?? "");
  const hides = (d.overflow ?? d.overflowX) === "hidden" || (d.overflow ?? d.overflowX) === "clip";
  const negMargin = (px(d.marginLeft) ?? 0) <= -1 && (px(d.marginTop) ?? 0) <= -1;
  if (tiny && (hides || clipped || negMargin)) return true;
  if (tiny && clipped) return true;
  // Caja nula recortada por clip aunque el ancho/alto no sea 1 (width:0/height:0)
  return clipped && (w <= 1.5 || h <= 1.5);
}

/**
 * Recorrido de un elemento y sus ancestros (de más cercano a más lejano): si alguno está oculto solo visualmente,
 * el elemento y todo su contenido quedan excluidos (un elemento visible dentro de un contenedor sr-only tampoco se ve).
 */
export function inheritsHidden(chain: HiddenDescriptor[]): boolean {
  return chain.some(isVisuallyHidden);
}
