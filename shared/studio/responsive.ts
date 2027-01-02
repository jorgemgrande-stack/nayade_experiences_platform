/**
 * Elephant Studio: ajustes por dispositivo.
 *
 * Cada propiedad de diseño tiene un valor BASE (el de siempre: `style`, los datos del bloque o `responsive.all`) y, si
 * hace falta, un valor propio para escritorio, tableta o móvil (`responsive.<dispositivo>`). Sin valor propio se hereda
 * la base, así que las páginas existentes se ven igual.
 *
 * El encuadre de una foto (`framing`) es un punto focal en % por dispositivo; sin él vale el encuadre que ya tenía.
 * El CSS que se genera sale solo de listas cerradas y de números acotados (nunca de texto libre).
 */
import { DEFAULT_BLOCK_STYLE, DEVICES, type BlockStyle, type Device, type PageBlock } from "../pageBlocks";
import { spaceCss, type BlockSpace } from "./spacing";
import { getActiveBreakpoints, mediaFor } from "./siteBreakpoints";

export const DEVICE_PROPS = ["headingSize", "headingLeading", "textSize", "textLeading", "align", "padTop", "padBottom", "height"] as const;
export type DeviceProp = (typeof DEVICE_PROPS)[number];

export const DEVICE_VALUES: Record<DeviceProp, readonly string[]> = {
  headingSize: ["auto", "s", "m", "l", "xl"],
  headingLeading: ["auto", "tight", "normal", "relaxed"],
  textSize: ["auto", "s", "l"],
  textLeading: ["auto", "tight", "normal", "relaxed"],
  align: ["auto", "left", "center", "right"],
  padTop: ["0", "s", "m", "l", "xl"],
  padBottom: ["0", "s", "m", "l", "xl"],
  height: ["auto", "s", "m", "l", "full"],
};

export type DeviceValues = Partial<Record<DeviceProp, string>>;
/** `overflowOk`: el usuario marca que este bloque se sale del ancho A PROPÓSITO (ES-047); el aviso de desbordes no lo trata como error. */
export type Responsive = Partial<Record<Device | "all", DeviceValues>> & { overflowOk?: true };
export interface Point { x: number; y: number }
export type Framing = Partial<Record<Device, Point>>;

type AnyBlock = PageBlock & { responsive?: Responsive };

const STYLE_PROPS: ReadonlyArray<DeviceProp> = ["headingSize", "textSize", "align", "padTop", "padBottom"];
const isStyleProp = (p: DeviceProp): p is "headingSize" | "textSize" | "align" | "padTop" | "padBottom" => STYLE_PROPS.includes(p);

/** La altura propia solo existe en las portadas. */
export const propsFor = (type: PageBlock["type"]): DeviceProp[] =>
  DEVICE_PROPS.filter((p) => p !== "height" || type === "hero" || type === "slideshow");

/** Valor base de la propiedad, el que se hereda. */
export function baseValue(block: AnyBlock, prop: DeviceProp): string {
  if (isStyleProp(prop)) return block.style?.[prop] ?? DEFAULT_BLOCK_STYLE[prop];
  if (prop === "height" && block.type === "slideshow") return block.data.height;
  return block.responsive?.all?.[prop] ?? "auto";
}

/** Valor heredado en un dispositivo: la base, o el ajuste para móvil que ya tenían las páginas. */
export function inheritedValue(block: AnyBlock, prop: DeviceProp, device: Device): string {
  if (device === "mobile") {
    const s = block.style;
    if (prop === "align" && s?.mobileAlign && s.mobileAlign !== "auto") return s.mobileAlign;
    if ((prop === "padTop" || prop === "padBottom") && s?.mobileSpacing === "less") {
      const v = baseValue(block, prop);
      return v === "0" ? v : `${v}-half`;
    }
  }
  return baseValue(block, prop);
}

export const ownValue = (block: AnyBlock, prop: DeviceProp, device: Device): string | undefined => block.responsive?.[device]?.[prop];
export const effectiveValue = (block: AnyBlock, prop: DeviceProp, device: Device): string => ownValue(block, prop, device) ?? inheritedValue(block, prop, device);

function prune(r: Responsive): Responsive | undefined {
  const out: Responsive = {};
  for (const k of ["all", ...DEVICES] as const) if (r[k] && Object.keys(r[k]!).length) out[k] = r[k];
  if (r.overflowOk === true) out.overflowOk = true;
  return Object.keys(out).length ? out : undefined;
}

function withResponsive<B extends AnyBlock>(block: B, r: Responsive): B {
  const next = prune(r);
  const { responsive: _old, ...rest } = block;
  return (next ? { ...rest, responsive: next } : rest) as B;
}

/** Fija el valor de un dispositivo; `undefined` lo quita (vuelve a la base). */
export function setDeviceValue<B extends AnyBlock>(block: B, prop: DeviceProp, device: Device, value: string | undefined): B {
  const current = { ...(block.responsive?.[device] ?? {}) };
  if (value === undefined) delete current[prop];
  else current[prop] = value;
  return withResponsive(block, { ...block.responsive, [device]: current });
}

