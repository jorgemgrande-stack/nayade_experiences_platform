/**
 * Elephant Studio ES-045: botones y grupos de botones de precisión. Propiedad OPCIONAL `bx` dentro de los datos del propio bloque
 * `button` y `button_group` (sin clave nueva del registro, sin migración): sin ella el botón se ve exactamente como siempre.
 *
 * Por dispositivo: dimensiones (ancho/alto/mín/máx, con unidad o ajustado al contenido), relleno por lado, radio (píldora o por esquina),
 * borde por lado, tipografía propia, alineación del contenido e icono (tamaño, separación, lado). En un grupo: separación exacta,
 * orientación, ancho igual, distribución y envoltura. Sin dispositivo: estados hover / activo / foco / deshabilitado.
 *
 * El CSS sale solo de listas cerradas y números acotados (nunca texto libre), con `!important` y selectores acotados al bloque.
 */
import { DEVICES, type Device } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";
import { dimCss, normalizeDim, type Dim } from "./boxModel";
import { isObj, lenCss, num, oneOf, type Len } from "./lengths";
import { sanitizeSvg } from "./svgSafe";

export const BX_PAD_UNITS = ["px", "rem", "em"] as const;
export const BX_RADIUS_UNITS = ["px", "rem", "%"] as const;
export type BxUnit = "px" | "rem" | "em" | "%";
const RANGE: Record<BxUnit, number> = { px: 200, rem: 12.5, em: 12.5, "%": 50 };

export const BX_SIDES = ["t", "r", "b", "l"] as const;
export type BxSide = (typeof BX_SIDES)[number];
export const BX_CORNERS = ["tl", "tr", "br", "bl"] as const;
export type BxCorner = (typeof BX_CORNERS)[number];
export const BX_BORDER_STYLES = ["solid", "dashed", "dotted", "double"] as const;
export const BX_CONTENT_ALIGN = ["start", "center", "end", "space-between"] as const;
export const BX_ICON_SIDES = ["before", "after"] as const;
/** Posición real del icono respecto al texto: antes, después, encima o debajo. */
export const BX_ICON_PLACES = ["before", "after", "top", "bottom"] as const;
export type BxIconPlace = (typeof BX_ICON_PLACES)[number];
/** Estados en los que el botón puede cambiar de dibujo. */
export const BX_ICON_STATES = ["hover", "active"] as const;
export const BX_DIRS = ["row", "column"] as const;
export const BX_DISTRIBUTE = ["start", "center", "end", "space-between", "space-around", "space-evenly"] as const;
export const BX_CROSS = ["start", "center", "end", "stretch", "baseline"] as const;
export const BX_TRANSFORMS = ["none", "uppercase", "lowercase", "capitalize"] as const;
export const BX_DECORATIONS = ["none", "underline", "line-through"] as const;
export const BX_GRADIENT_KINDS = ["linear", "radial"] as const;
export const BX_WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export const BX_SHADOWS = ["none", "s", "m", "l"] as const;
export const BX_STATES = ["hover", "active", "focus", "disabled"] as const;
export type BxState = (typeof BX_STATES)[number];
export const BX_TOKENS = ["primary", "secondary", "accent", "foreground", "muted-foreground", "background"] as const;
export const BX_MIN_TOUCH = 44;

const HEX = /^#[0-9a-f]{6}$/i;
const ICON_RE = /^[a-z0-9-]{1,40}$/;

