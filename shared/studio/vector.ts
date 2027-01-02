/**
 * Editor gráfico vectorial y conectores (ES-040). Propiedad OPCIONAL de un bloque contenedor (`block.vec`): una capa SVG sobre o bajo el
 * contenido con formas (rectángulo, elipse, polígono, línea, flecha, trazado/curva Bézier) y conectores entre componentes que SIGUEN a
 * los componentes cuando cambian de posición. Todo se construye a partir de números y listas cerradas: nunca SVG libre. El trazado
 * (`d`) admite solo órdenes de dibujo y números. Cada forma o conector puede cambiar de estilo según el estado de la página
 * (interacciones, ES-038), por ejemplo para resaltar la conexión del elemento seleccionado.
 */
import type { PageBlock } from "../pageBlocks";
import { isObj, num, oneOf } from "./lengths";
import { STATE_KEY_RE, stateIs } from "./ixState";
import type { Device } from "../pageBlocks";
import { normalizeVecFrames, normalizeVecHide, type VecFrames } from "./vectorFrame";

export const VEC_KINDS = ["rect", "ellipse", "polygon", "line", "arrow", "path"] as const;
export type VecKind = (typeof VEC_KINDS)[number];
export const VEC_DASH = ["solid", "dashed", "dotted", "dashdot"] as const;
export const VEC_CAPS = ["butt", "round", "square"] as const;
export const VEC_CURVES = ["straight", "curve", "elbow"] as const;
export const VEC_ARROWS = ["none", "end", "both"] as const;
export const VEC_ANCHORS = ["auto", "t", "r", "b", "l", "c"] as const;
export type VecAnchor = (typeof VEC_ANCHORS)[number];
export const VEC_LIMITS = { shapes: 40, connectors: 40, points: 24, react: 8, pathChars: 2000, id: 64 } as const;

export interface VecStyle {
  /** `#rrggbb` o color del tema; `none` = sin trazo/relleno */
  stroke?: string;
  width?: number;
  dash?: (typeof VEC_DASH)[number];
  cap?: (typeof VEC_CAPS)[number];
  /** Guion y hueco exactos (px) de una línea no continua; sin ellos, proporcionales al grosor */
  dashLen?: number;
  gapLen?: number;
  /** Los guiones avanzan (se detiene con «reducir movimiento») */
  flow?: true;
  fill?: string;
  /** 0-100 */
  fillOpacity?: number;
  opacity?: number;
  /** Degradado lineal de relleno (sustituye a `fill`) */
  gradient?: { from: string; to: string; angle: number };
}
export interface VecReact { key: string; is: string; style: VecStyle }
/**
 * Origen de eventos de una forma o un conector (ES-038): al pulsarla (o al pasar el cursor, que la deja en blanco al salir) pone el
 * estado `key` al valor `value`. Las demás reglas y reacciones de la página reaccionan a ese estado como a cualquier otro.
 */
export interface VecEmit { key: string; value: string; on: "click" | "hover"; /** Texto alternativo para lectores de pantalla y teclado */ label?: string }
export interface VecShape {
  id: string;
  kind: VecKind;
  /** Caja en % de la capa (rect, elipse) */
  x?: number; y?: number; w?: number; h?: number;
  /** Puntos en % de la capa, pares x,y (polígono, línea, flecha) */
  points?: number[];
  /** Trazado en unidades de una caja de 100×100 (curvas Bézier y trazados propios) */
  d?: string;
  rotate?: number;
  /** Tamaño propio y anclaje por dispositivo (no se deforma) y tamaños de pantalla en los que no se pinta */
  frames?: VecFrames;
  hideOn?: Device[];
  /**
   * Máscara: id de un módulo de la sección que se recorta con esta forma (rectángulo, elipse o polígono). Sus medidas pasan a ser % del
   * propio módulo y la forma no se dibuja: solo recorta.
   */
  maskOf?: string;
  style?: VecStyle;
  react?: VecReact[];
  emit?: VecEmit;
}
export interface VecConnector {
  id: string;
  from: string;
  to: string;
  fromAnchor?: VecAnchor;
  toAnchor?: VecAnchor;
  curve?: (typeof VEC_CURVES)[number];
  arrow?: (typeof VEC_ARROWS)[number];
  style?: VecStyle;
  react?: VecReact[];
  emit?: VecEmit;
}
export interface BlockVector {
  layer?: "behind" | "front";
  shapes?: VecShape[];
  connectors?: VecConnector[];
}

const ID_RE = /^[a-z0-9_-]{1,64}$/i;
const KEY_RE = STATE_KEY_RE;
const PATH_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]+$/;

