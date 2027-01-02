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

export type CarDev = "mobile" | "tablet" | "desktop";
export interface CarouselPro {
  on: boolean;
  /** Cada imagen conserva su proporción (sin recorte a 4:3) */
  natural: boolean;
  /** Separación exacta por dispositivo (px, con decimales) */
  gapBy: Record<CarDev, number>;
  /** Posición inicial (0 = la primera) */
  start: number;
  /** Altura propia de la diapositiva por dispositivo; sin valor = la del contenido */
  height: Partial<Record<CarDev, { v: number; u: "px" | "vh" | "rem" }>>;
  /** Anchura propia de cada diapositiva en px (por posición); sin valor = la que reparte «a la vista» */
  widths: Array<number | undefined>;
  /** Transición de escala (una diapositiva a la vez, con fundido y zoom) */
  scale: boolean;
  arrowIcon: "chevron" | "arrow" | "caret";
  arrowImage: string;
  arrowColor: string;
  arrowBg: string;
  dotColor: string;
  dotActiveColor: string;
  /** BE-02: colores propios del botón de pausa (separados de las flechas, los indicadores y el color general); vacío = hereda */
  pauseColor: string;
  pauseBg: string;
  arrowsBy: Record<CarDev, boolean>;
  dotsBy: Record<CarDev, boolean>;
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
  /** 033: diámetro del punto (o alto de la barra) y anchura del activo, en px; sin ellos, los de serie */
  dotPx?: number;
  dotActivePx?: number;
  progress: boolean;
  thumbs: boolean;
  /** 032: posición propia de las flechas sobre las diapositivas (top en %, distancias al borde en px; negativas, por fuera) */
  arrowAt?: Partial<Record<CarDev, { top?: number; prev?: number; next?: number }>>;
  /** 034: sitio de las flechas distinto en tableta o móvil */
  arrowPosBy?: Partial<Record<CarDev, "inside" | "outside" | "below">>;
  arrowBgAlpha?: number;
  arrowBorder?: string;
  arrowBorderAlpha?: number;
  arrowHoverColor?: string;
  arrowHoverBg?: string;
  arrowBlur?: number;
  /** 033: separación entre puntos, segundo color y halo del activo y lado del botón de pausa (px) */
  dotGapPx?: number;
  dotActiveColor2?: string;
  dotHalo?: number;
  pausePx?: number;
  /** 032-034: fila de controles (pausa, puntos y flechas «debajo») */
  controlsAlign?: Partial<Record<CarDev, "start" | "center" | "end">>;
  controlsInset?: Partial<Record<CarDev, number>>;
  controlsPlace?: Partial<Record<CarDev, "below" | "above">>;
  /** 034: anchuras propias (px) donde empiezan tableta y ordenador en este carrusel; sin ellas, las del sitio */
  breaks?: { tablet?: number; desktop?: number };
  /** 034: orden dentro de la diapositiva (foto y pie, o los módulos de la columna) por dispositivo */
  stackBy?: Partial<Record<CarDev, "normal" | "reverse">>;
}

/** Cortes efectivos de un carrusel: los propios mandan sobre los del sitio; tableta nunca empieza después que ordenador. */
export function ownBreakpoints(own: CarouselPro["breaks"], site: { tablet: number; desktop: number }): { tablet: number; desktop: number } {
  const desktop = own?.desktop ?? Math.max(site.desktop, own?.tablet ?? 0);
  return { tablet: Math.min(own?.tablet ?? site.tablet, desktop), desktop };
}

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);

/** Elementos a la vista: «auto» (o dato ilegible) usa el valor de serie; siempre entre 1 y 6. */
export function viewCount(raw: unknown, fallback: number): number {
  const n = typeof raw === "string" && raw !== "auto" && (CAROUSEL_VIEWS as readonly string[]).includes(raw) ? Number(raw) : fallback;
  return Math.min(6, Math.max(1, Number.isFinite(n) ? n : fallback));
}