export interface BxBorder { w?: Partial<Record<BxSide, number>>; style?: (typeof BX_BORDER_STYLES)[number]; color?: string }
export interface BxRadius { pill?: true; all?: Len; corners?: Partial<Record<BxCorner, Len>> }
/** Relleno propio del botón: color liso y/o degradado de 2 a 4 paradas. */
export interface BxGradient { kind: (typeof BX_GRADIENT_KINDS)[number]; angle?: number; stops: Array<{ c: string; at: number }> }
export interface BxFill { color?: string; gradient?: BxGradient }
/** Sombra base: una de la lista o exacta (desplazamiento, desenfoque, extensión, color y opacidad). */
export interface BxShadow { preset?: (typeof BX_SHADOWS)[number]; x?: number; y?: number; blur?: number; spread?: number; color?: string; alpha?: number }
export interface BxSpec {
  fill?: BxFill;
  shadow?: BxShadow;
  lineHeight?: number; transform?: (typeof BX_TRANSFORMS)[number]; decoration?: (typeof BX_DECORATIONS)[number];
  /** Posición libre del botón dentro de un grupo: orden (-20..20) y alineación propia */
  order?: number; self?: (typeof BX_CROSS)[number];
  w?: Dim; h?: Dim; minW?: Dim; maxW?: Dim; minH?: Dim; maxH?: Dim;
  pad?: Partial<Record<BxSide, Len>>;
  radius?: BxRadius;
  border?: BxBorder;
  fontSize?: Len; weight?: number; tracking?: number;
  align?: (typeof BX_CONTENT_ALIGN)[number];
  /** `place` es la posición REAL del icono. `side` es el valor heredado (se pinta igual que siempre: «after» invierte la fila). */
  icon?: { place?: BxIconPlace; side?: (typeof BX_ICON_SIDES)[number]; size?: number; gap?: number };
  /** Solo en grupos */
  group?: { gapX?: Len; gapY?: Len; dir?: (typeof BX_DIRS)[number]; equal?: true; distribute?: (typeof BX_DISTRIBUTE)[number]; alignItems?: (typeof BX_CROSS)[number]; wrap?: boolean };
}
export interface BxState_ { bg?: string; color?: string; border?: string; shadow?: (typeof BX_SHADOWS)[number]; opacity?: number; scale?: number; outline?: number; outlineOffset?: number; /** Otro icono de la lista en este estado (solo «hover» y «active») */ icon?: string; /** Otro icono vectorial propio en este estado (saneado) */ svg?: string }
export interface ButtonPrecision {
  /** Clave del icono (misma lista que los bloques de icono) */
  icon?: string;
  /** Icono vectorial propio, ya reconstruido por la lista blanca de `svgSafe`; sustituye al de la lista */
  svg?: string;
  /** Botón sin acción (aria-disabled), para mostrar el estado «deshabilitado» */
  disabled?: true;
  devices?: Partial<Record<Device, BxSpec>>;
  states?: Partial<Record<BxState, BxState_>>;
}

/** Medida acotada por unidad; los negativos no existen. */
function lenIn(raw: unknown, units: readonly BxUnit[]): Len | undefined {
  if (!isObj(raw)) return undefined;
  const u = oneOf(units as readonly string[], raw.u) as BxUnit | undefined;
  const v = u ? num(raw.v, 0, RANGE[u]) : undefined;
  return u && v !== undefined ? ({ v, u } as Len) : undefined;
}
const color = (v: unknown): string | undefined => (typeof v === "string" && (HEX.test(v) ? true : (BX_TOKENS as readonly string[]).includes(v)) ? (HEX.test(v) ? v.toLowerCase() : v) : undefined);
const colorCss = (c: string) => (HEX.test(c) ? c : `var(--${c})`);