function style(raw: unknown, isColor: (v: unknown) => boolean): VecStyle | undefined {
  if (!isObj(raw)) return undefined;
  const s: VecStyle = {};
  const col = (v: unknown) => (v === "none" ? "none" : isColor(v) ? (v as string) : undefined);
  const stroke = col(raw.stroke);
  const fill = col(raw.fill);
  if (stroke) s.stroke = stroke;
  if (fill) s.fill = fill;
  const width = num(raw.width, 0, 60);
  if (width !== undefined) s.width = width;
  const dash = oneOf(VEC_DASH, raw.dash);
  if (dash && dash !== "solid") s.dash = dash;
  const cap = oneOf(VEC_CAPS, raw.cap);
  if (cap && cap !== "butt") s.cap = cap;
  const dl = num(raw.dashLen, 0.1, 100);
  if (dl !== undefined) s.dashLen = dl;
  const gl = num(raw.gapLen, 0.1, 100);
  if (gl !== undefined) s.gapLen = gl;
  if (raw.flow === true) s.flow = true;
  const fo = num(raw.fillOpacity, 0, 100);
  if (fo !== undefined && fo !== 100) s.fillOpacity = fo;
  const op = num(raw.opacity, 0, 100);
  if (op !== undefined && op !== 100) s.opacity = op;
  if (isObj(raw.gradient) && isColor(raw.gradient.from) && isColor(raw.gradient.to)) s.gradient = { from: raw.gradient.from as string, to: raw.gradient.to as string, angle: num(raw.gradient.angle, 0, 360, 0) ?? 90 };
  return Object.keys(s).length ? s : undefined;
}

function reacts(raw: unknown, isColor: (v: unknown) => boolean): VecReact[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: VecReact[] = [];
  for (const r of raw.slice(0, VEC_LIMITS.react)) {
    if (!isObj(r) || typeof r.key !== "string" || !KEY_RE.test(r.key)) continue;
    const st = style(r.style, isColor);
    if (st) out.push({ key: r.key, is: typeof r.is === "string" ? r.is.slice(0, 60) : "", style: st });
  }
  return out.length ? out : undefined;
}

function emit(raw: unknown): VecEmit | undefined {
  if (!isObj(raw) || typeof raw.key !== "string" || !KEY_RE.test(raw.key)) return undefined;
  const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 60) : "";
  return { key: raw.key, value: typeof raw.value === "string" ? raw.value.trim().slice(0, 60) : "", on: raw.on === "hover" ? "hover" : "click", ...(label ? { label } : {}) };
}

/** Trazado seguro: solo órdenes de dibujo, números y separadores; tamaño y número de elementos acotados. */
export function safePath(d: unknown): string | undefined {
  if (typeof d !== "string") return undefined;
  const t = d.trim();
  if (!t || t.length > VEC_LIMITS.pathChars || !PATH_RE.test(t) || !/^[Mm]/.test(t)) return undefined;
  return t.replace(/\s+/g, " ");
}

