/**
 * Edición directa de gráficos vectoriales (ES-040): operaciones puras sobre trazados (nodos y manejadores Bézier), listas de puntos,
 * anclajes de conectores, repartos radiales y recortes (máscaras). La interfaz del lienzo y la del inspector usan estas mismas
 * funciones, de modo que lo que hace una persona arrastrando lo puede repetir un agente con los mismos datos.
 */
import { VEC_LIMITS, safePath, type Pt, type Rect, type VecAnchor, type VecShape } from "./vector";

const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** Rango admitido para las coordenadas de una forma (en %), igual que el saneado. */
export const clampCoord = (n: number) => r2(clamp(n, -100, 200));

// ─── Trazados ───────────────────────────────────────────────────────

export type PathCmd = "M" | "L" | "C" | "Q" | "A" | "Z";
export interface PathSeg { c: PathCmd; n: number[] }
const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const MAX_SEGS = 120;

/** Trazado → segmentos con coordenadas absolutas (H, V, S y T se normalizan a L, C y Q). `undefined` si no se entiende. */
export function parsePath(d: string): PathSeg[] | undefined {
  const toks = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!toks) return undefined;
  const out: PathSeg[] = [];
  let i = 0;
  let cx = 0, cy = 0, sx = 0, sy = 0;
  let prev: PathSeg | undefined;
  let cmd = "";
  while (i < toks.length) {
    if (/^[A-Za-z]$/.test(toks[i])) { cmd = toks[i++]; if (cmd === "Z" || cmd === "z") { out.push({ c: "Z", n: [] }); cx = sx; cy = sy; prev = undefined; continue; } }
    else if (!cmd) return undefined;
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    const k = ARGS[up];
    if (k === undefined || i + k > toks.length) return undefined;
    const a = toks.slice(i, i + k).map(Number);
    if (a.some((v) => !Number.isFinite(v))) return undefined;
    i += k;
    if (out.length >= MAX_SEGS) return undefined;
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    let seg: PathSeg;
    if (up === "M") { seg = { c: "M", n: [a[0] + ox, a[1] + oy] }; sx = seg.n[0]; sy = seg.n[1]; cmd = rel ? "l" : "L"; }
    else if (up === "L") seg = { c: "L", n: [a[0] + ox, a[1] + oy] };
    else if (up === "H") seg = { c: "L", n: [a[0] + ox, cy] };
    else if (up === "V") seg = { c: "L", n: [cx, a[0] + oy] };
    else if (up === "C") seg = { c: "C", n: [a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy, a[4] + ox, a[5] + oy] };
    else if (up === "S") {
      const c1 = prev && prev.c === "C" ? [2 * cx - prev.n[2], 2 * cy - prev.n[3]] : [cx, cy];
      seg = { c: "C", n: [c1[0], c1[1], a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy] };
    } else if (up === "Q") seg = { c: "Q", n: [a[0] + ox, a[1] + oy, a[2] + ox, a[3] + oy] };
    else if (up === "T") {
      const c1 = prev && prev.c === "Q" ? [2 * cx - prev.n[0], 2 * cy - prev.n[1]] : [cx, cy];
      seg = { c: "Q", n: [c1[0], c1[1], a[0] + ox, a[1] + oy] };
    } else seg = { c: "A", n: [a[0], a[1], a[2], a[3], a[4], a[5] + ox, a[6] + oy] };
    out.push(seg);
    cx = seg.n[seg.n.length - 2];
    cy = seg.n[seg.n.length - 1];
    prev = seg;
  }
  return out.length && out[0].c === "M" ? out : undefined;
}

export function serializePath(segs: PathSeg[]): string {
  return segs.map((s) => (s.c === "Z" ? "Z" : `${s.c}${s.n.map(r2).join(" ")}`)).join(" ");
}

export interface PathHandle { si: number; ni: number; kind: "node" | "ctrl"; x: number; y: number; /** nodo al que se une un manejador */ anchor?: Pt }