function normSpec(raw: unknown): BxSpec | undefined {
  if (!isObj(raw)) return undefined;
  const s: BxSpec = {};
  for (const k of ["w", "h", "minW", "maxW", "minH", "maxH"] as const) {
    const d = normalizeDim(raw[k]);
    if (d && !(d.kind === "kw" && d.kw === "auto" && k !== "w" && k !== "h")) s[k] = d;
  }
  if (isObj(raw.pad)) {
    const pad: BxSpec["pad"] = {};
    for (const side of BX_SIDES) { const l = lenIn(raw.pad[side], BX_PAD_UNITS); if (l) pad[side] = l; }
    if (Object.keys(pad).length) s.pad = pad;
  }
  if (isObj(raw.radius)) {
    const r: BxRadius = {};
    if (raw.radius.pill === true) r.pill = true;
    const all = lenIn(raw.radius.all, BX_RADIUS_UNITS);
    if (all) r.all = all;
    if (isObj(raw.radius.corners)) {
      const corners: NonNullable<BxRadius["corners"]> = {};
      for (const c of BX_CORNERS) { const l = lenIn(raw.radius.corners[c], BX_RADIUS_UNITS); if (l) corners[c] = l; }
      if (Object.keys(corners).length) r.corners = corners;
    }
    if (Object.keys(r).length) s.radius = r;
  }
  if (isObj(raw.border)) {
    const b: BxBorder = {};
    if (isObj(raw.border.w)) {
      const w: NonNullable<BxBorder["w"]> = {};
      for (const side of BX_SIDES) { const n = num(raw.border.w[side], 0, 20, 1); if (n !== undefined) w[side] = n; }
      if (Object.keys(w).length) b.w = w;
    }
    const st = oneOf(BX_BORDER_STYLES, raw.border.style);
    if (st) b.style = st;
    const c = color(raw.border.color);
    if (c) b.color = c;
    if (Object.keys(b).length) s.border = b;
  }
  const fs = lenIn(raw.fontSize, ["px", "rem"]);
  if (fs && fs.v > 0 && fs.v <= (fs.u === "px" ? 120 : 7.5)) s.fontSize = fs;
  // Grosor preciso (p. ej. 650), como en el texto: cualquier entero de 100 a 900 (BX_WEIGHTS son solo las sugerencias)
  if (typeof raw.weight === "number" && Number.isFinite(raw.weight) && raw.weight >= 100 && raw.weight <= 900) s.weight = Math.round(raw.weight);
  const tr = num(raw.tracking, -0.1, 0.5, 3);
  if (tr !== undefined) s.tracking = tr;
  const align = oneOf(BX_CONTENT_ALIGN, raw.align);
  if (align) s.align = align;
  if (isObj(raw.fill)) {
    const f: BxFill = {};
    const fc = color(raw.fill.color); if (fc) f.color = fc;
    if (isObj(raw.fill.gradient) && Array.isArray(raw.fill.gradient.stops)) {
      const kind = oneOf(BX_GRADIENT_KINDS, raw.fill.gradient.kind);
      const stops = raw.fill.gradient.stops.slice(0, 4).map((x: unknown) => {
        if (!isObj(x)) return undefined;
        const c = color(x.c); const at = num(x.at, 0, 100, 1);
        return c && at !== undefined ? { c, at } : undefined;
      }).filter((x: { c: string; at: number } | undefined): x is { c: string; at: number } => !!x);
      if (kind && stops.length >= 2) {
        const g: BxGradient = { kind, stops };
        const ang = num(raw.fill.gradient.angle, 0, 360, 0); if (ang !== undefined && kind === "linear") g.angle = ang;
        f.gradient = g;
      }
    }
    if (Object.keys(f).length) s.fill = f;
  }
  if (isObj(raw.shadow)) {
    const sh: BxShadow = {};
    const p = oneOf(BX_SHADOWS, raw.shadow.preset); if (p) sh.preset = p;
    const x = num(raw.shadow.x, -100, 100, 1); if (x !== undefined) sh.x = x;
    const y = num(raw.shadow.y, -100, 100, 1); if (y !== undefined) sh.y = y;
    const bl = num(raw.shadow.blur, 0, 200, 1); if (bl !== undefined) sh.blur = bl;
    const sp = num(raw.shadow.spread, -100, 100, 1); if (sp !== undefined) sh.spread = sp;
    const sc = color(raw.shadow.color); if (sc) sh.color = sc;
    const al = num(raw.shadow.alpha, 0, 1, 2); if (al !== undefined) sh.alpha = al;
    if (Object.keys(sh).length) s.shadow = sh;
  }
  const lh = num(raw.lineHeight, 0.8, 3, 2); if (lh !== undefined) s.lineHeight = lh;
  const tf = oneOf(BX_TRANSFORMS, raw.transform); if (tf) s.transform = tf;
  const dc = oneOf(BX_DECORATIONS, raw.decoration); if (dc) s.decoration = dc;
  const ord = num(raw.order, -20, 20, 0); if (ord !== undefined && ord !== 0) s.order = ord;
  const sf = oneOf(BX_CROSS, raw.self); if (sf) s.self = sf;
  if (isObj(raw.icon)) {
    const i: NonNullable<BxSpec["icon"]> = {};
    const place = oneOf(BX_ICON_PLACES, raw.icon.place);
    if (place) i.place = place;
    const side = oneOf(BX_ICON_SIDES, raw.icon.side);
    // Con posición real elegida, el valor heredado sobra
    if (side && !place) i.side = side;
    const size = num(raw.icon.size, 8, 64, 1);
    if (size !== undefined) i.size = size;
    const gap = num(raw.icon.gap, 0, 64, 1);
    if (gap !== undefined) i.gap = gap;
    if (Object.keys(i).length) s.icon = i;
  }
  if (isObj(raw.group)) {
    const g: NonNullable<BxSpec["group"]> = {};
    const gx = lenIn(raw.group.gapX, BX_PAD_UNITS);
    const gy = lenIn(raw.group.gapY, BX_PAD_UNITS);
    if (gx) g.gapX = gx;
    if (gy) g.gapY = gy;
    const dir = oneOf(BX_DIRS, raw.group.dir);
    if (dir) g.dir = dir;
    if (raw.group.equal === true) g.equal = true;
    const dist = oneOf(BX_DISTRIBUTE, raw.group.distribute);
    if (dist) g.distribute = dist;
    const ai = oneOf(BX_CROSS, raw.group.alignItems);
    if (ai) g.alignItems = ai;
    if (typeof raw.group.wrap === "boolean") g.wrap = raw.group.wrap;
    if (Object.keys(g).length) s.group = g;
  }
  return Object.keys(s).length ? s : undefined;
}

