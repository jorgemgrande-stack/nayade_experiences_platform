/**
 * Elephant Studio ES-043: tipografía profesional de un bloque (propiedad opcional `typo`, registrada en `blockExt`).
 *
 * Sin `typo` el bloque se pinta exactamente como antes. Todo son números dentro de límites, unidades de listas cerradas y colores
 * (`#rrggbb` o token de tema): el CSS lo construye siempre este módulo a partir de esos datos, nunca se acepta texto libre ni `url()`.
 *
 * Estructura: `typo[destino]` con destino = `all` (todo el texto), `title` (h1-h6), `body` (párrafos, listas, citas), `link`
 * (enlaces dentro del texto), `list` (listas y sus elementos) o `eyebrow` (antetítulos). Título, párrafo, lista y antetítulo
 * admiten además su espacio encima y debajo. Cada destino tiene un ajuste base y, opcionalmente, ajustes propios de `tablet` y `mobile`
 * (solo para lo que cambia con el tamaño de pantalla: tamaño, grosor, interlineado, espaciados, ancho, ajuste de línea).
 *
 * Prevalece sobre los estilos internos de los componentes (`!important` con selector acotado al bloque), pero NO sobre los de una
 * parte concreta (`parts`, selector más específico): lo más concreto gana.
 */
import { DEVICES, type Device } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";

export type ColorCheck = (v: unknown) => boolean;
export interface TypoHelpers { isColor: ColorCheck; safeUrl: (v: unknown) => string }

// ─── Tipos ───────────────────────────────────────────────────────────────────

export const TYPO_TARGETS = ["all", "title", "body", "link", "trigger", "list", "eyebrow"] as const;
export type TypoTarget = (typeof TYPO_TARGETS)[number];
/** Destinos con espacio propio encima y debajo (los que son cajas de texto). */
export const SPACED_TARGETS: ReadonlySet<TypoTarget> = new Set<TypoTarget>(["title", "body", "list", "eyebrow"]);

export const SIZE_UNITS = ["px", "rem", "em", "vw", "%"] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];
/** Tamaño exacto (admite decimales) o fluido: crece linealmente entre `from` y `to` px de ancho de pantalla, de `min` a `max` px. */
export type TypoSize = { v: number; u: SizeUnit } | { min: number; max: number; from: number; to: number };

/** Interlineado: `n` = factor sin unidad (relativo a la letra), el resto exacto o relativo según la unidad. */
export const LINE_UNITS = ["n", "px", "rem", "em", "%"] as const;
export type LineUnit = (typeof LINE_UNITS)[number];
export const SPACING_UNITS = ["em", "px"] as const;
export type SpacingUnit = (typeof SPACING_UNITS)[number];
export const WIDTH_UNITS = ["ch", "em", "rem", "px", "%"] as const;
export type WidthUnit = (typeof WIDTH_UNITS)[number];

export const WRAPS = ["balance", "pretty", "nowrap", "wrap"] as const;
export type TypoWrap = (typeof WRAPS)[number];
export const HYPHENS = ["auto", "manual", "none"] as const;
export const TRANSFORMS = ["none", "uppercase", "lowercase", "capitalize"] as const;
export const FONT_STYLES = ["normal", "italic"] as const;
export const BOX_ALIGNS = ["left", "center", "right"] as const;
export const DECO_LINES = ["none", "underline", "overline", "line-through"] as const;
export const DECO_STYLES = ["solid", "double", "dotted", "dashed", "wavy"] as const;
/** Propiedades que se pueden devolver al valor heredado del contenedor (ignorando el predeterminado del componente). */
export const INHERIT_KEYS = ["fontSize", "weight", "lineHeight", "letterSpacing", "wordSpacing", "color", "transform", "fontStyle", "deco", "family"] as const;
export type InheritKey = (typeof INHERIT_KEYS)[number];

export interface TypoDecoration {
  line: (typeof DECO_LINES)[number];
  style?: (typeof DECO_STYLES)[number];
  color?: string;
  /** Grosor de la línea en px (ausente = el del navegador) */
  thickness?: number;
  /** Separación respecto al texto en px (ausente = la del navegador) */
  offset?: number;
}
export interface TypoShadow { x: number; y: number; blur: number; color: string; /** 0-100 (%) */ opacity: number }