/** Puntos editables de un trazado: nodos (extremos de cada tramo) y manejadores de curva con el nodo del que cuelgan. */
export function pathHandles(segs: PathSeg[]): PathHandle[] {
  const out: PathHandle[] = [];
  let last: Pt = { x: 0, y: 0 };
  segs.forEach((s, si) => {
    if (s.c === "Z") return;
    const e = { x: s.n[s.n.length - 2], y: s.n[s.n.length - 1] };
    if (s.c === "C") {
      out.push({ si, ni: 0, kind: "ctrl", x: s.n[0], y: s.n[1], anchor: last });
      out.push({ si, ni: 2, kind: "ctrl", x: s.n[2], y: s.n[3], anchor: e });
    } else if (s.c === "Q") out.push({ si, ni: 0, kind: "ctrl", x: s.n[0], y: s.n[1], anchor: e });
    out.push({ si, ni: s.n.length - 2, kind: "node", x: e.x, y: e.y });
    last = e;
  });
  return out;
}

/** Mueve un punto. Si es un nodo, arrastra con él sus manejadores para conservar la curva. */
export function movePathPoint(segs: PathSeg[], si: number, ni: number, x: number, y: number): PathSeg[] {
  const out = segs.map((s) => ({ c: s.c, n: s.n.slice() }));
  const s = out[si];
  if (!s || s.c === "Z") return segs;
  const px = clampCoord(x), py = clampCoord(y);
  const isNode = ni === s.n.length - 2;
  const dx = px - s.n[ni], dy = py - s.n[ni + 1];
  s.n[ni] = px; s.n[ni + 1] = py;
  if (isNode) {
    if (s.c === "C") { s.n[2] = clampCoord(s.n[2] + dx); s.n[3] = clampCoord(s.n[3] + dy); }
    const nx = out[si + 1];
    if (nx && nx.c === "C") { nx.n[0] = clampCoord(nx.n[0] + dx); nx.n[1] = clampCoord(nx.n[1] + dy); }
  }
  return out;
}