export function normalizeVector(raw: unknown, h: { isColor: (v: unknown) => boolean; safeUrl?: (v: unknown) => string }): BlockVector | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockVector = {};
  if (raw.layer === "front") out.layer = "front";
  const ids = new Set<string>();
  const uid = (v: unknown, fallback: string) => {
    let id = typeof v === "string" && ID_RE.test(v) ? v : fallback;
    while (ids.has(id)) id = `${id}x`;
    ids.add(id);
    return id;
  };
  const shapes: VecShape[] = [];
  const rawShapes: unknown[] = Array.isArray(raw.shapes) ? raw.shapes.slice(0, VEC_LIMITS.shapes) : [];
  for (let i = 0; i < rawShapes.length; i++) {
    const r = rawShapes[i];
    if (!isObj(r)) continue;
    const kind = oneOf(VEC_KINDS, r.kind);
    if (!kind) continue;
    const s: VecShape = { id: uid(r.id, `f${i + 1}`), kind };
    if (kind === "rect" || kind === "ellipse") {
      s.x = num(r.x, -100, 200) ?? 10; s.y = num(r.y, -100, 200) ?? 10;
      s.w = num(r.w, 0, 300) ?? 30; s.h = num(r.h, 0, 300) ?? 30;
    } else if (kind === "path") {
      const d = safePath(r.d);
      if (!d) continue;
      s.d = d;
    } else {
      const pts = (Array.isArray(r.points) ? r.points : []).slice(0, VEC_LIMITS.points * 2).map((n) => num(n, -100, 200));
      const even = pts.length - (pts.length % 2);
      const clean = pts.slice(0, even);
      if (clean.length < 4 || clean.some((n) => n === undefined)) continue;
      s.points = clean as number[];
    }
    if ((kind === "rect" || kind === "ellipse" || kind === "polygon") && typeof r.maskOf === "string" && ID_RE.test(r.maskOf)) s.maskOf = r.maskOf;
    const rot = num(r.rotate, -360, 360);
    if (rot) s.rotate = rot;
    const frames = s.maskOf ? undefined : normalizeVecFrames(r.frames);
    if (frames) s.frames = frames;
    const hide = normalizeVecHide(r.hideOn);
    if (hide) s.hideOn = hide;
    const st = style(r.style, h.isColor);
    if (st) s.style = st;
    const rc = reacts(r.react, h.isColor);
    if (rc) s.react = rc;
    const em = emit(r.emit);
    if (em) s.emit = em;
    shapes.push(s);
  }
  if (shapes.length) out.shapes = shapes;
  const conns: VecConnector[] = [];
  const rawConns: unknown[] = Array.isArray(raw.connectors) ? raw.connectors.slice(0, VEC_LIMITS.connectors) : [];
  for (let i = 0; i < rawConns.length; i++) {
    const r = rawConns[i];
    if (!isObj(r) || typeof r.from !== "string" || typeof r.to !== "string" || !ID_RE.test(r.from) || !ID_RE.test(r.to)) continue;
    const c: VecConnector = { id: uid(r.id, `c${i + 1}`), from: r.from, to: r.to };
    const fa = oneOf(VEC_ANCHORS, r.fromAnchor);
    const ta = oneOf(VEC_ANCHORS, r.toAnchor);
    if (fa && fa !== "auto") c.fromAnchor = fa;
    if (ta && ta !== "auto") c.toAnchor = ta;
    const curve = oneOf(VEC_CURVES, r.curve);
    if (curve && curve !== "straight") c.curve = curve;
    const arrow = oneOf(VEC_ARROWS, r.arrow);
    if (arrow && arrow !== "none") c.arrow = arrow;
    const st = style(r.style, h.isColor);
    if (st) c.style = st;
    const rc = reacts(r.react, h.isColor);
    if (rc) c.react = rc;
    const em = emit(r.emit);
    if (em) c.emit = em;
    conns.push(c);
  }
  if (conns.length) out.connectors = conns;
  return out.shapes || out.connectors ? out : undefined;
}

/** Estilo efectivo con el estado de la página: las reacciones que se cumplen se aplican en orden sobre el estilo base. */
export function effectiveVecStyle(base: VecStyle | undefined, react: VecReact[] | undefined, state: Readonly<Record<string, string>>): VecStyle {
  let s: VecStyle = { ...(base ?? {}) };
  for (const r of react ?? []) if (stateIs(state, r.key, r.is)) s = { ...s, ...r.style };
  return s;
}

export const DASH_ARRAY: Record<(typeof VEC_DASH)[number], (w: number) => string | undefined> = {
  solid: () => undefined,
  dashed: (w) => `${Math.max(4, w * 3)} ${Math.max(3, w * 2)}`,
  dotted: (w) => `${Math.max(1, w * 0.1)} ${Math.max(4, w * 2.2)}`,
  dashdot: (w) => `${Math.max(6, w * 4)} ${Math.max(3, w * 2)} ${Math.max(1, w * 0.1)} ${Math.max(3, w * 2)}`,
};

/** Patrón de guiones efectivo: el propio si lo hay; con «animar flujo» en una línea continua, uno de serie. */
export function dashPattern(s: VecStyle): string | undefined {
  const dash = s.dash ?? "solid";
  if (s.dashLen !== undefined && (dash !== "solid" || s.flow)) return `${s.dashLen} ${s.gapLen ?? s.dashLen}`;
  const own = DASH_ARRAY[dash](s.width ?? 2);
  return own ?? (s.flow ? "8 6" : undefined);
}

// ─── Conectores: geometría pura ────────────────────────────────────

export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

function anchorPoint(r: Rect, a: Exclude<VecAnchor, "auto">): Pt {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return a === "t" ? { x: cx, y: r.y } : a === "b" ? { x: cx, y: r.y + r.h } : a === "l" ? { x: r.x, y: cy } : a === "r" ? { x: r.x + r.w, y: cy } : { x: cx, y: cy };
}
const NORMAL: Record<string, Pt> = { t: { x: 0, y: -1 }, b: { x: 0, y: 1 }, l: { x: -1, y: 0 }, r: { x: 1, y: 0 }, c: { x: 0, y: 0 } };

