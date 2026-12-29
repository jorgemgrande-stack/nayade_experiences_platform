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
export const BX_DIRS = ["row", "column"] as const;
export const BX_DISTRIBUTE = ["start", "center", "end", "space-between"] as const;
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
export interface BxSpec {
  w?: Dim; h?: Dim; minW?: Dim; maxW?: Dim; minH?: Dim; maxH?: Dim;
  pad?: Partial<Record<BxSide, Len>>;
  radius?: BxRadius;
  border?: BxBorder;
  fontSize?: Len; weight?: number; tracking?: number;
  align?: (typeof BX_CONTENT_ALIGN)[number];
  icon?: { side?: (typeof BX_ICON_SIDES)[number]; size?: number; gap?: number };
  /** Solo en grupos */
  group?: { gapX?: Len; gapY?: Len; dir?: (typeof BX_DIRS)[number]; equal?: true; distribute?: (typeof BX_DISTRIBUTE)[number]; wrap?: boolean };
}
export interface BxState_ { bg?: string; color?: string; border?: string; shadow?: (typeof BX_SHADOWS)[number]; opacity?: number; scale?: number; outline?: number; outlineOffset?: number }
export interface ButtonPrecision {
  /** Clave del icono (misma lista que los bloques de icono) */
  icon?: string;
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
  if (typeof raw.weight === "number" && (BX_WEIGHTS as readonly number[]).includes(raw.weight)) s.weight = raw.weight;
  const tr = num(raw.tracking, -0.1, 0.5, 3);
  if (tr !== undefined) s.tracking = tr;
  const align = oneOf(BX_CONTENT_ALIGN, raw.align);
  if (align) s.align = align;
  if (isObj(raw.icon)) {
    const i: NonNullable<BxSpec["icon"]> = {};
    const side = oneOf(BX_ICON_SIDES, raw.icon.side);
    if (side) i.side = side;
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
const JUSTIFY_CSS: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", "space-between": "space-between" };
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
  if (s.align || s.icon) btn.push("display:inline-flex", "align-items:center", `justify-content:${JUSTIFY_CSS[s.align ?? "center"]}`);
  if (s.icon?.gap !== undefined) btn.push(`gap:${s.icon.gap}px`);
  if (s.icon?.side) btn.push(`flex-direction:${s.icon.side === "after" ? "row-reverse" : "row"}`);
  let css = btn.length ? `${sel.btn}{${imp(btn)}}` : "";
  if (s.icon?.size !== undefined) css += `${sel.icon}{${imp([`width:${s.icon.size}px`, `height:${s.icon.size}px`, "flex:none"])}}`;
  if (s.group) {
    const g: string[] = [];
    if (s.group.dir) g.push("display:flex", `flex-direction:${s.group.dir}`);
    if (s.group.wrap !== undefined) g.push(`flex-wrap:${s.group.wrap ? "wrap" : "nowrap"}`);
    if (s.group.gapX) g.push(`column-gap:${lenCss(s.group.gapX)}`);
    if (s.group.gapY) g.push(`row-gap:${lenCss(s.group.gapY)}`);
    if (s.group.distribute) g.push(`justify-content:${JUSTIFY_CSS[s.group.distribute]}`);
    if (s.group.equal) g.push(...(s.group.dir === "column" ? ["align-items:stretch"] : []));
    if (g.length) css += `${sel.grp}{${imp(g)}}`;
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
export const hasButtonPrecision = (b: { type: string; data?: unknown }): boolean => (b.type === "button" || b.type === "button_group") && !!(b.data as { bx?: unknown } | undefined)?.bx;

/** CSS del bloque `button` / `button_group` con `bx`; `""` si no lo tiene. Selectores acotados por `data-qr` (lo pone el marco del bloque). */
export function buttonPrecisionCss(b: { id: string; type: string; data?: unknown }): string {
  if (!hasButtonPrecision(b) || !SAFE_ID.test(b.id)) return "";
  const bx = normalizeButtonPrecision((b.data as { bx?: unknown }).bx);
  if (!bx) return "";
  const root = `[data-qr="${b.id}"]`;
  const btn = `${root} [data-bx-btn]`;
  const sel = { btn, grp: `${root} [data-bx-grp]`, icon: `${btn} [data-bx-icon]` };
  let css = DEVICES.map((d) => {
    const s = bx.devices?.[d];
    const c = s ? specDecl(s, sel) : "";
    return c ? `@media ${DEVICE_MEDIA[d]}{${c}}` : "";
  }).join("");
  const st = bx.states;
  if (st) {
    const anim = "@media (prefers-reduced-motion:no-preference){" + `${btn}{transition:background-color .15s,color .15s,border-color .15s,box-shadow .15s,opacity .15s,transform .15s}` + "}";
    css += anim;
    if (st.hover && stateDecl(st.hover)) css += `@media (hover:hover) and (pointer:fine){${btn}:hover${stateDecl(st.hover)}}`;
    if (st.active && stateDecl(st.active)) css += `${btn}:active${stateDecl(st.active)}`;
    if (st.focus && stateDecl(st.focus)) css += `${btn}:focus-visible${stateDecl(st.focus)}`;
    if (st.disabled && stateDecl(st.disabled)) css += `${btn}:is(:disabled,[aria-disabled="true"])${stateDecl(st.disabled)}`;
  }
  if (bx.disabled) css += `${btn}[aria-disabled="true"]{cursor:not-allowed!important}`;
  return css;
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