/** «Aplicar a todos»: el valor pasa a ser la base y se quitan los ajustes propios. */
export function applyToAll<B extends AnyBlock>(block: B, prop: DeviceProp, value: string): B {
  const r: Responsive = block.responsive?.overflowOk ? { overflowOk: true } : {};
  for (const k of ["all", ...DEVICES] as const) {
    const v = { ...(block.responsive?.[k] ?? {}) };
    delete v[prop];
    r[k] = v;
  }
  const next = withResponsive(block, r);
  const clean = value.replace(/-half$/, "");
  if (isStyleProp(prop)) {
    const style = { ...DEFAULT_BLOCK_STYLE, ...next.style, [prop]: clean } as BlockStyle;
    if (prop === "align") style.mobileAlign = "auto";
    return { ...next, style };
  }
  if (prop === "height" && next.type === "slideshow") return { ...next, data: { ...next.data, height: clean === "auto" ? "l" : clean } } as B;
  return clean === "auto" ? next : withResponsive(next, { ...next.responsive, all: { ...next.responsive?.all, [prop]: clean } });
}

/** ¿Hace falta generar CSS para esta propiedad? (hay algún valor propio, o una base nueva sin sitio en `style`) */
export function isCustomized(block: AnyBlock, prop: DeviceProp): boolean {
  if (DEVICES.some((d) => ownValue(block, prop, d) !== undefined)) return true;
  return block.responsive?.all?.[prop] !== undefined;
}

export function normalizeResponsive(raw: unknown): Responsive | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r: Responsive = {};
  for (const k of ["all", ...DEVICES] as const) {
    const v = (raw as Record<string, unknown>)[k];
    if (!v || typeof v !== "object") continue;
    const out: DeviceValues = {};
    for (const p of DEVICE_PROPS) {
      const value = (v as Record<string, unknown>)[p];
      if (typeof value === "string" && DEVICE_VALUES[p].includes(value)) out[p] = value;
    }
    r[k] = out;
  }
  if ((raw as Record<string, unknown>).overflowOk === true) r.overflowOk = true;
  return prune(r);
}

/** ES-047: marca o desmarca «desborde intencionado» en un bloque (se guarda dentro de `responsive`, que ya se publica). */
export function setOverflowOk<B extends AnyBlock>(block: B, on: boolean): B {
  const r: Responsive = { ...(block.responsive ?? {}) };
  if (on) r.overflowOk = true;
  else delete r.overflowOk;
  return withResponsive(block, r);
}
export const isOverflowOk = (block: AnyBlock): boolean => block.responsive?.overflowOk === true;

export function normalizeFraming(raw: unknown): Framing | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Framing = {};
  for (const d of DEVICES) {
    const p = (raw as Record<string, unknown>)[d] as Partial<Point> | undefined;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out[d] = { x: clamp(p.x!), y: clamp(p.y!) };
  }
  return Object.keys(out).length ? out : undefined;
}
const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));

/** Encuadre que ya tenía la foto de una diapositiva antes de los ajustes por dispositivo. */
export const SLIDE_FOCUS: Record<string, Point> = { center: { x: 50, y: 50 }, top: { x: 50, y: 15 }, bottom: { x: 50, y: 85 }, left: { x: 15, y: 50 }, right: { x: 85, y: 50 } };

// ─── CSS ─────────────────────────────────────────────────────────────────────

/** Consultas de medios por dispositivo con los cortes del sitio (por defecto 768 / 1024). Se leen al generar el CSS, no al cargar el módulo. */
export const DEVICE_MEDIA = {
  get desktop() { return mediaFor("desktop", getActiveBreakpoints()); },
  get tablet() { return mediaFor("tablet", getActiveBreakpoints()); },
  get mobile() { return mediaFor("mobile", getActiveBreakpoints()); },
} as Record<Device, string>;
/** Tamaños de título (rem) en móvil y en pantallas mayores; los mismos que los ajustes comunes */
const HEADING: Record<string, [number, number]> = { s: [1.5, 1.875], m: [1.875, 2.25], l: [2.25, 3], xl: [2.25, 3.75] };
const TEXT: Record<string, number> = { s: 0.875, l: 1.125 };
const H_LEADING: Record<string, number> = { tight: 1.05, normal: 1.25, relaxed: 1.45 };
const T_LEADING: Record<string, number> = { tight: 1.35, normal: 1.6, relaxed: 1.85 };
const PAD: Record<string, number> = { "0": 0, s: 1, m: 2.5, l: 5, xl: 8 };
/** Alturas de portada (px) en móvil y en pantallas mayores */
const HEIGHT: Record<string, [string, string]> = { s: ["340px", "420px"], m: ["440px", "540px"], l: ["520px", "660px"], full: ["560px", "calc(100svh - 5rem)"] };