function normState(raw: unknown, state: BxState): BxState_ | undefined {
  if (!isObj(raw)) return undefined;
  const o: BxState_ = {};
  const bg = color(raw.bg); if (bg) o.bg = bg;
  const c = color(raw.color); if (c) o.color = c;
  const b = color(raw.border); if (b) o.border = b;
  const sh = oneOf(BX_SHADOWS, raw.shadow); if (sh) o.shadow = sh;
  const op = num(raw.opacity, 0, 1, 2); if (op !== undefined) o.opacity = op;
  const sc = num(raw.scale, 0.9, 1.1, 2); if (sc !== undefined) o.scale = sc;
  if ((BX_ICON_STATES as readonly string[]).includes(state)) {
    if (typeof raw.icon === "string" && ICON_RE.test(raw.icon)) o.icon = raw.icon;
    if (typeof raw.svg === "string" && raw.svg.trim()) {
      const r = sanitizeSvg(raw.svg);
      if (r.ok) o.svg = r.svg;
    }
  }
  if (state === "focus") {
    const ow = num(raw.outline, 0, 8, 1); if (ow !== undefined) o.outline = ow;
    const oo = num(raw.outlineOffset, 0, 8, 1); if (oo !== undefined) o.outlineOffset = oo;
  }
  return Object.keys(o).length ? o : undefined;
}

/** Datos saneados, o `undefined` si no queda nada propio. */
export function normalizeButtonPrecision(raw: unknown): ButtonPrecision | undefined {
  if (!isObj(raw)) return undefined;
  const out: ButtonPrecision = {};
  if (typeof raw.icon === "string" && ICON_RE.test(raw.icon)) out.icon = raw.icon;
  if (typeof raw.svg === "string" && raw.svg.trim()) {
    const r = sanitizeSvg(raw.svg);
    if (r.ok) out.svg = r.svg;
  }
  if (raw.disabled === true) out.disabled = true;
  if (isObj(raw.devices)) {
    const devices: NonNullable<ButtonPrecision["devices"]> = {};
    for (const d of DEVICES) { const s = normSpec(raw.devices[d]); if (s) devices[d] = s; }
    if (Object.keys(devices).length) out.devices = devices;
  }
  if (isObj(raw.states)) {
    const states: NonNullable<ButtonPrecision["states"]> = {};
    for (const st of BX_STATES) { const s = normState(raw.states[st], st); if (s) states[st] = s; }
    if (Object.keys(states).length) out.states = states;
  }
  return Object.keys(out).length ? out : undefined;
}

