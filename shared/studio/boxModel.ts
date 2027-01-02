/**
 * Contenedores y dimensiones universales (ES-036). Propiedad OPCIONAL de bloque (`block.box`), por dispositivo:
 *  - dimensiones: anchura/altura exactas, mínimas y máximas (px, %, rem, em, vw, vh, dvh, ajuste al contenido y min()/max()/clamp());
 *  - relación de aspecto bloqueable;
 *  - elemento de rejilla o flex: ocupar varias columnas/filas, orden visual;
 *  - contenedor (secciones): reparto de columnas con flex o CSS Grid, columnas y filas personalizadas (fr, px, %, rem, auto),
 *    separaciones horizontal y vertical independientes, alineaciones, ancho máximo del contenido.
 * Sin `box`, nada cambia.
 */
import { DEVICES, type Device } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";
import { MAX_WIDTH_RULES, rangeQuery, widthPx } from "./breakpointRules";
import { isObj, lenCss, normalizeLen, num, oneOf, type Len } from "./lengths";
import { normalizeInnerGeometry, type InnerGeometry } from "./innerGeometry";

export const DIM_KEYWORDS = ["auto", "fit-content", "min-content", "max-content"] as const;
export type DimKeyword = (typeof DIM_KEYWORDS)[number];
/** Medida: con unidad, palabra clave o función min()/max()/clamp() de medidas con unidad. */
export type Dim = { kind: "len"; len: Len } | { kind: "kw"; kw: DimKeyword } | { kind: "fn"; fn: "min" | "max" | "clamp"; args: Len[] };

export const TRACK_UNITS = ["fr", "px", "%", "rem", "auto"] as const;
export type TrackUnit = (typeof TRACK_UNITS)[number];
export interface Track { v: number; u: TrackUnit }

export const FLEX_DIRS = ["row", "row-reverse", "column", "column-reverse"] as const;
export const ALIGNS = ["start", "center", "end", "stretch", "baseline"] as const;
export const JUSTIFIES = ["start", "center", "end", "space-between", "space-around", "space-evenly", "stretch"] as const;
export const DISPLAYS = ["block", "flex", "grid"] as const;

/** Columnas de una sección en un intervalo de anchura de pantalla (px, ambos incluidos; sin `to`, sin límite). */
export interface ColumnRange { from: number; to?: number; columns: number }

export function normalizeColumnRange(raw: unknown): ColumnRange | undefined {
  if (!isObj(raw)) return undefined;
  const from = widthPx(raw.from);
  const columns = num(raw.columns, 1, 12, 0);
  if (from === undefined || columns === undefined) return undefined;
  if (raw.to === undefined || raw.to === "") return { from, columns };
  const to = widthPx(raw.to);
  return to === undefined || to < from ? undefined : { from, to, columns };
}

export const PLACES = ["start", "center", "end"] as const;
export interface BoxSpec {
  /** Colocación del bloque en su contenedor: sigue valiendo cuando cambia la anchura del padre (a diferencia de un desplazamiento en px) */
  place?: (typeof PLACES)[number];
  w?: Dim; h?: Dim; minW?: Dim; maxW?: Dim; minH?: Dim; maxH?: Dim;
  /** Relación de aspecto (anchura:altura) */
  aspect?: { w: number; h: number };
  /** Como elemento de rejilla */
  colSpan?: number; rowSpan?: number; colStart?: number; rowStart?: number;
  order?: number;
  /** Como contenedor: se aplica a las columnas de una sección (`cols`) y a los módulos dentro de cada columna (`inner`) */
  cols?: ContainerSpec;
  inner?: ContainerSpec;
  /** El fondo y el borde del bloque ocupan la altura (o altura mínima) indicada. Solo `true`; ausente = como siempre. */
  stretch?: true;
  /** Secciones: columnas según la anchura exacta de la pantalla. Se guarda en el tamaño «desktop» y vale para cualquier anchura. */
  ranges?: ColumnRange[];
  /** Ancho máximo del contenido de una sección, independiente de su fondo */
  contentMax?: Dim;
  /** Medidas de las partes de dentro del bloque (marco, contenido, tarjetas, filas y botones): `innerGeometry.ts` */
  geo?: InnerGeometry;
}
export interface ContainerSpec {
  display?: (typeof DISPLAYS)[number];
  dir?: (typeof FLEX_DIRS)[number];
  wrap?: boolean;
  justify?: (typeof JUSTIFIES)[number];
  align?: (typeof ALIGNS)[number];
  gapX?: Len; gapY?: Len;
  columns?: Track[]; rows?: Track[];
}
export type BlockBoxModel = Partial<Record<Device, BoxSpec>>;