function rules(prop: DeviceProp, value: string, device: Device, sel: string): string {
  const big = device === "mobile" ? 0 : 1;
  switch (prop) {
    case "headingSize": return HEADING[value] ? `${sel} :is(h1,h2){font-size:${HEADING[value][big]}rem!important;line-height:1.15!important}` : "";
    case "headingLeading": return H_LEADING[value] ? `${sel} :is(h1,h2,h3){line-height:${H_LEADING[value]}!important}` : "";
    case "textSize": return TEXT[value] ? `${sel} :is(p,li,blockquote){font-size:${TEXT[value]}rem!important}` : "";
    case "textLeading": return T_LEADING[value] ? `${sel} :is(p,li,blockquote){line-height:${T_LEADING[value]}!important}` : "";
    case "align": {
      if (value === "auto") return "";
      const items = value === "left" ? "flex-start" : value === "right" ? "flex-end" : "center";
      const margins = value === "left" ? "margin-left:0!important;margin-right:auto!important" : value === "right" ? "margin-left:auto!important;margin-right:0!important" : "margin-left:auto!important;margin-right:auto!important";
      return `${sel} :is(h1,h2,h3,h4,p,li,blockquote,figcaption){text-align:${value}!important}${sel} [data-qr-box]{align-items:${items}!important;${margins}}`;
    }
    case "padTop":
    case "padBottom": {
      const rem = PAD[value.replace(/-half$/, "")];
      if (rem === undefined) return "";
      return `${sel}{${prop === "padTop" ? "padding-top" : "padding-bottom"}:${value.endsWith("-half") ? rem / 2 : rem}rem!important}`;
    }
    case "height": return HEIGHT[value] ? `${sel} [data-qr-height]{min-height:${HEIGHT[value][big]}!important}` : "";
  }
}

const SAFE_ID = /^[a-z0-9-]{1,40}$/i;

/** ¿El bloque se pinta como caja (borde, esquinas o sombra)? */
const hasBox = (s: PageBlock["style"]): boolean => !!s && ((s.border ?? "none") !== "none" || (s.radius ?? "0") !== "0" || (s.shadow ?? "none") !== "none");

/** Hoja de estilos de un bloque: solo lo que tiene ajustes. `""` si no hay ninguno. */
export function blockDeviceCss(block: AnyBlock): string {
  if (!SAFE_ID.test(block.id)) return "";
  const sel = `[data-qr="${block.id}"]`;
  const byDevice: Record<Device, string> = { desktop: "", tablet: "", mobile: "" };
  for (const prop of propsFor(block.type)) {
    if (!isCustomized(block, prop)) continue;
    for (const d of DEVICES) byDevice[d] += rules(prop, effectiveValue(block, prop, d), d, sel);
  }
  for (const [key, framing, legacy] of framedImages(block)) {
    if (!framing) continue;
    for (const d of DEVICES) {
      const p = framing[d] ?? legacy;
      byDevice[d] += `${sel} [data-qs-frame="${key}"]{object-position:${p.x}% ${p.y}%!important;transform-origin:${p.x}% ${p.y}%!important}`;
    }
  }
  return DEVICES.map((d) => (byDevice[d] ? `@media ${DEVICE_MEDIA[d]}{${byDevice[d]}}` : "")).join("") + spaceCss((block as { space?: BlockSpace }).space, sel, block.padInBox && hasBox(block.style) ? `${sel}>[data-qr-inbox]` : sel);
}

/** Fotos con encuadre de un bloque: clave en la página, encuadre por dispositivo y el que tenían. */
export function framedImages(block: PageBlock): Array<[number, Framing | undefined, Point]> {
  if (block.type === "slideshow") return block.data.slides.map((s, i) => [i, s.framing, SLIDE_FOCUS[s.focus ?? "center"] ?? SLIDE_FOCUS.center]);
  if (block.type === "hero") return [[0, block.data.framing, SLIDE_FOCUS.center]];
  if (block.type === "image") return [[0, block.data.framing, { x: Number(block.data.focusX ?? 50), y: Number(block.data.focusY ?? 50) }]];
  return [];
}

/** Recorte visible de una foto `cover` en una caja: fracciones (0-1) sobre la foto entera. */
export function visibleArea(natural: { w: number; h: number }, box: { w: number; h: number }, focus: Point): { left: number; top: number; width: number; height: number } {
  if (!(natural.w > 0 && natural.h > 0 && box.w > 0 && box.h > 0)) return { left: 0, top: 0, width: 1, height: 1 };
  const scale = Math.max(box.w / natural.w, box.h / natural.h);
  const width = Math.min(1, box.w / (natural.w * scale));
  const height = Math.min(1, box.h / (natural.h * scale));
  return { left: (1 - width) * (focus.x / 100), top: (1 - height) * (focus.y / 100), width, height };
}
