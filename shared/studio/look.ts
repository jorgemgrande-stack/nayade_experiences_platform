/**
 * Elephant Studio ES-041: motor universal de estilos y efectos (`block.look`). Propiedad OPCIONAL del registro `blockExt`.
 * Un mismo conjunto de propiedades visuales (`LookState`) sirve para el estado normal, para cada estado interactivo (hover, activo,
 * foco, deshabilitado) y para los ajustes de tableta y móvil. Todo son listas cerradas, números acotados, colores `#rrggbb` o del
 * tema y rutas validadas: nunca CSS libre. El CSS se genera en `lookCss.ts` (sin JavaScript en el navegador).
 */
import { gradientCss, GRADIENT_SHAPES, type GradientShape } from "./layers";

export { gradientCss };

export const LOOK_STATES = ["hover", "active", "focus", "disabled", "selected", "open", "closed"] as const;
export type LookStateKey = (typeof LOOK_STATES)[number];
export const LOOK_DEVICES = ["tablet", "mobile"] as const;
export const LOOK_BORDER_STYLES = ["solid", "dashed", "dotted", "double"] as const;
export const LOOK_SIDES = ["top", "right", "bottom", "left"] as const;
export const LOOK_CORNERS = ["tl", "tr", "br", "bl"] as const;
export const LOOK_BLENDS = ["normal", "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn", "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"] as const;
export const LOOK_MASKS = ["none", "fade-bottom", "fade-top", "fade-left", "fade-right", "fade-edges", "ellipse", "diagonal", "image"] as const;
export const LOOK_FILTERS = ["brightness", "contrast", "saturate", "grayscale", "sepia", "hue", "invert"] as const;
export const LOOK_EASES = ["ease", "linear", "ease-in", "ease-out", "ease-in-out"] as const;
export const LOOK_DURATIONS = [0, 100, 150, 200, 300, 500, 800] as const;
export const LOOK_SHADOWS_MAX = 4;
/** Desenfoque máximo del propio elemento, en px */
export const LOOK_BLUR_MAX = 120;

/** Rango (mínimo, máximo) y valor neutro de cada filtro de imagen, en % (el tono, en grados). */
export const FILTER_RANGE: Record<(typeof LOOK_FILTERS)[number], [number, number, number]> = {
  brightness: [0, 300, 100], contrast: [0, 300, 100], saturate: [0, 300, 100], grayscale: [0, 100, 0], sepia: [0, 100, 0], hue: [0, 360, 0], invert: [0, 100, 0],
};

export type LookBorderStyle = (typeof LOOK_BORDER_STYLES)[number];
export type LookSide = (typeof LOOK_SIDES)[number];
export type LookCorner = (typeof LOOK_CORNERS)[number];
export type LookBlend = (typeof LOOK_BLENDS)[number];
export type LookMaskKind = (typeof LOOK_MASKS)[number];
export type LookFilterKey = (typeof LOOK_FILTERS)[number];
export type LookEase = (typeof LOOK_EASES)[number];

/** Relleno propio del elemento: color liso o un degradado (lineal, radial o cónico); `alpha` 0–100 (0 = transparente). */
export interface LookFill { kind: "solid" | GradientShape; color: string; color2?: string; /** Solo cónico: tercera y cuarta parada */ color3?: string; color4?: string; angle?: number; cx?: number; cy?: number; alpha?: number }
export interface LookEdge { w: number; style: LookBorderStyle; color: string; alpha?: number }
export interface LookShadow { x: number; y: number; blur: number; spread: number; color: string; alpha: number; inset?: true;
  /** Solo interiores: se pinta sobre las capas y el fondo del bloque (y bajo el contenido). Ausente = en el borde del bloque, como siempre. */
  above?: true }
/** Resplandor y halo: luz alrededor del elemento (`size` en px, `alpha` 0–100). */
export interface LookGlow { color: string; size: number; alpha: number }

/** Borde en degradado, de grosor `w` px. `target: "media"`: alrededor de las imágenes del bloque en lugar del bloque entero. */
export interface LookRing { w: number; color: string; color2: string; angle: number; target?: "media" }
/** Placa de color detrás del bloque, desplazada (x, y), girada y metida hacia dentro (`inset`) en px. */
export interface LookPlate { color: string; color2?: string; angle?: number; alpha?: number; x: number; y: number; rotate?: number; inset?: number; /** Tercera parada del degradado (con segundo color) */ color3?: string; /** Desenfoque de la placa (px) */ blur?: number; /** Degradado alrededor del centro (halo) en lugar de en línea */ shape?: "conic" }

export interface LookState {
  ring?: LookRing;
  plate?: LookPlate;
  /** Opacidad del elemento entero, 0–100 exacta */
  opacity?: number;
  fill?: LookFill;
  border?: Partial<Record<LookSide, LookEdge>>;
  radius?: Partial<Record<LookCorner, number>>;
  shadows?: LookShadow[];
  glow?: LookGlow;
  halo?: LookGlow;
  /** Desenfoque del propio elemento y de lo que hay detrás (backdrop-filter), en px */
  blur?: number;
  backdrop?: number;
  blend?: LookBlend;
  filters?: Partial<Record<LookFilterKey, number>>;
  /** `image`: máscara propia (PNG o SVG con transparencia, de la biblioteca o por https) que recorta el elemento */
  mask?: { kind: LookMaskKind; size: number; image?: string };
  /** Contorno por fuera del borde (no mueve nada); sirve de anillo de foco propio */
  outline?: { w: number; color: string; offset?: number };
  /** Desplazar (px) y escalar (%) sin afectar a lo de alrededor */
  shift?: { x: number; y: number; scale?: number };
}