/** Lo que puede cambiar con el tamaño de pantalla. */
export interface TypoDeviceSet {
  fontSize?: TypoSize;
  /** 100-900, también intermedios (450, 550…) si la tipografía es variable */
  weight?: number;
  lineHeight?: { v: number; u: LineUnit };
  letterSpacing?: { v: number; u: SpacingUnit };
  wordSpacing?: { v: number; u: SpacingUnit };
  maxWidth?: { v: number; u: WidthUnit };
  boxAlign?: (typeof BOX_ALIGNS)[number];
  wrap?: TypoWrap;
  hyphens?: (typeof HYPHENS)[number];
  /** Separación entre párrafos seguidos (solo el destino `body`); ausente = la del componente */
  paragraphGap?: { v: number; u: SpacingUnit };
  /** Espacio encima y debajo (títulos, párrafos, listas y antetítulos); ausente = el del componente */
  spaceBefore?: { v: number; u: SpacingUnit };
  spaceAfter?: { v: number; u: SpacingUnit };
  /** Separación entre elementos de una lista (solo el destino `list`) */
  itemGap?: { v: number; u: SpacingUnit };
}
export interface TypoSet extends TypoDeviceSet {
  color?: string;
  transform?: (typeof TRANSFORMS)[number];
  fontStyle?: (typeof FONT_STYLES)[number];
  gradient?: { from: string; to: string; mid?: string; angle: number };
  stroke?: { w: number; color: string };
  shadows?: TypoShadow[];
  deco?: TypoDecoration;
  /** Subrayado (o su ausencia) al pasar el ratón o enfocar */
  decoHover?: TypoDecoration;
  inherit?: InheritKey[];
  /** Dispositivos en los que los saltos de línea (<br>) del texto no se aplican */
  hideBr?: Device[];
  /** Solo en `all`: los saltos escritos en los textos de párrafo del bloque se ven (los textos con formato no cambian) */
  keepBr?: boolean;
}
export interface TypoStyle extends TypoSet { tablet?: TypoDeviceSet; mobile?: TypoDeviceSet }
export type BlockTypo = Partial<Record<TypoTarget, TypoStyle>>;

// ─── Límites (los mismos que usa el inspector) ──────────────────────────────

export const TYPO_LIMITS = {
  fontSize: { px: [6, 400], rem: [0.4, 30], em: [0.4, 30], vw: [0.3, 30], "%": [40, 1000] } as Record<SizeUnit, [number, number]>,
  fluid: { size: [6, 400], from: [200, 2400], to: [300, 2600], minSpan: 100 },
  weight: [100, 900] as [number, number],
  lineHeight: { n: [0.5, 4], px: [8, 300], rem: [0.5, 20], em: [0.5, 4], "%": [50, 400] } as Record<LineUnit, [number, number]>,
  letterSpacing: { em: [-0.2, 1], px: [-5, 40] } as Record<SpacingUnit, [number, number]>,
  wordSpacing: { em: [-0.5, 2], px: [-10, 60] } as Record<SpacingUnit, [number, number]>,
  maxWidth: { ch: [10, 200], em: [5, 100], rem: [5, 100], px: [80, 2400], "%": [10, 100] } as Record<WidthUnit, [number, number]>,
  paragraphGap: { em: [0, 4], px: [0, 96] } as Record<SpacingUnit, [number, number]>,
  space: { em: [0, 10], px: [0, 200] } as Record<SpacingUnit, [number, number]>,
  strokeW: [0.1, 12] as [number, number],
  shadowOffset: [-50, 50] as [number, number],
  shadowBlur: [0, 100] as [number, number],
  opacity: [0, 100] as [number, number],
  thickness: [0.5, 12] as [number, number],
  offset: [-10, 30] as [number, number],
  angle: [0, 360] as [number, number],
  maxShadows: 3,
};

// ─── Utilidades ──────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const clampTo = (n: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, n));
const round = (n: number, d = 3) => { const k = 10 ** d; return Math.round(n * k) / k; };
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => ((list as readonly unknown[]).includes(v) ? (v as T) : undefined);
const HEX = /^#[0-9a-f]{6}$/i;
const TOKEN = /^[a-z][a-z-]{0,30}$/;
/** Color del tema (`primary`…) o #rrggbb → CSS. Solo se llama con valores ya validados; aquí se vuelve a comprobar el formato. */
const colorCss = (c: string): string | null => (HEX.test(c) ? c.toLowerCase() : TOKEN.test(c) ? `var(--${c})` : null);
const color = (v: unknown, isColor: ColorCheck): string | undefined => (typeof v === "string" && isColor(v) ? (HEX.test(v) ? v.toLowerCase() : v) : undefined);