export function normalizeDim(raw: unknown): Dim | undefined {
  if (!isObj(raw)) return undefined;
  if (raw.kind === "kw") {
    const kw = oneOf(DIM_KEYWORDS, raw.kw);
    return kw ? { kind: "kw", kw } : undefined;
  }
  if (raw.kind === "len") {
    const l = normalizeLen(raw.len, "size");
    return l ? { kind: "len", len: l } : undefined;
  }
  if (raw.kind === "fn" && Array.isArray(raw.args)) {
    const fn = oneOf(["min", "max", "clamp"] as const, raw.fn);
    const args = raw.args.map((a) => normalizeLen(a, "size"));
    const need = fn === "clamp" ? 3 : 2;
    if (!fn || args.length !== need || args.some((a) => !a)) return undefined;
    return { kind: "fn", fn, args: args as Len[] };
  }
  return undefined;
}

export function dimCss(d: Dim): string {
  return d.kind === "kw" ? d.kw : d.kind === "len" ? lenCss(d.len) : `${d.fn}(${d.args.map(lenCss).join(",")})`;
}

function normalizeTracks(raw: unknown): Track[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Track[] = [];
  for (const t of raw.slice(0, 12)) {
    if (!isObj(t)) continue;
    const u = oneOf(TRACK_UNITS, t.u);
    if (!u) continue;
    if (u === "auto") { out.push({ v: 1, u }); continue; }
    const v = num(t.v, u === "fr" ? 0.1 : 0, u === "px" ? 10000 : u === "%" ? 100 : u === "rem" ? 600 : 100);
    if (v !== undefined) out.push({ v, u });
  }
  return out.length ? out : undefined;
}
const trackCss = (t: Track): string => (t.u === "auto" ? "auto" : t.u === "fr" ? `minmax(0,${t.v}fr)` : `${t.v}${t.u}`);

function normalizeContainer(raw: unknown): ContainerSpec | undefined {
  if (!isObj(raw)) return undefined;
  const c: ContainerSpec = {};
  const display = oneOf(DISPLAYS, raw.display);
  if (display && display !== "block") c.display = display;
  const dir = oneOf(FLEX_DIRS, raw.dir);
  if (dir) c.dir = dir;
  if (raw.wrap === true) c.wrap = true;
  const justify = oneOf(JUSTIFIES, raw.justify);
  if (justify) c.justify = justify;
  const align = oneOf(ALIGNS, raw.align);
  if (align) c.align = align;
  const gapX = normalizeLen(raw.gapX, "size");
  const gapY = normalizeLen(raw.gapY, "size");
  if (gapX) c.gapX = gapX;
  if (gapY) c.gapY = gapY;
  const columns = normalizeTracks(raw.columns);
  const rows = normalizeTracks(raw.rows);
  if (columns) c.columns = columns;
  if (rows) c.rows = rows;
  return Object.keys(c).length ? c : undefined;
}

export function normalizeBoxSpec(raw: unknown): BoxSpec | undefined {
  if (!isObj(raw)) return undefined;
  const b: BoxSpec = {};
  for (const k of ["w", "h", "minW", "maxW", "minH", "maxH", "contentMax"] as const) {
    const d = normalizeDim(raw[k]);
    if (d && !(d.kind === "kw" && d.kw === "auto" && k !== "w" && k !== "h")) b[k] = d;
  }
  if (isObj(raw.aspect)) {
    const w = num(raw.aspect.w, 0.1, 100);
    const h = num(raw.aspect.h, 0.1, 100);
    if (w && h) b.aspect = { w, h };
  }
  for (const k of ["colSpan", "rowSpan"] as const) {
    const n = num(raw[k], 1, 12, 0);
    if (n && n > 1) b[k] = n;
  }
  for (const k of ["colStart", "rowStart"] as const) {
    const n = num(raw[k], 1, 13, 0);
    if (n) b[k] = n;
  }
  if (raw.stretch === true) b.stretch = true;
  if (Array.isArray(raw.ranges)) {
    const ranges = raw.ranges.map(normalizeColumnRange).filter((r): r is ColumnRange => !!r).slice(0, MAX_WIDTH_RULES);
    if (ranges.length) b.ranges = ranges;
  }
  const place = oneOf(PLACES, raw.place);
  if (place) b.place = place;
  const order = num(raw.order, -50, 50, 0);
  if (order) b.order = order;
  const cols = normalizeContainer(raw.cols);
  const inner = normalizeContainer(raw.inner);
  if (cols) b.cols = cols;
  if (inner) b.inner = inner;
  const geo = normalizeInnerGeometry(raw.geo);
  if (geo) b.geo = geo;
  return Object.keys(b).length ? b : undefined;
}