export interface LookVideo { url: string; poster?: string; mobile: "hide" | "show" }

export interface BlockLook {
  /** Estado normal; `tablet` y `mobile` lo sustituyen propiedad a propiedad en esos tamaños */
  base?: LookState;
  tablet?: LookState;
  mobile?: LookState;
  hover?: LookState;
  active?: LookState;
  focus?: LookState;
  disabled?: LookState;
  /** ES-041: seleccionado (pestaña, opción, conmutador), abierto y cerrado (acordeón, ventana, menú) */
  selected?: LookState;
  open?: LookState;
  closed?: LookState;
  transition?: { ms: (typeof LOOK_DURATIONS)[number]; ease: LookEase };
  /** Vídeo de fondo (archivo mp4/webm propio o por https), sin sonido y en bucle */
  video?: LookVideo;
}

type Helpers = { isColor: (v: unknown) => boolean; safeUrl: (v: unknown) => string };
type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** Número acotado con hasta `dec` decimales; fuera de rango se acota, no número → undefined */
const rng = (v: unknown, min: number, max: number, dec = 2): number | undefined => {
  const n = num(v);
  if (n === undefined) return undefined;
  const k = 10 ** dec;
  return Math.round(Math.min(max, Math.max(min, n)) * k) / k;
};
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);
export const isLookVideoUrl = (url: string): boolean => VIDEO_RE.test(url);
const VIDEO_RE = /^(https:\/\/|\/(?![/\\]))[^\s"'<>()\\]+\.(mp4|webm)(\?[^\s"'<>()\\]*)?$/i;

function glow(raw: unknown, max: number, h: Helpers): LookGlow | undefined {
  if (!isObj(raw) || !h.isColor(raw.color)) return undefined;
  const size = rng(raw.size, 0, max, 1), alpha = rng(raw.alpha, 0, 100);
  return size === undefined ? undefined : { color: raw.color as string, size, alpha: alpha ?? 60 };
}

export function normalizeLookState(raw: unknown, h: Helpers): LookState | undefined {
  if (!isObj(raw)) return undefined;
  const out: LookState = {};
  const opacity = rng(raw.opacity, 0, 100);
  if (opacity !== undefined) out.opacity = opacity;
  if (isObj(raw.fill) && h.isColor(raw.fill.color)) {
    const f = raw.fill;
    const kind = f.kind === "solid" ? "solid" : oneOf(GRADIENT_SHAPES, f.kind) ?? "solid";
    const fill: LookFill = { kind, color: f.color as string };
    if (kind !== "solid") {
      fill.color2 = h.isColor(f.color2) ? (f.color2 as string) : "background";
      if (kind === "conic" && h.isColor(f.color3)) {
        fill.color3 = f.color3 as string;
        if (h.isColor(f.color4)) fill.color4 = f.color4 as string;
      }
      if (kind !== "radial") fill.angle = rng(f.angle, 0, 360, 0) ?? (kind === "linear" ? 180 : 0);
      if (kind !== "linear") { fill.cx = rng(f.cx, 0, 100, 0) ?? 50; fill.cy = rng(f.cy, 0, 100, 0) ?? 50; }
    }
    const alpha = rng(f.alpha, 0, 100);
    if (alpha !== undefined && alpha !== 100) fill.alpha = alpha;
    out.fill = fill;
  }
  if (isObj(raw.border)) {
    const border: Partial<Record<LookSide, LookEdge>> = {};
    for (const side of LOOK_SIDES) {
      const e = raw.border[side];
      if (!isObj(e) || !h.isColor(e.color)) continue;
      const w = rng(e.w, 0, 32, 1);
      if (w === undefined) continue;
      const edge: LookEdge = { w, style: oneOf(LOOK_BORDER_STYLES, e.style) ?? "solid", color: e.color as string };
      const a = rng(e.alpha, 0, 100);
      if (a !== undefined && a !== 100) edge.alpha = a;
      border[side] = edge;
    }
    if (Object.keys(border).length) out.border = border;
  }
  if (isObj(raw.radius)) {
    const radius: Partial<Record<LookCorner, number>> = {};
    for (const c of LOOK_CORNERS) {
      const v = rng(raw.radius[c], 0, 240, 1);
      if (v !== undefined) radius[c] = v;
    }
    if (Object.keys(radius).length) out.radius = radius;
  }
  if (Array.isArray(raw.shadows)) {
    const shadows: LookShadow[] = [];
    for (const s of raw.shadows.slice(0, LOOK_SHADOWS_MAX)) {
      if (!isObj(s) || !h.isColor(s.color)) continue;
      const sh: LookShadow = { x: rng(s.x, -200, 200, 1) ?? 0, y: rng(s.y, -200, 200, 1) ?? 0, blur: rng(s.blur, 0, 300, 1) ?? 0, spread: rng(s.spread, -100, 200, 1) ?? 0, color: s.color as string, alpha: rng(s.alpha, 0, 100) ?? 30 };
      if (s.inset === true) sh.inset = true;
      if (sh.inset && s.above === true) sh.above = true;
      shadows.push(sh);
    }
    if (shadows.length) out.shadows = shadows;
  }
  const g = glow(raw.glow, 120, h);
  if (g) out.glow = g;
  const halo = glow(raw.halo, 300, h);
  if (halo) out.halo = halo;
  if (isObj(raw.ring) && h.isColor(raw.ring.color) && h.isColor(raw.ring.color2)) {
    const r = raw.ring;
    const w = rng(r.w, 0, 32, 1);
    if (w !== undefined) out.ring = { w, color: r.color as string, color2: r.color2 as string, angle: rng(r.angle, 0, 360, 0) ?? 135, ...(r.target === "media" ? { target: "media" as const } : {}) };
  }
  if (isObj(raw.plate) && h.isColor(raw.plate.color)) {
    const p = raw.plate;
    const plate: LookPlate = { color: p.color as string, x: rng(p.x, -200, 200, 1) ?? 0, y: rng(p.y, -200, 200, 1) ?? 0 };
    if (h.isColor(p.color2)) {
      plate.color2 = p.color2 as string;
      plate.angle = rng(p.angle, 0, 360, 0) ?? 135;
      if (h.isColor(p.color3)) plate.color3 = p.color3 as string;
      if (p.shape === "conic") plate.shape = "conic";
    }
    const soft = rng(p.blur, 0, 120, 1);
    if (soft) plate.blur = soft;
    const alpha = rng(p.alpha, 0, 100);
    if (alpha !== undefined && alpha !== 100) plate.alpha = alpha;
    const rotate = rng(p.rotate, -45, 45, 1);
    if (rotate) plate.rotate = rotate;
    const inset = rng(p.inset, -200, 200, 0);
    if (inset) plate.inset = inset;
    out.plate = plate;
  }
  const blur = rng(raw.blur, 0, LOOK_BLUR_MAX, 1);
  if (blur !== undefined) out.blur = blur;
  const backdrop = rng(raw.backdrop, 0, 60, 1);
  if (backdrop !== undefined) out.backdrop = backdrop;
  const blend = oneOf(LOOK_BLENDS, raw.blend);
  if (blend) out.blend = blend;
  if (isObj(raw.filters)) {
    const filters: Partial<Record<LookFilterKey, number>> = {};
    for (const k of LOOK_FILTERS) {
      const [lo, hi] = FILTER_RANGE[k];
      const v = rng(raw.filters[k], lo, hi, 1);
      if (v !== undefined) filters[k] = v;
    }
    if (Object.keys(filters).length) out.filters = filters;
  }
  if (isObj(raw.mask)) {
    const kind = oneOf(LOOK_MASKS, raw.mask.kind);
    const image = kind === "image" ? h.safeUrl(raw.mask.image) : "";
    if (kind && (kind !== "image" || image)) out.mask = { kind, size: rng(raw.mask.size, 0, 100, 0) ?? 30, ...(image ? { image } : {}) };
  }
  if (isObj(raw.outline) && h.isColor(raw.outline.color)) {
    const w = rng(raw.outline.w, 0, 16, 1), offset = rng(raw.outline.offset, -16, 32, 1);
    if (w !== undefined) out.outline = { w, color: raw.outline.color as string, ...(offset ? { offset } : {}) };
  }
  if (isObj(raw.shift)) {
    const x = rng(raw.shift.x, -100, 100, 1) ?? 0, y = rng(raw.shift.y, -100, 100, 1) ?? 0, scale = rng(raw.shift.scale, 50, 200, 1);
    out.shift = { x, y, ...(scale !== undefined && scale !== 100 ? { scale } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

export function normalizeLook(raw: unknown, h: Helpers): BlockLook | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockLook = {};
  for (const k of ["base", "tablet", "mobile", ...LOOK_STATES] as const) {
    const s = normalizeLookState(raw[k], h);
    if (s) out[k] = s;
  }
  if (isObj(raw.transition)) {
    const ms = num(raw.transition.ms);
    const nearest = ms === undefined ? 200 : LOOK_DURATIONS.reduce((a, b) => (Math.abs(b - ms) < Math.abs(a - ms) ? b : a));
    out.transition = { ms: nearest, ease: oneOf(LOOK_EASES, raw.transition.ease) ?? "ease" };
  }
  if (isObj(raw.video) && typeof raw.video.url === "string") {
    const url = h.safeUrl(raw.video.url);
    if (VIDEO_RE.test(url)) {
      const poster = h.safeUrl(raw.video.poster);
      out.video = { url, ...(poster ? { poster } : {}), mobile: raw.video.mobile === "show" ? "show" : "hide" };
    }
  }
  return Object.keys(out).length ? out : undefined;
}