function lenIn<U extends string>(raw: unknown, units: readonly U[], limits: Record<U, [number, number]>): { v: number; u: U } | undefined {
  if (!isObj(raw)) return undefined;
  const u = oneOf(units, raw.u);
  const v = num(raw.v);
  if (!u || v === undefined) return undefined;
  return { v: round(clampTo(v, limits[u])), u };
}

function normalizeSize(raw: unknown): TypoSize | undefined {
  if (!isObj(raw)) return undefined;
  const min = num(raw.min), max = num(raw.max), from = num(raw.from), to = num(raw.to);
  if (min !== undefined && max !== undefined) {
    const f = TYPO_LIMITS.fluid;
    const lo = clampTo(Math.min(min, max), f.size as [number, number]), hi = clampTo(Math.max(min, max), f.size as [number, number]);
    const a = clampTo(from ?? 360, f.from as [number, number]);
    const b = clampTo(to ?? 1280, f.to as [number, number]);
    if (b - a < f.minSpan) return undefined;
    return { min: round(lo), max: round(hi), from: Math.round(a), to: Math.round(b) };
  }
  return lenIn(raw, SIZE_UNITS, TYPO_LIMITS.fontSize);
}

function normalizeDeco(raw: unknown, isColor: ColorCheck): TypoDecoration | undefined {
  if (!isObj(raw)) return undefined;
  const line = oneOf(DECO_LINES, raw.line);
  if (!line) return undefined;
  if (line === "none") return { line };
  const out: TypoDecoration = { line };
  const style = oneOf(DECO_STYLES, raw.style);
  if (style) out.style = style;
  const c = color(raw.color, isColor);
  if (c) out.color = c;
  const t = num(raw.thickness);
  if (t !== undefined) out.thickness = round(clampTo(t, TYPO_LIMITS.thickness), 1);
  const o = num(raw.offset);
  if (o !== undefined) out.offset = round(clampTo(o, TYPO_LIMITS.offset), 1);
  return out;
}

function normalizeDeviceSet(r: Record<string, unknown>): TypoDeviceSet {
  const out: TypoDeviceSet = {};
  const fs = normalizeSize(r.fontSize);
  if (fs) out.fontSize = fs;
  const w = num(r.weight);
  if (w !== undefined) out.weight = Math.round(clampTo(w, TYPO_LIMITS.weight));
  const lh = lenIn(r.lineHeight, LINE_UNITS, TYPO_LIMITS.lineHeight);
  if (lh) out.lineHeight = lh;
  const ls = lenIn(r.letterSpacing, SPACING_UNITS, TYPO_LIMITS.letterSpacing);
  if (ls) out.letterSpacing = ls;
  const ws = lenIn(r.wordSpacing, SPACING_UNITS, TYPO_LIMITS.wordSpacing);
  if (ws) out.wordSpacing = ws;
  const mw = lenIn(r.maxWidth, WIDTH_UNITS, TYPO_LIMITS.maxWidth);
  if (mw) out.maxWidth = mw;
  const ba = oneOf(BOX_ALIGNS, r.boxAlign);
  if (ba && mw) out.boxAlign = ba;
  const wrap = oneOf(WRAPS, r.wrap);
  if (wrap) out.wrap = wrap;
  const hy = oneOf(HYPHENS, r.hyphens);
  if (hy) out.hyphens = hy;
  const pg = lenIn(r.paragraphGap, SPACING_UNITS, TYPO_LIMITS.paragraphGap);
  if (pg) out.paragraphGap = pg;
  for (const k of ["spaceBefore", "spaceAfter", "itemGap"] as const) {
    const v = lenIn(r[k], SPACING_UNITS, TYPO_LIMITS.space);
    if (v) out[k] = v;
  }
  return out;
}