export function normalizeBoxModel(raw: unknown, _h?: unknown): BlockBoxModel | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockBoxModel = {};
  for (const d of DEVICES) {
    const s = normalizeBoxSpec(raw[d]);
    if (s) out[d] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

const ALIGN_CSS: Record<string, string> = { start: "flex-start", end: "flex-end", center: "center", stretch: "stretch", baseline: "baseline", "space-between": "space-between", "space-around": "space-around", "space-evenly": "space-evenly" };
const imp = (a: string[]) => a.map((x) => `${x}!important`).join(";");

function containerDecl(c: ContainerSpec): string {
  const d: string[] = [];
  if (c.display) d.push(`display:${c.display}`);
  const isGrid = c.display === "grid";
  if (c.dir && c.display !== "grid") d.push(`flex-direction:${c.dir}`);
  if (c.wrap) d.push("flex-wrap:wrap");
  if (c.justify) d.push(`justify-content:${ALIGN_CSS[c.justify] ?? c.justify}`);
  if (c.align) d.push(`align-items:${ALIGN_CSS[c.align] ?? c.align}`);
  if (c.gapX) d.push(`column-gap:${lenCss(c.gapX)}`);
  if (c.gapY) d.push(`row-gap:${lenCss(c.gapY)}`);
  if (c.columns?.length) d.push(`grid-template-columns:${c.columns.map(trackCss).join(" ")}`);
  if (c.rows?.length) d.push(`grid-template-rows:${c.rows.map(trackCss).join(" ")}`);
  void isGrid;
  return imp(d);
}

/** CSS de un bloque. `item` = el bloque; `cols` = la rejilla de columnas de una sección; `col` = cada columna (contenedor de sus módulos). */
export function boxCss(box: BlockBoxModel | undefined, sel: { item: string; cols: string; col: string; fill?: string }): string {
  if (!box) return "";
  const byDevice = DEVICES.map((dv) => {
    const b = box[dv];
    if (!b) return "";
    const item: string[] = [];
    const map: Array<[string, Dim | undefined]> = [["width", b.w], ["height", b.h], ["min-width", b.minW], ["max-width", b.maxW], ["min-height", b.minH], ["max-height", b.maxH]];
    for (const [p, v] of map) if (v) item.push(`${p}:${dimCss(v)}`);
    if (b.aspect) item.push(`aspect-ratio:${b.aspect.w}/${b.aspect.h}`);
    if (b.colSpan || b.colStart) item.push(`grid-column:${b.colStart ?? "auto"}${b.colSpan ? ` / span ${b.colSpan}` : ""}`);
    if (b.rowSpan || b.rowStart) item.push(`grid-row:${b.rowStart ?? "auto"}${b.rowSpan ? ` / span ${b.rowSpan}` : ""}`);
    if (b.order !== undefined) item.push(`order:${b.order}`);
    if (b.place) item.push(`margin-left:${b.place === "start" ? "0" : "auto"}`, `margin-right:${b.place === "end" ? "0" : "auto"}`, `align-self:${ALIGN_CSS[b.place]}`);
    let css = "";
    if (item.length) css += `${sel.item}{${imp(item)}}`;
    // Toda la cadena de envoltorios entre el marco y la caja visible (marcada con `data-lay-fill`) hereda la altura
    if (b.stretch && sel.fill && (b.h || b.minH)) {
      css += `${sel.item} :has(${sel.fill}),${sel.item} ${sel.fill}{${imp([...(b.h ? ["height:100%"] : []), ...(b.minH ? ["min-height:inherit"] : [])])}}`;
    }
    if (b.cols) css += `${sel.cols}{${containerDecl(b.cols)}}`;
    if (b.inner) css += `${sel.col}{${containerDecl(b.inner)}}`;
    if (b.contentMax) css += `${sel.cols}{${imp([`max-width:${dimCss(b.contentMax)}`, "margin-left:auto", "margin-right:auto"])}}`;
    return css ? `@media ${DEVICE_MEDIA[dv]}{${css}}` : "";
  }).join("");
  // Los intervalos van después: mandan sobre el reparto por tamaño. Cada módulo pasa a ocupar una columna.
  const byWidth = (box.desktop?.ranges ?? [])
    .map((r) => `@media ${rangeQuery({ min: r.from, max: r.to ?? Infinity })}{${sel.cols}{display:grid!important;grid-template-columns:repeat(${r.columns},minmax(0,1fr))!important}${sel.cols}>*{grid-column:auto!important}}`)
    .join("");
  return byDevice + byWidth;
}

export function setBoxSpec(box: BlockBoxModel | undefined, device: Device, spec: BoxSpec | undefined): BlockBoxModel | undefined {
  return normalizeBoxModel({ ...(box ?? {}), [device]: spec });
}
export function copyBoxToAll(box: BlockBoxModel | undefined, from: Device): BlockBoxModel | undefined {
  const src = box?.[from];
  if (!src) return box;
  // Los intervalos por anchura no son de un tamaño: se quedan donde están
  const { ranges: _own, ...rest } = src;
  return normalizeBoxModel(Object.fromEntries(DEVICES.map((d) => [d, d === "desktop" ? { ...rest, ranges: box?.desktop?.ranges } : rest])));
}
