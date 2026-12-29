/**
 * Elephant Studio ES-046: carruseles profesionales. Lógica pura (sin DOM) compartida por el editor, el servidor y la web.
 * Los ajustes viven en los datos del propio bloque `carousel` (campos opcionales; ausentes = el carrusel de siempre).
 */

export const CAROUSEL_VIEWS = ["auto", "1", "1.25", "1.5", "2", "2.5", "3", "3.5", "4", "5", "6"] as const;
export const CAROUSEL_GAPS = ["auto", "0", "4", "8", "12", "24", "32", "48"] as const;
export const CAROUSEL_SPEEDS = ["500", "200", "300", "800", "1200"] as const;
/** Curvas de lista cerrada → valor CSS */
export const CAROUSEL_EASINGS: Record<string, string> = {
  "ease-out": "cubic-bezier(0.22, 1, 0.36, 1)",
  ease: "ease",
  "ease-in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
  linear: "linear",
  spring: "cubic-bezier(0.34, 1.56, 0.64, 1)",
};

export interface CarouselPro {
  on: boolean;
  view: { mobile: number; tablet: number; desktop: number };
  gap: number;
  center: boolean;
  loop: boolean;
  fade: boolean;
  speedMs: number;
  easing: string;
  pauseHover: boolean;
  pauseFocus: boolean;
  arrows: boolean;
  arrowPos: "inside" | "outside" | "below";
  arrowSize: "s" | "m" | "l";
  arrowStyle: "round" | "square" | "plain";
  dots: boolean;
  dotsPos: "below" | "inside";
  dotsStyle: "dots" | "bars" | "numbers";
  dotsSize: "s" | "m" | "l";
  progress: boolean;
  thumbs: boolean;
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);

/** Elementos a la vista: «auto» (o dato ilegible) usa el valor de serie; siempre entre 1 y 6. */
export function viewCount(raw: unknown, fallback: number): number {
  const n = typeof raw === "string" && raw !== "auto" && (CAROUSEL_VIEWS as readonly string[]).includes(raw) ? Number(raw) : fallback;
  return Math.min(6, Math.max(1, Number.isFinite(n) ? n : fallback));
}

/** Ajustes profesionales efectivos de los datos del bloque (con los de serie donde no hay dato). */
export function carouselPro(d: Record<string, unknown>): CarouselPro {
  const per = Number(d.perView) || 3;
  const gap = typeof d.gap === "string" && d.gap !== "auto" && (CAROUSEL_GAPS as readonly string[]).includes(d.gap) ? Number(d.gap) : 16;
  const speed = Number(pick(d.speed, CAROUSEL_SPEEDS, "500"));
  return {
    on: d.pro === "on",
    view: { mobile: viewCount(d.viewMobile, 1), tablet: viewCount(d.viewTablet, Math.min(2, per)), desktop: viewCount(d.viewDesktop, per) },
    gap,
    center: d.align === "center",
    loop: d.loop === "on",
    fade: d.transition === "fade",
    speedMs: speed,
    easing: CAROUSEL_EASINGS[pick(d.easing, Object.keys(CAROUSEL_EASINGS) as Array<keyof typeof CAROUSEL_EASINGS & string>, "ease-out")],
    pauseHover: d.pauseHover !== "off",
    pauseFocus: d.pauseFocus !== "off",
    arrows: d.arrows !== "off",
    arrowPos: pick(d.arrowPos, ["inside", "outside", "below"] as const, "inside"),
    arrowSize: pick(d.arrowSize, ["s", "m", "l"] as const, "m"),
    arrowStyle: pick(d.arrowStyle, ["round", "square", "plain"] as const, "round"),
    dots: d.dots !== "off",
    dotsPos: pick(d.dotsPos, ["below", "inside"] as const, "below"),
    dotsStyle: pick(d.dotsStyle, ["dots", "bars", "numbers"] as const, "dots"),
    dotsSize: pick(d.dotsSize, ["s", "m", "l"] as const, "m"),
    progress: d.progress === "on",
    thumbs: d.thumbs === "on",
  };
}

/** Posiciones a las que se puede ir: con bucle o centrado, una por diapositiva; si no, hasta que la última queda a la vista. */
export function slideStops(n: number, view: number, loop: boolean, center: boolean): number {
  if (n <= 0) return 0;
  if (loop || center) return n;
  return Math.max(1, Math.ceil(n - view) + 1);
}

/** El bucle solo tiene sentido si sobran diapositivas respecto a las que se ven a la vez. */
export const canLoop = (n: number, view: number): boolean => n > Math.ceil(view);

/** Índice destino al avanzar `dir` posiciones desde `i` (con bucle da la vuelta; sin él se queda en los extremos). */
export function stepIndex(i: number, dir: number, stops: number, loop: boolean): number {
  if (stops <= 0) return 0;
  const t = i + dir;
  return loop ? ((t % stops) + stops) % stops : Math.min(stops - 1, Math.max(0, t));
}

/** Posición (en diapositivas) a la que desplaza la pista para mostrar el índice `i`; sin bucle ni centrado nunca se pasa del final. */
export function trackPosition(i: number, n: number, view: number, center: boolean): number {
  if (center) return i - (view - 1) / 2;
  return Math.min(i, Math.max(0, n - view));
}

/** Diapositivas que se ven (aunque sea en parte) con el índice activo: para ocultar el resto a los lectores de pantalla. */
export function visibleRange(i: number, n: number, view: number, center: boolean, loop: boolean): number[] {
  const out: number[] = [];
  const count = Math.ceil(view);
  const start = center ? i - Math.floor((count - 1) / 2) : loop ? i : Math.min(i, Math.max(0, n - count));
  for (let k = 0; k < count; k++) {
    const j = start + k;
    if (loop) out.push(((j % n) + n) % n);
    else if (j >= 0 && j < n) out.push(j);
  }
  return out;
}

/** Valor pedido desde fuera (estado de la página) → índice válido. «n» ≥ cuantas hay envuelve con bucle y se detiene sin él. */
export function externalIndex(raw: string | undefined, stops: number, loop: boolean): number | null {
  if (raw === undefined || stops <= 0) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return stepIndex(Math.trunc(n), 0, stops, loop);
}

/** Etiqueta accesible «Diapositiva n de N». */
export const slideLabel = (i: number, n: number, word: string, of: string): string => `${word} ${i + 1} ${of} ${n}`;