function normalizeStyle(raw: unknown, isColor: ColorCheck): TypoStyle | undefined {
  if (!isObj(raw)) return undefined;
  const out: TypoStyle = normalizeDeviceSet(raw);
  const c = color(raw.color, isColor);
  if (c) out.color = c;
  const tr = oneOf(TRANSFORMS, raw.transform);
  if (tr) out.transform = tr;
  const st = oneOf(FONT_STYLES, raw.fontStyle);
  if (st) out.fontStyle = st;
  if (isObj(raw.gradient)) {
    const from = color(raw.gradient.from, isColor), to = color(raw.gradient.to, isColor);
    if (from && to) {
      const mid = color(raw.gradient.mid, isColor);
      const angle = num(raw.gradient.angle);
      out.gradient = { from, to, ...(mid ? { mid } : {}), angle: angle === undefined ? 90 : Math.round(clampTo(angle, TYPO_LIMITS.angle)) };
    }
  }
  if (isObj(raw.stroke)) {
    const w = num(raw.stroke.w), sc = color(raw.stroke.color, isColor);
    if (w !== undefined && sc) out.stroke = { w: round(clampTo(w, TYPO_LIMITS.strokeW), 2), color: sc };
  }
  if (Array.isArray(raw.shadows)) {
    const shadows: TypoShadow[] = [];
    for (const s of raw.shadows.slice(0, TYPO_LIMITS.maxShadows)) {
      if (!isObj(s)) continue;
      const x = num(s.x), y = num(s.y), blur = num(s.blur), op = num(s.opacity), sc = color(s.color, isColor);
      if (x === undefined || y === undefined || !sc) continue;
      shadows.push({
        x: round(clampTo(x, TYPO_LIMITS.shadowOffset), 1), y: round(clampTo(y, TYPO_LIMITS.shadowOffset), 1),
        blur: round(clampTo(blur ?? 0, TYPO_LIMITS.shadowBlur), 1), color: sc,
        // El porcentaje se guarda tal cual (entero 0-100): el 1 % es 1 %, no se sube a un mínimo.
        opacity: Math.round(clampTo(op ?? 100, TYPO_LIMITS.opacity)),
      });
    }
    if (shadows.length) out.shadows = shadows;
  }
  const deco = normalizeDeco(raw.deco, isColor);
  if (deco) out.deco = deco;
  const dh = normalizeDeco(raw.decoHover, isColor);
  if (dh) out.decoHover = dh;
  if (Array.isArray(raw.inherit)) {
    const inh = Array.from(new Set(raw.inherit.filter((k): k is InheritKey => (INHERIT_KEYS as readonly unknown[]).includes(k))));
    if (inh.length) {
      out.inherit = inh;
      // Heredar y fijar un valor propio a la vez no tiene sentido: manda lo heredado (así inspector, saneado y CSS coinciden)
      for (const k of inh) if (k !== "family") delete (out as Record<string, unknown>)[k];
    }
  }
  if (Array.isArray(raw.hideBr)) {
    const d = DEVICES.filter((x) => (raw.hideBr as unknown[]).includes(x));
    if (d.length) out.hideBr = d;
  }
  if (raw.keepBr === true) out.keepBr = true;
  for (const d of ["tablet", "mobile"] as const) {
    const src = raw[d];
    if (isObj(src)) {
      const set = normalizeDeviceSet(src);
      if (Object.keys(set).length) out[d] = set;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function normalizeTypo(raw: unknown, h: TypoHelpers): BlockTypo | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockTypo = {};
  for (const t of TYPO_TARGETS) {
    const s = normalizeStyle(raw[t], h.isColor);
    // Cada separación solo tiene sentido en su destino: entre párrafos en el texto, entre elementos en las listas
    if (s) {
      for (const x of [s, s.tablet, s.mobile]) {
        if (t !== "body") delete x?.paragraphGap;
        if (t !== "list") delete x?.itemGap;
        if (!SPACED_TARGETS.has(t)) { delete x?.spaceBefore; delete x?.spaceAfter; }
      }
      for (const d of ["tablet", "mobile"] as const) if (s[d] && !Object.keys(s[d]!).length) delete s[d];
    }
    if (s && Object.keys(s).length) out[t] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

// ─── CSS ─────────────────────────────────────────────────────────────────────

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const BODY = "p,li,blockquote,dt,dd,figcaption";
/** Disparadores de los componentes: pregunta de un FAQ/acordeón (`summary`) y pestañas (`data-typo-trigger`). No son títulos ni párrafos, por eso el resto de destinos no los alcanzaba. */
const TRIGGERS = "summary,[data-typo-trigger]";
export const TYPO_TRIGGER_SELECTOR = `:is(${TRIGGERS})`;
/** Antetítulos: la parte `eyebrow` del bloque o de un elemento. `:where` deja que los ajustes de esa parte concreta sigan mandando. */
const EYEBROW = `:where([data-part="eyebrow"],[data-part$=".eyebrow"])`;
const TARGET_SEL: Record<TypoTarget, string> = {
  all: `:is(${HEADINGS},${BODY},${TRIGGERS})`,
  trigger: TYPO_TRIGGER_SELECTOR,
  title: `:is(${HEADINGS})`,
  body: `:is(${BODY})`,
  link: `:is(${HEADINGS},${BODY}) a`,
  list: ":is(ul,ol,li)",
  eyebrow: `:is(p,span,div,${HEADINGS})${EYEBROW}`,
};
/** A qué elementos se les pone el espacio de cada destino (el de párrafo no toca los antetítulos). */
const SPACE_SEL: Partial<Record<TypoTarget, string>> = {
  title: TARGET_SEL.title,
  body: `p:where(:not([data-part$="eyebrow"]))`,
  list: ":is(ul,ol)",
  eyebrow: TARGET_SEL.eyebrow,
};
function spaceRules(root: string, target: TypoTarget, s: TypoDeviceSet): string {
  const sel = SPACE_SEL[target];
  let decls = "";
  if (s.spaceBefore) decls += `margin-top:${s.spaceBefore.v}${s.spaceBefore.u}!important;`;
  if (s.spaceAfter) decls += `margin-bottom:${s.spaceAfter.v}${s.spaceAfter.u}!important;`;
  let css = sel && decls ? `${root} ${sel}{${decls}}` : "";
  if (s.itemGap) css += `${root} li+li{margin-top:${s.itemGap.v}${s.itemGap.u}!important}${root} li:has(+li){margin-bottom:0!important}`;
  return css;
}
const INHERIT_CSS: Record<InheritKey, string> = {
  fontSize: "font-size", weight: "font-weight", lineHeight: "line-height", letterSpacing: "letter-spacing", wordSpacing: "word-spacing",
  color: "color", transform: "text-transform", fontStyle: "font-style", deco: "text-decoration", family: "font-family",
};

const px = (n: number) => `${round(n)}px`;
const rem = (n: number) => `${round(n / 16, 5)}rem`;

/** Tamaño de letra en CSS. El fluido es `clamp(mín, base + pendiente·ancho, máx)`: mín en `from` px de pantalla, máx en `to` px. */
export function sizeCss(s: TypoSize): string {
  if (!("min" in s)) return `${s.v}${s.u}`;
  const slope = (s.max - s.min) / (s.to - s.from);
  const base = s.min - slope * s.from;
  return `clamp(${rem(s.min)},calc(${rem(base)} + ${round(slope * 100, 4)}vw),${rem(s.max)})`;
}
export const lineCss = (l: { v: number; u: LineUnit }) => (l.u === "n" ? `${l.v}` : `${l.v}${l.u}`);

function decoCss(d: TypoDecoration): string {
  if (d.line === "none") return "text-decoration:none!important;";
  let css = `text-decoration-line:${d.line}!important;`;
  if (d.style) css += `text-decoration-style:${d.style}!important;`;
  const c = d.color ? colorCss(d.color) : null;
  if (c) css += `text-decoration-color:${c}!important;`;
  if (d.thickness !== undefined) css += `text-decoration-thickness:${d.thickness}px!important;`;
  if (d.offset !== undefined) css += `text-underline-offset:${d.offset}px!important;`;
  return css;
}

function shadowColor(s: TypoShadow): string | null {
  const c = colorCss(s.color);
  if (!c) return null;
  if (s.opacity >= 100) return c;
  return HEX.test(s.color) ? `rgb(${[1, 3, 5].map((i) => parseInt(s.color.slice(i, i + 2), 16)).join(" ")} / ${s.opacity}%)` : `color-mix(in srgb,${c} ${s.opacity}%,transparent)`;
}

/** Declaraciones de lo que cambia con el dispositivo. */
function deviceDecls(s: TypoDeviceSet, inherited: ReadonlySet<string>): string {
  let css = "";
  if (s.fontSize && !inherited.has("fontSize")) css += `font-size:${sizeCss(s.fontSize)}!important;`;
  if (s.weight !== undefined && !inherited.has("weight")) css += `font-weight:${s.weight}!important;`;
  if (s.lineHeight && !inherited.has("lineHeight")) css += `line-height:${lineCss(s.lineHeight)}!important;`;
  if (s.letterSpacing && !inherited.has("letterSpacing")) css += `letter-spacing:${s.letterSpacing.v}${s.letterSpacing.u}!important;`;
  if (s.wordSpacing && !inherited.has("wordSpacing")) css += `word-spacing:${s.wordSpacing.v}${s.wordSpacing.u}!important;`;
  if (s.maxWidth) {
    css += `max-width:${s.maxWidth.v}${s.maxWidth.u}!important;`;
    if (s.boxAlign) css += `margin-left:${s.boxAlign === "left" ? "0" : "auto"}!important;margin-right:${s.boxAlign === "right" ? "0" : "auto"}!important;`;
  }
  if (s.wrap === "nowrap") css += "white-space:nowrap!important;";
  else if (s.wrap === "wrap") css += "white-space:normal!important;text-wrap:wrap!important;";
  else if (s.wrap) css += `white-space:normal!important;text-wrap:${s.wrap}!important;`;
  if (s.hyphens) css += `-webkit-hyphens:${s.hyphens}!important;hyphens:${s.hyphens}!important;`;
  return css;
}

function baseDecls(s: TypoStyle): string {
  const inherited = new Set<string>(s.inherit ?? []);
  let css = deviceDecls(s, inherited);
  const c = s.color ? colorCss(s.color) : null;
  if (c) css += `color:${c}!important;`;
  if (s.transform) css += `text-transform:${s.transform}!important;`;
  if (s.fontStyle) css += `font-style:${s.fontStyle}!important;`;
  if (s.deco && !inherited.has("deco")) css += decoCss(s.deco);
  if (s.gradient) {
    const stops = [s.gradient.from, s.gradient.mid, s.gradient.to].filter((x): x is string => !!x).map(colorCss);
    if (stops.every((x) => x)) {
      css += `background-image:linear-gradient(${s.gradient.angle}deg,${stops.join(",")})!important;-webkit-background-clip:text!important;background-clip:text!important;-webkit-text-fill-color:transparent!important;color:transparent!important;-webkit-box-decoration-break:clone;box-decoration-break:clone;`;
    }
  }
  if (s.stroke) {
    const sc = colorCss(s.stroke.color);
    if (sc) css += `-webkit-text-stroke:${s.stroke.w}px ${sc}!important;paint-order:stroke fill!important;`;
  }
  if (s.shadows?.length) {
    const list = s.shadows.map((x) => { const sc = shadowColor(x); return sc ? `${x.x}px ${x.y}px ${x.blur}px ${sc}` : null; });
    if (list.every((x) => x)) css += `text-shadow:${list.join(",")}!important;`;
  }
  for (const k of s.inherit ?? []) css += `${INHERIT_CSS[k]}:inherit!important;`;
  return css;
}

/** Separación entre dos párrafos seguidos: sustituye a los márgenes del componente solo entre ellos (no antes del primero ni tras el último). */
const gapRules = (root: string, s: TypoDeviceSet) =>
  s.paragraphGap ? `${root} p+p{margin-top:${s.paragraphGap.v}${s.paragraphGap.u}!important}${root} p:has(+p){margin-bottom:0!important}` : "";

/**
 * Textos de párrafo cuyos saltos escritos se pueden respetar. Quedan fuera los contenedores de texto con formato (allí los saltos del
 * código no son del texto). `:not(#_)` solo sube la especificidad para que «Ajuste de línea» no vuelva a juntar las líneas.
 */
const KEEP_BR_SEL = `:where(p,li,blockquote,dt,dd,figcaption,.whitespace-pre-line):not(#_):not([class*=":decoration-primary"] *,[data-carousel-free] *)`;

/** Hoja de estilos de la tipografía de un bloque; `""` si no tiene `typo`. Se acota a `[data-qr="id"]` y gana a los estilos de los componentes. */
export function typoCss(block: { id: string; typo?: BlockTypo }): string {
  const t = block.typo;
  if (!t || !/^[a-z0-9-]{1,40}$/i.test(block.id)) return "";
  const root = `[data-qr="${block.id}"]`;
  const keep = t.all?.keepBr ? `${root} ${KEEP_BR_SEL}` : "";
  let css = keep ? `${keep}{white-space:pre-line!important}` : "";
  for (const target of TYPO_TARGETS) {
    const s = t[target];
    if (!s) continue;
    const sel = `${root} ${TARGET_SEL[target]}`;
    const base = baseDecls(s);
    if (base) css += `${sel}{${base}}`;
    css += spaceRules(root, target, s) + gapRules(root, s);
    // Subrayado de enlaces: lo que no se pide al pasar el ratón se mantiene (un enlace sin subrayado no lo recupera al pasar)
    const hover = s.decoHover ?? (target === "link" && s.deco?.line === "none" ? s.deco : undefined);
    if (hover) css += `${sel}:is(:hover,:focus-visible){${decoCss(hover)}}`;
    for (const d of DEVICES) {
      let dev = "";
      if (d !== "desktop") dev += deviceDecls(s[d] ?? {}, new Set<string>(s.inherit ?? []));
      let hide = s.hideBr?.includes(d) ? `${root} ${target === "link" ? TARGET_SEL.link : TARGET_SEL[target]} br{display:none!important}` : "";
      // Un salto escrito en un texto simple no es un <br>: se ignora devolviendo el espaciado normal (las palabras no se pegan)
      if (hide && keep && (target === "all" || target === "body" || target === "list" || target === "eyebrow")) hide += `${keep}${target === "all" || target === "body" ? "" : TARGET_SEL[target]}{white-space:normal!important}`;
      const rules = (dev ? `${sel}{${dev}}` : "") + (d !== "desktop" ? spaceRules(root, target, s[d] ?? {}) + gapRules(root, s[d] ?? {}) : "") + hide;
      if (rules) css += `@media ${DEVICE_MEDIA[d]}{${rules}}`;
    }
  }
  return css;
}

// ─── Valor efectivo y edición ────────────────────────────────────────────────

/** Lo que `typo` fija para un destino en un dispositivo: el ajuste base más lo propio de tableta/móvil. (No incluye lo predeterminado del componente.) */
export function resolveTypo(typo: BlockTypo | undefined, target: TypoTarget, device: Device): TypoStyle {
  const s = typo?.[target];
  if (!s) return {};
  const { tablet: _t, mobile: _m, ...base } = s;
  return device === "desktop" ? base : { ...base, ...(s[device] ?? {}) };
}

/** Texto legible de un tamaño, un interlineado, etc. (para mostrar el valor efectivo). */
export function describeLen(v: { v: number; u: string } | undefined): string {
  return v ? `${v.v}${v.u === "n" ? "" : v.u}` : "";
}
export const describeSize = (s: TypoSize | undefined): string => (!s ? "" : "min" in s ? `${s.min}–${s.max} px (${s.from}–${s.to} px de pantalla)` : `${s.v}${s.u}`);

const DEVICE_KEYS: ReadonlySet<string> = new Set(["fontSize", "weight", "lineHeight", "letterSpacing", "wordSpacing", "maxWidth", "boxAlign", "wrap", "hyphens", "paragraphGap", "spaceBefore", "spaceAfter", "itemGap"]);
/** ¿Esa propiedad admite un valor propio por dispositivo? */
export const isDeviceKey = (k: string): boolean => DEVICE_KEYS.has(k);

/**
 * Cambia una propiedad de un destino. `device` "desktop" = ajuste base; tableta y móvil solo admiten las propiedades de `TypoDeviceSet`.
 * `undefined` la quita. Devuelve el `typo` ya saneado (`undefined` si no queda nada).
 */
export function setTypoProp(typo: BlockTypo | undefined, target: TypoTarget, device: Device, key: string, value: unknown, h: TypoHelpers): BlockTypo | undefined {
  const cur: Record<string, unknown> = { ...((typo?.[target] as Record<string, unknown> | undefined) ?? {}) };
  if (device === "desktop") {
    if (value === undefined) delete cur[key]; else cur[key] = value;
    if (key === "maxWidth" && value === undefined) delete cur.boxAlign;
  } else {
    if (!isDeviceKey(key)) return normalizeTypo(typo, h);
    const dev: Record<string, unknown> = { ...((cur[device] as Record<string, unknown> | undefined) ?? {}) };
    if (value === undefined) delete dev[key]; else dev[key] = value;
    if (Object.keys(dev).length) cur[device] = dev; else delete cur[device];
  }
  return normalizeTypo({ ...(typo ?? {}), [target]: cur }, h);
}