/** Lados que se miran: el eje con más separación decide (horizontal o vertical). */
export function autoAnchors(a: Rect, b: Rect): [Exclude<VecAnchor, "auto">, Exclude<VecAnchor, "auto">] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  return Math.abs(dx) * (a.h + b.h) >= Math.abs(dy) * (a.w + b.w) ? (dx >= 0 ? ["r", "l"] : ["l", "r"]) : dy >= 0 ? ["b", "t"] : ["t", "b"];
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Trazado de un conector entre dos cajas (en px de la capa) y la dirección con que llega al destino y sale del origen. */
export function connectorGeometry(a: Rect, b: Rect, o: { fromAnchor?: VecAnchor; toAnchor?: VecAnchor; curve?: VecConnector["curve"] }): { d: string; start: Pt; end: Pt; startAngle: number; endAngle: number } {
  const [fa, ta] = autoAnchors(a, b);
  const fk = o.fromAnchor && o.fromAnchor !== "auto" ? o.fromAnchor : fa;
  const tk = o.toAnchor && o.toAnchor !== "auto" ? o.toAnchor : ta;
  const s = anchorPoint(a, fk);
  const e = anchorPoint(b, tk);
  const dist = Math.hypot(e.x - s.x, e.y - s.y);
  let d: string;
  let startAngle = Math.atan2(s.y - e.y, s.x - e.x);
  let endAngle = Math.atan2(e.y - s.y, e.x - s.x);
  if (o.curve === "curve") {
    const k = Math.max(30, dist * 0.35);
    const ns = NORMAL[fk];
    const ne = NORMAL[tk];
    const c1 = { x: s.x + ns.x * k, y: s.y + ns.y * k };
    const c2 = { x: e.x + ne.x * k, y: e.y + ne.y * k };
    d = `M${r2(s.x)} ${r2(s.y)} C${r2(c1.x)} ${r2(c1.y)} ${r2(c2.x)} ${r2(c2.y)} ${r2(e.x)} ${r2(e.y)}`;
    startAngle = Math.atan2(s.y - c1.y, s.x - c1.x);
    endAngle = Math.atan2(e.y - c2.y, e.x - c2.x);
  } else if (o.curve === "elbow") {
    const horizontal = fk === "l" || fk === "r";
    const mid = horizontal ? { x: (s.x + e.x) / 2, y: s.y } : { x: s.x, y: (s.y + e.y) / 2 };
    const mid2 = horizontal ? { x: mid.x, y: e.y } : { x: e.x, y: mid.y };
    d = `M${r2(s.x)} ${r2(s.y)} L${r2(mid.x)} ${r2(mid.y)} L${r2(mid2.x)} ${r2(mid2.y)} L${r2(e.x)} ${r2(e.y)}`;
    startAngle = Math.atan2(s.y - mid.y, s.x - mid.x);
    endAngle = Math.atan2(e.y - mid2.y, e.x - mid2.x);
  } else {
    d = `M${r2(s.x)} ${r2(s.y)} L${r2(e.x)} ${r2(e.y)}`;
  }
  return { d, start: s, end: e, startAngle, endAngle };
}

/** La capa tiene alguna forma o conector que origina eventos (necesita el ejecutor de interacciones). */
/** ¿Alguna forma o línea cambia según la pestaña activa? La página tiene entonces que llevar la cuenta, aunque no haya más interacciones. */
export const vectorTabIds = (v: BlockVector | undefined): string[] => [...(v?.shapes ?? []), ...(v?.connectors ?? [])].flatMap((x) => (x.react ?? []).flatMap((r) => (r.key.startsWith("tab:") ? [r.key.slice(4)] : [])));

/** Lleva a los bloques nuevos de una copia todo lo que un gráfico dice de otros bloques: extremos, máscaras y pestañas que sigue. */
export function remapVecIds(v: BlockVector, map: (id: string) => string | undefined): BlockVector {
  const to = (id: string): string => map(id) ?? id;
  const react = <T extends { react?: VecReact[] }>(x: T): T => (x.react ? { ...x, react: x.react.map((r) => (r.key.startsWith("tab:") ? { ...r, key: `tab:${to(r.key.slice(4))}` } : r)) } : x);
  return {
    ...v,
    ...(v.shapes ? { shapes: v.shapes.map((s) => react(s.maskOf ? { ...s, maskOf: to(s.maskOf) } : s)) } : {}),
    ...(v.connectors ? { connectors: v.connectors.map((c) => react({ ...c, from: to(c.from), to: to(c.to) })) } : {}),
  };
}

export const vectorEmits = (v: BlockVector | undefined): boolean => !!v && [...(v.shapes ?? []), ...(v.connectors ?? [])].some((x) => !!x.emit);

/** Identificadores de los componentes a los que apuntan conectores del bloque (necesitan un elemento localizable en la página). */
export const connectorTargets = (b: Pick<PageBlock, "vec">): string[] => [
  ...(b.vec?.connectors ?? []).flatMap((c) => [c.from, c.to]),
  ...(b.vec?.shapes ?? []).flatMap((s) => (s.maskOf ? [s.maskOf] : [])),
];