/** Número libre acotado (acepta coma decimal); vacío o ilegible = `undefined`. */
export function freeNumber(raw: unknown, min: number, max: number, decimals = 2): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.min(max, Math.max(min, Number(raw.toFixed(decimals))));
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const n = Number(raw.trim().replace(",", "."));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Number(n.toFixed(decimals)))) : undefined;
}
/** «320-480-» → anchuras en px por posición (vacío o 0 = sin anchura propia). */
export function parseWidths(raw: unknown): Array<number | undefined> {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw.split(/[-;]/).slice(0, 40).map((p) => { const n = freeNumber(p, 0, 3000, 0); return n && n >= 40 ? n : undefined; });
}
const HEXC = /^#[0-9a-f]{6}$/i;
/** Clave del dato según el anfitrión: sin prefijo, la del bloque «carousel»; con prefijo («car»), la de la presentación o la sección. */
const keyOf = (prefix: string, name: string): string => (prefix ? prefix + name[0].toUpperCase() + name.slice(1) : name);
const safeUrl = (v: unknown): string => (typeof v === "string" && /^(\/(?![\/\\])|https:\/\/)[^\s"'<>]*$/.test(v.trim()) ? v.trim() : "");

const DEVS: ReadonlyArray<[CarDev, string]> = [["desktop", ""], ["tablet", "Tablet"], ["mobile", "Mobile"]];
/** Valor por dispositivo: tableta hereda de ordenador y móvil de tableta; sin ninguno = `undefined`. */
function byDevice<T>(read: (suffix: string) => T | undefined): Partial<Record<CarDev, T>> | undefined {
  const out: Partial<Record<CarDev, T>> = {};
  let last: T | undefined;
  for (const [dev, suffix] of DEVS) {
    last = read(suffix) ?? last;
    if (last !== undefined) out[dev] = last;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 032-034: solo aparecen las propiedades que tienen dato; un carrusel sin tocar queda como siempre. */
function controlExtras(g: (name: string) => unknown, col: (v: unknown) => string): Partial<CarouselPro> {
  const one = <T extends string>(name: string, allowed: readonly T[]): T | undefined => (allowed as readonly unknown[]).includes(g(name)) ? (g(name) as T) : undefined;
  const top = byDevice((s) => freeNumber(g("arrowTop" + s), 0, 100));
  const prev = byDevice((s) => freeNumber(g("arrowPrevX" + s), -200, 600));
  const next = byDevice((s) => freeNumber(g("arrowNextX" + s), -200, 600));
  let arrowAt: CarouselPro["arrowAt"];
  if (top || prev || next) {
    arrowAt = {};
    for (const [dev] of DEVS) {
      const at = { ...(top?.[dev] !== undefined ? { top: top[dev] } : {}), ...(prev?.[dev] !== undefined ? { prev: prev[dev] } : {}), ...(next?.[dev] !== undefined ? { next: next[dev] } : {}) };
      if (Object.keys(at).length) arrowAt[dev] = at;
    }
  }
  const out: Partial<CarouselPro> = {
    arrowAt,
    arrowPosBy: byDevice((s) => (s ? one("arrowPos" + s, ["inside", "outside", "below"] as const) : undefined)),
    arrowBgAlpha: freeNumber(g("arrowBgAlpha"), 0, 100),
    arrowBorder: col(g("arrowBorderColor")) || undefined,
    arrowBorderAlpha: freeNumber(g("arrowBorderAlpha"), 0, 100),
    arrowHoverColor: col(g("arrowHoverColor")) || undefined,
    arrowHoverBg: col(g("arrowHoverBg")) || undefined,
    arrowBlur: freeNumber(g("arrowBlur"), 0, 40),
    dotGapPx: freeNumber(g("dotGapPx"), 0, 60),
    dotActiveColor2: col(g("dotActiveColor2")) || undefined,
    dotHalo: freeNumber(g("dotHalo"), 0, 24),
    pausePx: freeNumber(g("pausePx"), 24, 72),
    controlsAlign: byDevice((s) => one("controlsAlign" + s, ["start", "center", "end"] as const)),
    controlsInset: byDevice((s) => freeNumber(g("controlsInset" + s), 0, 60)),
    controlsPlace: byDevice((s) => one("controlsPlace" + s, ["below", "above"] as const)),
  };
  const bpTablet = freeNumber(g("bpTablet"), 200, 4000, 0);
  const bpDesktop = freeNumber(g("bpDesktop"), 200, 4000, 0);
  if (bpTablet !== undefined || bpDesktop !== undefined) out.breaks = { ...(bpTablet !== undefined ? { tablet: bpTablet } : {}), ...(bpDesktop !== undefined ? { desktop: bpDesktop } : {}) };
  const stack = byDevice((s) => one("stack" + s, ["normal", "reverse"] as const));
  if (stack && Object.values(stack).includes("reverse")) out.stackBy = stack;
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as Partial<CarouselPro>;
}

/** Color con opacidad propia (0-100); sin color, el de fondo del tema. */
export const withAlpha = (color: string | undefined, alpha: number | undefined): string | undefined =>
  alpha === undefined ? color || undefined : `color-mix(in srgb, ${color || "var(--background)"} ${alpha}%, transparent)`;

/** Ajustes profesionales efectivos de los datos del bloque (con los de serie donde no hay dato). */
export function carouselPro(d: Record<string, unknown>, prefix = ""): CarouselPro {
  const g = (name: string): unknown => d[keyOf(prefix, name)];
  const per = Number(d.perView) || (prefix ? 1 : 3);
  const listGap = typeof g("gap") === "string" && g("gap") !== "auto" && (CAROUSEL_GAPS as readonly string[]).includes(g("gap") as string) ? Number(g("gap")) : 16;
  const gapD = freeNumber(g("gapExact"), 0, 400) ?? listGap;
  const gapT = freeNumber(g("gapTablet"), 0, 400) ?? gapD;
  const gapM = freeNumber(g("gapMobile"), 0, 400) ?? gapT;
  const speed = Number(pick(g("speed"), CAROUSEL_SPEEDS, "500"));
  const exact = (name: string, fallback: number): number => freeNumber(g(name + "X"), 1, 12) ?? viewCount(g(name), fallback);
  const h = (dev: "" | "Tablet" | "Mobile"): { v: number; u: "px" | "vh" | "rem" } | undefined => {
    const v = freeNumber(g("slideH" + dev), 20, 2000);
    if (v === undefined) return undefined;
    const u = pick(g("slideHU" + dev) ?? g("slideHU"), ["px", "vh", "rem"] as const, "px");
    return { v, u };
  };
  const hD = h(""), hT = h("Tablet") ?? hD, hM = h("Mobile") ?? hT;
  const col = (v: unknown): string => (typeof v === "string" && HEXC.test(v) ? v.toLowerCase() : "");
  const tri = (name: string, base: boolean): Record<CarDev, boolean> => {
    const t = g(name + "Tablet"), m = g(name + "Mobile");
    const tv = t === "off" ? false : t === "on" ? true : base;
    return { desktop: base, tablet: tv, mobile: m === "off" ? false : m === "on" ? true : tv };
  };
  const start = freeNumber(g("start"), 1, 99, 0);
  const tr = g("transition");
  return {
    on: g("pro") === "on",
    natural: g("fit") === "natural",
    gapBy: { desktop: gapD, tablet: gapT, mobile: gapM },
    start: start === undefined ? 0 : start - 1,
    height: { ...(hD ? { desktop: hD } : {}), ...(hT ? { tablet: hT } : {}), ...(hM ? { mobile: hM } : {}) },
    widths: parseWidths(g("widths")),
    scale: tr === "scale",
    arrowIcon: pick(g("arrowIcon"), ["chevron", "arrow", "caret"] as const, "chevron"),
    arrowImage: safeUrl(g("arrowImage")),
    arrowColor: col(g("arrowColor")),
    arrowBg: col(g("arrowBg")),
    dotColor: col(g("dotColor")),
    dotActiveColor: col(g("dotActiveColor")),
    pauseColor: col(g("pauseColor")),
    pauseBg: col(g("pauseBg")),
    arrowsBy: tri("arrows", g("arrows") !== "off"),
    dotsBy: tri("dots", g("dots") !== "off"),
    view: { mobile: exact("viewMobile", 1), tablet: exact("viewTablet", Math.min(2, per)), desktop: exact("viewDesktop", per) },
    gap: gapD,
    center: g("align") === "center",
    loop: g("loop") === "on",
    fade: tr === "fade" || tr === "scale",
    speedMs: speed,
    easing: CAROUSEL_EASINGS[pick(g("easing"), Object.keys(CAROUSEL_EASINGS) as Array<keyof typeof CAROUSEL_EASINGS & string>, "ease-out")],
    pauseHover: g("pauseHover") !== "off",
    pauseFocus: g("pauseFocus") !== "off",
    arrows: g("arrows") !== "off",
    arrowPos: pick(g("arrowPos"), ["inside", "outside", "below"] as const, "inside"),
    arrowSize: pick(g("arrowSize"), ["s", "m", "l"] as const, "m"),
    arrowStyle: pick(g("arrowStyle"), ["round", "square", "plain"] as const, "round"),
    dots: g("dots") !== "off",
    dotsPos: pick(g("dotsPos"), ["below", "inside"] as const, "below"),
    dotsStyle: pick(g("dotsStyle"), ["dots", "bars", "numbers"] as const, "dots"),
    dotsSize: pick(g("dotsSize"), ["s", "m", "l"] as const, "m"),
    ...(freeNumber(g("dotPx"), 2, 48) !== undefined ? { dotPx: freeNumber(g("dotPx"), 2, 48) } : {}),
    ...(freeNumber(g("dotActivePx"), 2, 96) !== undefined ? { dotActivePx: freeNumber(g("dotActivePx"), 2, 96) } : {}),
    progress: g("progress") === "on",
    thumbs: g("thumbs") === "on",
    ...controlExtras(g, col),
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

// ─── BE-04: tamaño real de las imágenes (sizes / srcset) ─────────────────────

/** Puntos de ruptura del carrusel (los de `useDevice`): móvil < 768, tableta < 1024, ordenador desde 1024. */
export const CAROUSEL_BREAKPOINTS = { mobile: 768, tablet: 1024 } as const;
/** Ancho máximo del contenedor de página (`.container` en index.css) */
export const PAGE_MAX_WIDTH = 1280;

/** Cortes de pantalla (px) donde empieza tableta y ordenador; por defecto 768 / 1024, o los `site_breakpoints` del sitio cuando se integren. */
export interface CarBreakpoints { mobile: number; tablet: number }
export const carDeviceAt = (viewport: number, bp: CarBreakpoints = CAROUSEL_BREAKPOINTS): CarDev => (viewport < bp.mobile ? "mobile" : viewport < bp.tablet ? "tablet" : "desktop");
/** Margen lateral de `.container` según el ancho de pantalla (16, 24 y 32 px). */
export const containerPad = (viewport: number): number => (viewport < 640 ? 16 : viewport < 1024 ? 24 : 32);

export interface SizesOpts {
  /** `true` = dentro del contenedor de página (carrusel de imágenes); `false` = a todo el ancho (presentación) */
  container?: boolean;
  /** Posición de la diapositiva (para su anchura propia, si la tiene) */
  index?: number;
  /** Cortes del sitio (opcional); sin ellos 768 / 1024 */
  breakpoints?: CarBreakpoints;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Cortes de un carrusel en la forma que usan `sizes` y el reparto (`mobile` = fin del móvil, `tablet` = fin de la tableta). */
function carBreaks(pro: CarouselPro): CarBreakpoints {
  if (!pro.breaks) return CAROUSEL_BREAKPOINTS;
  const b = ownBreakpoints(pro.breaks, { tablet: CAROUSEL_BREAKPOINTS.mobile, desktop: CAROUSEL_BREAKPOINTS.tablet });
  return { mobile: b.tablet, tablet: b.desktop };
}

/** Ancho en px CSS que ocupa una diapositiva con esa anchura de pantalla. */
export function carouselSlotWidth(viewport: number, pro: CarouselPro, opts: SizesOpts = {}): number {
  const container = opts.container !== false;
  const dev = carDeviceAt(viewport, opts.breakpoints ?? carBreaks(pro));
  const content = container ? Math.min(viewport, PAGE_MAX_WIDTH) - 2 * containerPad(viewport) : viewport;
  const own = !pro.fade && pro.widths.some((w) => w !== undefined) ? (opts.index !== undefined ? pro.widths[opts.index] : Math.max(...pro.widths.map((w) => w ?? 0))) : undefined;
  if (own) return r2(Math.min(own, content));
  const view = pro.fade ? 1 : pro.view[dev];
  return r2((content - pro.gapBy[dev] * (view - 1)) / view);
}

/**
 * Atributo `sizes` según el espacio real: contenedor (o ancho completo), diapositivas a la vista (también fraccionarias),
 * separación y anchura propia, con un tramo por cada cambio de margen o de dispositivo.
 */
export function carouselImageSizes(pro: CarouselPro, opts: SizesOpts = {}): string {
  const container = opts.container !== false;
  const bp = opts.breakpoints ?? carBreaks(pro);
  const slot = (viewport: number, content: string): string => {
    const dev = carDeviceAt(viewport, bp);
    const own = !pro.fade && pro.widths.some((w) => w !== undefined) ? (opts.index !== undefined ? pro.widths[opts.index] : Math.max(...pro.widths.map((w) => w ?? 0))) : undefined;
    if (own) return `min(${own}px, ${content})`;
    const view = pro.fade ? 1 : pro.view[dev];
    const gaps = r2(pro.gapBy[dev] * (view - 1));
    if (view === 1) return content.includes(" ") ? `calc(${content})` : content;
    return `calc((${content}${gaps ? ` - ${gaps}px` : ""}) / ${view})`;
  };
  const inner = (pad: number): string => (container ? `100vw - ${2 * pad}px` : "100vw");
  // Un tramo por cada corte del sitio (móvil, tableta) y, en el contenedor, por el cambio de margen a 640 px
  const edges = new Set<number>(container ? [639, bp.mobile - 1, bp.tablet - 1] : [bp.mobile - 1, bp.tablet - 1]);
  const tiers: Array<[number, number, number]> = [];
  edges.forEach((e) => tiers.push([e, containerPad(e), e]));
  tiers.sort((a, b) => a[0] - b[0]);
  const parts = tiers.map(([max, pad, vp]) => `(max-width: ${max}px) ${slot(vp, inner(pad))}`);
  parts.push(slot(1280, container ? `min(100vw, ${PAGE_MAX_WIDTH}px) - ${2 * containerPad(1024)}px` : "100vw"));
  return parts.join(", ");
}

/** Anchura del recurso que el navegador elige: la menor que cubre (ancho × densidad); si ninguna alcanza, la mayor. */
export function pickVariantWidth(cssWidth: number, dpr: number, available: readonly number[]): number {
  const need = cssWidth * dpr;
  const sorted = [...available].sort((a, b) => a - b);
  return sorted.find((w) => w >= need) ?? sorted[sorted.length - 1];
}

/** ¿Alcanza el original para mostrarse a ese ancho (1×)? `needed` es lo que haría falta a 2×. */
export function imageAdequacy(originalPx: number, shownCssPx: number): { enough: boolean; needed2x: number; shown: number } {
  return { enough: originalPx >= Math.round(shownCssPx), needed2x: Math.round(shownCssPx * 2), shown: Math.round(shownCssPx) };
}

/** Clave de la parte «Pie de foto» de la imagen `i` (la misma que usa el inspector de partes). */
export const captionPartKey = (i: number): string => `images.${i}.caption`;