const SHADOW_CSS: Record<(typeof BX_SHADOWS)[number], string> = { none: "none", s: "0 1px 3px rgba(0,0,0,.18)", m: "0 4px 12px rgba(0,0,0,.2)", l: "0 10px 28px rgba(0,0,0,.28)" };
const JUSTIFY_CSS: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", "space-between": "space-between", "space-around": "space-around", "space-evenly": "space-evenly", stretch: "stretch", baseline: "baseline" };
const rgba = (c: string, a: number): string => {
  if (!HEX.test(c)) return `color-mix(in srgb, var(--${c}) ${Math.round(a * 100)}%, transparent)`;
  const n = parseInt(c.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
export function bxShadowCss(s: BxShadow): string {
  const custom = s.x !== undefined || s.y !== undefined || s.blur !== undefined || s.spread !== undefined || s.color !== undefined || s.alpha !== undefined;
  if (!custom) return s.preset ? SHADOW_CSS[s.preset] : "";
  return `${s.x ?? 0}px ${s.y ?? 4}px ${s.blur ?? 12}px ${s.spread ?? 0}px ${rgba(s.color ?? "#000000", s.alpha ?? 0.25)}`;
}
export function bxGradientCss(g: BxGradient): string {
  const stops = g.stops.map((x) => `${colorCss(x.c)} ${x.at}%`).join(",");
  return g.kind === "radial" ? `radial-gradient(circle,${stops})` : `linear-gradient(${g.angle ?? 180}deg,${stops})`;
}
const imp = (a: string[]) => a.map((x) => `${x}!important`).join(";");

function specDecl(s: BxSpec, sel: { btn: string; grp: string; icon: string }): string {
  const btn: string[] = [];
  const map: Array<[string, Dim | undefined]> = [["width", s.w], ["height", s.h], ["min-width", s.minW], ["max-width", s.maxW], ["min-height", s.minH], ["max-height", s.maxH]];
  for (const [p, v] of map) if (v) btn.push(`${p}:${dimCss(v)}`);
  if (s.pad) for (const side of BX_SIDES) { const l = s.pad[side]; if (l) btn.push(`padding-${{ t: "top", r: "right", b: "bottom", l: "left" }[side]}:${lenCss(l)}`); }
  if (s.radius?.pill) btn.push("border-radius:9999px");
  else if (s.radius?.all) btn.push(`border-radius:${lenCss(s.radius.all)}`);
  if (s.radius?.corners && !s.radius.pill) for (const c of BX_CORNERS) { const l = s.radius.corners[c]; if (l) btn.push(`border-${{ tl: "top-left", tr: "top-right", br: "bottom-right", bl: "bottom-left" }[c]}-radius:${lenCss(l)}`); }
  if (s.border) {
    for (const side of BX_SIDES) { const w = s.border.w?.[side]; if (w !== undefined) btn.push(`border-${{ t: "top", r: "right", b: "bottom", l: "left" }[side]}-width:${w}px`); }
    if (s.border.style || s.border.w) btn.push(`border-style:${s.border.style ?? "solid"}`);
    if (s.border.color) btn.push(`border-color:${colorCss(s.border.color)}`);
  }
  if (s.fontSize) btn.push(`font-size:${lenCss(s.fontSize)}`);
  if (s.weight) btn.push(`font-weight:${s.weight}`);
  if (s.tracking !== undefined) btn.push(`letter-spacing:${s.tracking}em`);
  if (s.lineHeight !== undefined) btn.push(`line-height:${s.lineHeight}`);
  if (s.transform) btn.push(`text-transform:${s.transform}`);
  if (s.decoration) btn.push(`text-decoration-line:${s.decoration}`);
  if (s.fill?.color) btn.push(`background-color:${colorCss(s.fill.color)}`);
  if (s.fill?.gradient) btn.push(`background-image:${bxGradientCss(s.fill.gradient)}`);
  if (s.shadow) { const sh = bxShadowCss(s.shadow); if (sh) btn.push(`box-shadow:${sh}`); }
  if (s.order !== undefined) btn.push(`order:${s.order}`);
  if (s.self) btn.push(`align-self:${JUSTIFY_CSS[s.self]}`);
  if (s.align || s.icon) btn.push("display:inline-flex", "align-items:center", `justify-content:${JUSTIFY_CSS[s.align ?? "center"]}`);
  if (s.icon?.gap !== undefined) btn.push(`gap:${s.icon.gap}px`);
  if (s.icon?.place) {
    const stacked = s.icon.place === "top" || s.icon.place === "bottom";
    btn.push(`flex-direction:${stacked ? "column" : "row"}`);
    // Con el icono encima o debajo, el botón crece lo que haga falta
    if (stacked && !s.h) btn.push("height:auto");
  }
  else if (s.icon?.side) btn.push(`flex-direction:${s.icon.side === "after" ? "row-reverse" : "row"}`);
  let css = btn.length ? `${sel.btn}{${imp(btn)}}` : "";
  if (s.icon?.place) css += `${sel.icon}{${imp([`order:${s.icon.place === "before" || s.icon.place === "top" ? -1 : 0}`])}}`;
  if (s.icon?.size !== undefined) css += `${sel.icon}{${imp([`width:${s.icon.size}px`, `height:${s.icon.size}px`, "flex:none"])}}`;
  if (s.group) {
    const g: string[] = [];
    if (s.group.dir) g.push("display:flex", `flex-direction:${s.group.dir}`);
    if (s.group.wrap !== undefined) g.push(`flex-wrap:${s.group.wrap ? "wrap" : "nowrap"}`);
    if (s.group.gapX) g.push(`column-gap:${lenCss(s.group.gapX)}`);
    if (s.group.gapY) g.push(`row-gap:${lenCss(s.group.gapY)}`);
    if (s.group.distribute) g.push(`justify-content:${JUSTIFY_CSS[s.group.distribute]}`);
    if (s.group.alignItems) g.push(`align-items:${JUSTIFY_CSS[s.group.alignItems]}`);
    else if (s.group.equal) g.push(...(s.group.dir === "column" ? ["align-items:stretch"] : []));
    if (g.length && sel.grp) css += `${sel.grp}{${imp(g)}}`;
    if (s.group.equal) css += `${sel.btn}{${imp(s.group.dir === "column" ? ["width:100%"] : ["flex:1 1 0", "min-width:0", "justify-content:center"])}}`;
  }
  return css;
}

function stateDecl(s: BxState_): string {
  const d: string[] = [];
  if (s.bg) d.push(`background-color:${colorCss(s.bg)}`);
  if (s.color) d.push(`color:${colorCss(s.color)}`);
  if (s.border) d.push(`border-color:${colorCss(s.border)}`);
  if (s.shadow) d.push(`box-shadow:${SHADOW_CSS[s.shadow]}`);
  if (s.opacity !== undefined) d.push(`opacity:${s.opacity}`);
  if (s.scale !== undefined) d.push(`transform:scale(${s.scale})`);
  if (s.outline !== undefined) d.push(`outline:${s.outline}px solid ${s.border ? colorCss(s.border) : "currentColor"}`);
  if (s.outlineOffset !== undefined) d.push(`outline-offset:${s.outlineOffset}px`);
  return d.length ? `{${imp(d)}}` : "";
}

const SAFE_ID = /^[a-z0-9_-]{1,64}$/i;
/** Selector de TODOS los botones de un bloque (cualquier componente): el módulo botón, los botones de la interfaz y los enlaces de acción. */
export const BX_ANY_BUTTON = '[data-bx-btn],[data-slot="button"],.studio-cta,button[type="submit"]';
type BxHost = { type: string; data?: unknown; bx?: unknown };
const itemBxList = (b: BxHost): unknown[] => (b.type === "button_group" && Array.isArray((b.data as { items?: unknown[] } | undefined)?.items) ? (b.data as { items: Array<{ bx?: unknown }> }).items.map((i) => i?.bx) : []);
export const hasButtonPrecision = (b: BxHost): boolean =>
  !!b.bx || ((b.type === "button" || b.type === "button_group") && !!(b.data as { bx?: unknown } | undefined)?.bx) || itemBxList(b).some(Boolean);

/** CSS del bloque con `bx` (propio de `button`/`button_group`, por botón de un grupo, o de bloque para cualquier componente); `""` si no lo tiene. Selectores acotados por `data-qr` (lo pone el marco del bloque). */
export function buttonPrecisionCss(b: { id: string; type: string; data?: unknown; bx?: unknown }): string {
  if (!hasButtonPrecision(b) || !SAFE_ID.test(b.id)) return "";
  const root = `[data-qr="${b.id}"]`;
  const own = (b.type === "button" || b.type === "button_group") ? normalizeButtonPrecision((b.data as { bx?: unknown }).bx) : undefined;
  let css = own ? bxRulesCss(own, { btn: `${root} [data-bx-btn]`, grp: `${root} [data-bx-grp]`, icon: `${root} [data-bx-btn] [data-bx-icon]` }) : "";
  const all = normalizeButtonPrecision(b.bx);
  if (all) {
    const btn = BX_ANY_BUTTON.split(",").map((x) => `${root} ${x}`).join(",");
    css += bxRulesCss(all, { btn: `:is(${btn})`, grp: `${root} [data-bx-grp]`, icon: `${root} [data-bx-icon]` });
  }
  itemBxList(b).forEach((raw, i) => {
    const it = normalizeButtonPrecision(raw);
    if (!it) return;
    const btn = `${root} [data-bx-btn][data-bx-i="${i}"]`;
    css += bxRulesCss(it, { btn, grp: "", icon: `${btn} [data-bx-icon]` });
  });
  return css;
}

/** Estados en los que se ve cada dibujo alternativo: el activo manda sobre el de «cursor encima». */
export const BX_ACTIVE_SELECTOR = ':is(:active,[aria-pressed="true"],[aria-expanded="true"],[aria-selected="true"],[aria-current="page"])';
export const BX_HOVER_SELECTOR = ":is(:hover,:focus-visible)";
/** Cambio de dibujo de los iconos que son elemento propio del botón (`[data-bx-swap]`). */
function iconSwapCss(st: NonNullable<ButtonPrecision["states"]>, btn: string): string {
  const has = (s: BxState_ | undefined) => !!(s?.icon || s?.svg);
  if (!has(st.hover) && !has(st.active)) return "";
  let css = `${btn} [data-bx-swap]{display:none!important}`;
  for (const [state, sel] of [["hover", BX_HOVER_SELECTOR], ["active", BX_ACTIVE_SELECTOR]] as const) {
    if (!has(st[state])) continue;
    const on = `${btn}${sel}:has([data-bx-swap="${state}"])`;
    css += `${on} [data-bx-swap="${state}"]{display:inline-block!important}${on} [data-bx-icon]:not([data-bx-swap="${state}"]){display:none!important}`;
  }
  return css;
}

function bxRulesCss(bx: ButtonPrecision, sel: { btn: string; grp: string; icon: string }): string {
  const btn = sel.btn;
  let css = DEVICES.map((d) => {
    const s = bx.devices?.[d];
    const c = s ? specDecl(s, sel) : "";
    return c ? `@media ${DEVICE_MEDIA[d]}{${c}}` : "";
  }).join("");
  const st = bx.states;
  if (st) {
    const anim = "@media (prefers-reduced-motion:no-preference){" + `${btn}{transition:background-color .15s,color .15s,border-color .15s,box-shadow .15s,opacity .15s,transform .15s}` + "}";
    css += anim;
    css += iconSwapCss(st, btn);
    if (st.hover && stateDecl(st.hover)) css += `@media (hover:hover) and (pointer:fine){${btn}:hover${stateDecl(st.hover)}}`;
    if (st.active && stateDecl(st.active)) css += `${btn}:active${stateDecl(st.active)}`;
    if (st.focus && stateDecl(st.focus)) css += `${btn}:focus-visible${stateDecl(st.focus)}`;
    if (st.disabled && stateDecl(st.disabled)) css += `${btn}:is(:disabled,[aria-disabled="true"])${stateDecl(st.disabled)}`;
  }
  if (bx.disabled) css += `${btn}[aria-disabled="true"]{cursor:not-allowed!important}`;
  return css;
}

/**
 * Lado en el que SE VE el icono. `pseudo`: el de «Botones de este bloque», pintado con ::before/::after (el heredado «after» usaba además
 * fila invertida, así que siempre se veía antes); si no, el elemento propio del botón, que va detrás del texto en el HTML.
 */
export function effectiveIconPlace(icon: BxSpec["icon"], pseudo: boolean): BxIconPlace {
  if (icon?.place) return icon.place;
  if (pseudo) return "before";
  return icon?.side === "after" ? "before" : "after";
}

const toPx = (l: Len | undefined, base = 16): number | undefined => (!l ? undefined : l.u === "px" ? l.v : l.u === "rem" || l.u === "em" ? l.v * base : undefined);
const dimPx = (d: Dim | undefined): number | undefined => (d?.kind === "len" ? toPx(d.len) : undefined);

/** Dispositivos en los que el botón queda por debajo de 44 px (solo cuando se puede calcular con certeza). */
export function touchTargetWarnings(bx: ButtonPrecision | undefined): Array<{ device: Device; axis: "alto" | "ancho"; px: number }> {
  const out: Array<{ device: Device; axis: "alto" | "ancho"; px: number }> = [];
  for (const d of DEVICES) {
    const s = bx?.devices?.[d];
    if (!s) continue;
    const min = dimPx(s.minH) ?? 0;
    let h = dimPx(s.h);
    const maxH = dimPx(s.maxH);
    if (h === undefined && maxH !== undefined) h = maxH;
    if (h === undefined && s.pad && (s.pad.t || s.pad.b)) {
      const font = toPx(s.fontSize) ?? 16;
      h = (toPx(s.pad.t, font) ?? 0) + (toPx(s.pad.b, font) ?? 0) + font * 1.5;
    }
    if (h !== undefined && Math.max(h, min) < BX_MIN_TOUCH) out.push({ device: d, axis: "alto", px: Math.round(Math.max(h, min)) });
    const w = dimPx(s.w) ?? dimPx(s.maxW);
    if (w !== undefined && Math.max(w, dimPx(s.minW) ?? 0) < BX_MIN_TOUCH) out.push({ device: d, axis: "ancho", px: Math.round(w) });
  }
  return out;
}

/** Cambia el dispositivo y devuelve el `bx` saneado (o `undefined` si queda vacío). */
export function setBxSpec(bx: ButtonPrecision | undefined, device: Device, spec: BxSpec | undefined): ButtonPrecision | undefined {
  return normalizeButtonPrecision({ ...(bx ?? {}), devices: { ...(bx?.devices ?? {}), [device]: spec } });
}
export function setBxState(bx: ButtonPrecision | undefined, state: BxState, v: BxState_ | undefined): ButtonPrecision | undefined {
  return normalizeButtonPrecision({ ...(bx ?? {}), states: { ...(bx?.states ?? {}), [state]: v } });
}
export function copyBxToAll(bx: ButtonPrecision | undefined, from: Device): ButtonPrecision | undefined {
  const src = bx?.devices?.[from];
  return src ? normalizeButtonPrecision({ ...bx, devices: Object.fromEntries(DEVICES.map((d) => [d, src])) }) : bx;
}