/** Quita el nodo de un tramo (no el inicial ni el cierre). El trazado debe conservar al menos un tramo además del inicio. */
export function removePathNode(segs: PathSeg[], si: number): PathSeg[] {
  const s = segs[si];
  if (!s || si === 0 || s.c === "Z" || segs.filter((q) => q.c !== "Z").length <= 2) return segs;
  return segs.filter((_, i) => i !== si);
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Punto del tramo `si` en el parámetro t (0-1). */
export function segPoint(segs: PathSeg[], si: number, t: number): Pt | undefined {
  const s = segs[si];
  const p0 = startOf(segs, si);
  if (!s || s.c === "Z" || s.c === "M" || !p0) return undefined;
  const e = { x: s.n[s.n.length - 2], y: s.n[s.n.length - 1] };
  if (s.c === "L" || s.c === "A") return { x: lerp(p0.x, e.x, t), y: lerp(p0.y, e.y, t) };
  const u = 1 - t;
  if (s.c === "Q") return { x: u * u * p0.x + 2 * u * t * s.n[0] + t * t * s.n[2], y: u * u * p0.y + 2 * u * t * s.n[1] + t * t * s.n[3] };
  return {
    x: u * u * u * p0.x + 3 * u * u * t * s.n[0] + 3 * u * t * t * s.n[2] + t * t * t * s.n[4],
    y: u * u * u * p0.y + 3 * u * u * t * s.n[1] + 3 * u * t * t * s.n[3] + t * t * t * s.n[5],
  };
}
function startOf(segs: PathSeg[], si: number): Pt | undefined {
  for (let i = si - 1; i >= 0; i--) { const s = segs[i]; if (s.c !== "Z") return { x: s.n[s.n.length - 2], y: s.n[s.n.length - 1] }; }
  return undefined;
}

/** Tramo y parámetro más cercanos a un punto (para añadir un nodo pulsando sobre la línea). */
export function nearestOnPath(segs: PathSeg[], p: Pt): { si: number; t: number; dist: number } | undefined {
  let best: { si: number; t: number; dist: number } | undefined;
  segs.forEach((s, si) => {
    if (s.c === "Z" || s.c === "M") return;
    for (let k = 1; k < 20; k++) {
      const q = segPoint(segs, si, k / 20);
      if (!q) continue;
      const dist = Math.hypot(q.x - p.x, q.y - p.y);
      if (!best || dist < best.dist) best = { si, t: k / 20, dist };
    }
  });
  return best;
}

/** Divide un tramo en dos por el parámetro t (De Casteljau): añade un nodo sin cambiar la forma. Los arcos no se dividen. */
export function splitPathSegment(segs: PathSeg[], si: number, t: number): PathSeg[] {
  const s = segs[si];
  const p0 = startOf(segs, si);
  if (!s || !p0 || (s.c !== "L" && s.c !== "C" && s.c !== "Q")) return segs;
  let a: PathSeg, b: PathSeg;
  if (s.c === "L") {
    const m = { x: lerp(p0.x, s.n[0], t), y: lerp(p0.y, s.n[1], t) };
    a = { c: "L", n: [m.x, m.y] }; b = { c: "L", n: s.n.slice() };
  } else if (s.c === "Q") {
    const q1 = { x: lerp(p0.x, s.n[0], t), y: lerp(p0.y, s.n[1], t) };
    const q2 = { x: lerp(s.n[0], s.n[2], t), y: lerp(s.n[1], s.n[3], t) };
    const m = { x: lerp(q1.x, q2.x, t), y: lerp(q1.y, q2.y, t) };
    a = { c: "Q", n: [q1.x, q1.y, m.x, m.y] }; b = { c: "Q", n: [q2.x, q2.y, s.n[2], s.n[3]] };
  } else {
    const p1 = { x: s.n[0], y: s.n[1] }, p2 = { x: s.n[2], y: s.n[3] }, p3 = { x: s.n[4], y: s.n[5] };
    const a1 = { x: lerp(p0.x, p1.x, t), y: lerp(p0.y, p1.y, t) };
    const a2 = { x: lerp(p1.x, p2.x, t), y: lerp(p1.y, p2.y, t) };
    const a3 = { x: lerp(p2.x, p3.x, t), y: lerp(p2.y, p3.y, t) };
    const b1 = { x: lerp(a1.x, a2.x, t), y: lerp(a1.y, a2.y, t) };
    const b2 = { x: lerp(a2.x, a3.x, t), y: lerp(a2.y, a3.y, t) };
    const m = { x: lerp(b1.x, b2.x, t), y: lerp(b1.y, b2.y, t) };
    a = { c: "C", n: [a1.x, a1.y, b1.x, b1.y, m.x, m.y] }; b = { c: "C", n: [b2.x, b2.y, a3.x, a3.y, p3.x, p3.y] };
  }
  const next = [...segs.slice(0, si), a, b, ...segs.slice(si + 1)].map((q) => ({ c: q.c, n: q.n.map(r2) }));
  return next.length > MAX_SEGS ? segs : next;
}

/** Operación de trazado sobre una forma `path`; devuelve la forma sin cambios si el resultado no fuera válido o excediera el límite. */
export function editPathShape(shape: VecShape, fn: (segs: PathSeg[]) => PathSeg[]): VecShape {
  const segs = shape.d ? parsePath(shape.d) : undefined;
  if (!segs) return shape;
  const d = safePath(serializePath(fn(segs)));
  return d && d !== shape.d ? { ...shape, d } : shape;
}

// ─── Listas de puntos (polígono, línea, flecha) ──────────────────────

export function movePoint(points: number[], i: number, x: number, y: number): number[] {
  const out = points.slice();
  out[i * 2] = clampCoord(x); out[i * 2 + 1] = clampCoord(y);
  return out;
}
/** Inserta un punto tras `i` (en el punto medio con el siguiente; en un polígono, el último se une con el primero). */
export function insertPoint(points: number[], i: number, closed: boolean, at?: Pt): number[] {
  const n = points.length / 2;
  if (n >= VEC_LIMITS.points) return points;
  const j = i + 1 < n ? i + 1 : closed ? 0 : -1;
  if (j < 0) return points;
  const p = at ?? { x: (points[i * 2] + points[j * 2]) / 2, y: (points[i * 2 + 1] + points[j * 2 + 1]) / 2 };
  const out = points.slice();
  out.splice(i * 2 + 2, 0, clampCoord(p.x), clampCoord(p.y));
  return out;
}
export function removePoint(points: number[], i: number, min: number): number[] {
  if (points.length / 2 <= min) return points;
  const out = points.slice();
  out.splice(i * 2, 2);
  return out;
}
/** Segmento de la lista más cercano a un punto (para insertar al pulsar sobre la línea). */
export function nearestSegment(points: number[], p: Pt, closed: boolean): number {
  const n = points.length / 2;
  let best = 0, bd = Infinity;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = { x: points[i * 2], y: points[i * 2 + 1] };
    const j = (i + 1) % n;
    const b = { x: points[j * 2], y: points[j * 2 + 1] };
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1;
    const t = clamp(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2, 0, 1);
    const d = Math.hypot(a.x + t * (b.x - a.x) - p.x, a.y + t * (b.y - a.y) - p.y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// ─── Conectores ──────────────────────────────────────────────────────

/** Lado del rectángulo más cercano a un punto (para anclar al soltar un extremo del conector sobre un módulo). */
export function nearestAnchor(r: Rect, p: Pt): Exclude<VecAnchor, "auto" | "c"> {
  const d = { t: Math.abs(p.y - r.y), b: Math.abs(p.y - (r.y + r.h)), l: Math.abs(p.x - r.x), r: Math.abs(p.x - (r.x + r.w)) };
  return (Object.keys(d) as Array<keyof typeof d>).reduce((a, k) => (d[k] < d[a] ? k : a), "t" as keyof typeof d);
}

// ─── Reparto radial ──────────────────────────────────────────────────

/** `count` copias de una forma (rectángulo o elipse) repartidas en círculo alrededor de (cx, cy) con el radio dado (en % de la sección). */
export function radialCopies(shape: VecShape, o: { count: number; cx: number; cy: number; radius: number; startAngle?: number; idPrefix: string }): VecShape[] {
  const n = Math.max(2, Math.min(24, Math.round(o.count)));
  const w = shape.w ?? 10, h = shape.h ?? 10;
  const out: VecShape[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((o.startAngle ?? -90) * Math.PI) / 180 + (i * 2 * Math.PI) / n;
    out.push({ ...shape, id: `${o.idPrefix}${i + 1}`, x: clampCoord(o.cx + Math.cos(a) * o.radius - w / 2), y: clampCoord(o.cy + Math.sin(a) * o.radius - h / 2), w, h });
  }
  return out;
}

// ─── Máscaras ────────────────────────────────────────────────────────

/** `clip-path` CSS de una forma máscara: sus medidas son % del propio módulo recortado (rectángulo, elipse y polígono). */
export function maskClipPath(s: VecShape): string | undefined {
  const f = (n: number) => `${r2(n)}%`;
  if (s.kind === "rect") return `inset(${f(s.y ?? 0)} ${f(100 - (s.x ?? 0) - (s.w ?? 0))} ${f(100 - (s.y ?? 0) - (s.h ?? 0))} ${f(s.x ?? 0)})`;
  if (s.kind === "ellipse") return `ellipse(${f((s.w ?? 0) / 2)} ${f((s.h ?? 0) / 2)} at ${f((s.x ?? 0) + (s.w ?? 0) / 2)} ${f((s.y ?? 0) + (s.h ?? 0) / 2)})`;
  if (s.kind === "polygon" && s.points && s.points.length >= 6) {
    const pts: string[] = [];
    for (let i = 0; i + 1 < s.points.length; i += 2) pts.push(`${f(s.points[i])} ${f(s.points[i + 1])}`);
    return `polygon(${pts.join(", ")})`;
  }
  return undefined;
}
