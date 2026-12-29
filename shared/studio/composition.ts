/**
 * Composición directa en el lienzo (ES-035/036, cierre): lógica PURA de arrastrar, redimensionar, ajustar a guías, alinear,
 * distribuir y escalar. No guarda nada propio: todo termina escrito en `block.pos` y `block.box` (ya registrados), por dispositivo.
 *
 * Las medidas llegan del lienzo en píxeles CSS del marco (sin el zoom del editor). Un desplazamiento en píxeles se convierte a la
 * unidad que ya tenga el valor (px, %, rem, em, vw, vh, dvh) con el contexto medido, para no cambiar lo que la persona eligió.
 */
import type { Device, PageBlock } from "../pageBlocks";
import { len, normalizeLen, type Len, type LenUnit } from "./lengths";
import { setBoxSpec, type BoxSpec, type Dim } from "./boxModel";
import { setPosSpec, type PosAnchor, type PosSpec } from "./position";
import { mapBlock } from "./tree";

export interface Rect { x: number; y: number; w: number; h: number }

/** Tamaños de referencia (px) para convertir unidades: contenedor, tipografía y ventana del lienzo. */
export interface UnitCtx { refW: number; refH: number; rem: number; em: number; vw: number; vh: number }
export const DEFAULT_CTX: UnitCtx = { refW: 1000, refH: 1000, rem: 16, em: 16, vw: 1000, vh: 800 };

type Axis = "x" | "y";

/** Píxeles → unidad (número sin redondear), o `null` si falta la referencia para esa unidad. */
function pxToUnit(px: number, u: LenUnit, axis: Axis, c: UnitCtx): number | null {
  switch (u) {
    case "px": return px;
    case "%": { const r = axis === "x" ? c.refW : c.refH; return r > 0 ? (px / r) * 100 : null; }
    case "rem": return c.rem > 0 ? px / c.rem : null;
    case "em": return c.em > 0 ? px / c.em : null;
    case "vw": return c.vw > 0 ? (px / c.vw) * 100 : null;
    default: return c.vh > 0 ? (px / c.vh) * 100 : null;
  }
}

/** Suma `deltaPx` a una medida respetando su unidad. Sin medida previa, en píxeles. */
export function addPx(l: Len | undefined, deltaPx: number, axis: Axis, c: UnitCtx): Len {
  const cur = l ?? len(0);
  const d = pxToUnit(deltaPx, cur.u, axis, c);
  if (d === null) return normalizeLen(len(cur.v + deltaPx, "px")) ?? len(0);
  return normalizeLen(len(cur.v + d, cur.u)) ?? cur;
}

/** Medida con valor absoluto en píxeles, expresada en la unidad indicada (o px). */
function lenFromPx(px: number, unit: LenUnit | undefined, axis: Axis, c: UnitCtx): Len {
  const u = unit ?? "px";
  const v = pxToUnit(px, u, axis, c);
  return normalizeLen(v === null ? len(px, "px") : len(v, u), "size") ?? len(Math.max(0, px), "px");
}

/** Columna y fila (l/c/r, t/c/b) de un anclaje, igual que `posDeclarations`. */
export function anchorAxes(a: PosAnchor | undefined): { col: "l" | "c" | "r"; row: "t" | "c" | "b" } {
  const k = a ?? "tl";
  const col = k[1] === "l" || k === "tl" || k === "bl" ? "l" : k === "tr" || k === "br" || k === "cr" ? "r" : "c";
  const row = k[0] === "t" ? "t" : k[0] === "b" ? "b" : "c";
  return { col, row };
}

/** ¿Se puede desplazar con el ratón? (el modo pegajoso se coloca por su distancia superior, no se arrastra) */
export const isDraggable = (spec: PosSpec | undefined): boolean => spec?.mode !== "sticky";

/**
 * Desplaza `dx`, `dy` píxeles (hacia la derecha y hacia abajo en pantalla). Un bloque normal pasa a «relativo» (sigue ocupando su
 * sitio en el flujo); absoluto y fijo respetan su anclaje (anclado a la derecha o abajo, el valor crece al revés).
 */
export function moveSpec(spec: PosSpec | undefined, dx: number, dy: number, c: UnitCtx): PosSpec {
  const s: PosSpec = { ...(spec ?? {}) };
  if (s.mode === "sticky") return s;
  if (!s.mode || s.mode === "static") s.mode = "relative";
  let sx = 1, sy = 1;
  if (s.mode === "absolute" || s.mode === "fixed") {
    const { col, row } = anchorAxes(s.anchor);
    if (col === "r") sx = -1;
    if (row === "b") sy = -1;
  }
  if (dx) s.x = addPx(s.x, dx * sx, "x", c);
  if (dy) s.y = addPx(s.y, dy * sy, "y", c);
  return s;
}

/** Anchura y/o altura nuevas (px tal como se ven) escritas en las dimensiones, en la unidad que ya tuvieran. */
export function resizeBoxSpec(spec: BoxSpec | undefined, size: { w?: number; h?: number }, c: UnitCtx): BoxSpec {
  const b: BoxSpec = { ...(spec ?? {}) };
  const unitOf = (d: Dim | undefined): LenUnit | undefined => (d?.kind === "len" ? d.len.u : undefined);
  if (size.w !== undefined) b.w = { kind: "len", len: lenFromPx(Math.max(1, size.w), unitOf(b.w), "x", c) };
  if (size.h !== undefined) b.h = { kind: "len", len: lenFromPx(Math.max(1, size.h), unitOf(b.h), "y", c) };
  return b;
}

/** Lo que se aplica a un bloque: desplazamiento y/o tamaño (px del lienzo) con el contexto de unidades medido. */
export interface LayoutPatch { dx?: number; dy?: number; w?: number; h?: number; ctx: UnitCtx }

/** Aplica un parche al dispositivo activo. Un bloque bloqueado no se toca. Sin cambios devuelve el mismo objeto. */
export function applyLayoutPatch(b: PageBlock, device: Device, p: LayoutPatch): PageBlock {
  if (b.locked) return b;
  let pos = b.pos;
  let box = b.box;
  const moves = !!(p.dx || p.dy);
  if (moves) {
    const cur = pos?.[device];
    if (!isDraggable(cur)) return b;
    pos = setPosSpec(pos, device, moveSpec(cur, p.dx ?? 0, p.dy ?? 0, p.ctx));
  }
  if (p.w !== undefined || p.h !== undefined) {
    // El tamaño visible incluye la escala de la transformación: el valor guardado es el de antes de escalar
    const sc = pos?.[device]?.scale ?? 1;
    box = setBoxSpec(box, device, resizeBoxSpec(box?.[device], { w: p.w === undefined ? undefined : p.w / sc, h: p.h === undefined ? undefined : p.h / sc }, p.ctx));
  }
  if (pos === b.pos && box === b.box) return b;
  const { pos: _p, box: _b, ...rest } = b as PageBlock & { pos?: unknown; box?: unknown };
  return { ...rest, ...(pos ? { pos } : {}), ...(box ? { box } : {}) } as PageBlock;
}

/** Aplica varios parches de una vez (un único cambio del documento). */
export function applyLayoutPatches(blocks: PageBlock[], device: Device, patches: Record<string, LayoutPatch>): PageBlock[] {
  let out = blocks;
  for (const id of Object.keys(patches)) out = mapBlock(out, id, (b) => applyLayoutPatch(b, device, patches[id]));
  return out;
}

// ── Guías y ajuste (snap) ──

/** Línea de guía: `v` vertical en `at` (x), `h` horizontal en `at` (y); de `from` a `to` en la otra dirección. */
export interface Guide { axis: "v" | "h"; at: number; from: number; to: number }

const xs = (r: Rect) => [r.x, r.x + r.w / 2, r.x + r.w];
const ys = (r: Rect) => [r.y, r.y + r.h / 2, r.y + r.h];

/** La mejor corrección (menor distancia ≤ umbral) entre unas líneas móviles y unas líneas objetivo. */
function bestSnap(mine: number[], lines: number[], th: number): number | null {
  let best: number | null = null;
  for (const m of mine) for (const t of lines) {
    const d = t - m;
    if (Math.abs(d) <= th && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best;
}

/** Guías de coincidencia tras mover `rect`: una por cada línea de un objetivo que coincide (±0,5 px) con una de `rect`. */
export function guidesFor(rect: Rect, targets: Rect[]): Guide[] {
  const out: Guide[] = [];
  const seen = new Set<string>();
  for (const t of targets) {
    for (const tx of xs(t)) if (xs(rect).some((m) => Math.abs(m - tx) <= 0.5)) {
      const k = `v${Math.round(tx * 2)}`;
      const g = out.find((q) => q.axis === "v" && Math.abs(q.at - tx) <= 0.5);
      if (g) { g.from = Math.min(g.from, t.y, rect.y); g.to = Math.max(g.to, t.y + t.h, rect.y + rect.h); }
      else if (!seen.has(k)) { seen.add(k); out.push({ axis: "v", at: tx, from: Math.min(t.y, rect.y), to: Math.max(t.y + t.h, rect.y + rect.h) }); }
    }
    for (const ty of ys(t)) if (ys(rect).some((m) => Math.abs(m - ty) <= 0.5)) {
      const g = out.find((q) => q.axis === "h" && Math.abs(q.at - ty) <= 0.5);
      if (g) { g.from = Math.min(g.from, t.x, rect.x); g.to = Math.max(g.to, t.x + t.w, rect.x + rect.w); }
      else out.push({ axis: "h", at: ty, from: Math.min(t.x, rect.x), to: Math.max(t.x + t.w, rect.x + rect.w) });
    }
  }
  return out;
}

/** Al mover `rect`: la corrección que lo pega a las líneas (bordes y centros) de los objetivos, y las guías resultantes. */
export function snapMove(rect: Rect, targets: Rect[], th = 6): { dx: number; dy: number; guides: Guide[] } {
  const dx = bestSnap(xs(rect), targets.flatMap(xs), th) ?? 0;
  const dy = bestSnap(ys(rect), targets.flatMap(ys), th) ?? 0;
  const moved = { ...rect, x: rect.x + dx, y: rect.y + dy };
  return { dx, dy, guides: guidesFor(moved, targets) };
}

// ── Redimensionado ──

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Rectángulo resultante de arrastrar una asa `dx`, `dy`. Con `ratio` conserva la proporción inicial. */
export function resizeRect(start: Rect, handle: Handle, dx: number, dy: number, o: { ratio?: boolean; min?: number } = {}): Rect {
  const min = o.min ?? 4;
  let x1 = start.x, y1 = start.y, x2 = start.x + start.w, y2 = start.y + start.h;
  if (handle.includes("w")) x1 += dx;
  if (handle.includes("e")) x2 += dx;
  if (handle.includes("n")) y1 += dy;
  if (handle.includes("s")) y2 += dy;
  const hasW = handle.includes("w"), hasN = handle.includes("n");
  const horiz = handle.includes("w") || handle.includes("e");
  const vert = handle.includes("n") || handle.includes("s");
  if (o.ratio && start.w > 0 && start.h > 0) {
    const r = start.w / start.h;
    const w1 = Math.max(min, x2 - x1), h1 = Math.max(min, y2 - y1);
    let nw: number, nh: number;
    if (horiz && vert) {
      const k = Math.abs(w1 / start.w - 1) >= Math.abs(h1 / start.h - 1) ? w1 / start.w : h1 / start.h;
      nw = Math.max(min, start.w * k); nh = nw / r;
    } else if (horiz) { nw = w1; nh = nw / r; }
    else { nh = h1; nw = nh * r; }
    if (hasW) x1 = x2 - nw; else x2 = x1 + nw;
    if (hasN) y1 = y2 - nh; else y2 = y1 + nh;
    return { x: x1, y: y1, w: nw, h: nh };
  }
  if (x2 - x1 < min) { if (hasW) x1 = x2 - min; else x2 = x1 + min; }
  if (y2 - y1 < min) { if (hasN) y1 = y2 - min; else y2 = y1 + min; }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Redimensiona y ajusta los bordes que se mueven a las líneas de los objetivos (solo sin proporción bloqueada). */
export function snapResize(start: Rect, handle: Handle, dx: number, dy: number, targets: Rect[], th = 6): { rect: Rect; guides: Guide[] } {
  const raw = resizeRect(start, handle, dx, dy);
  let { x, y, w, h } = raw;
  const tx = targets.flatMap(xs), ty = targets.flatMap(ys);
  if (handle.includes("e")) { const d = bestSnap([x + w], tx, th); if (d) w += d; }
  if (handle.includes("w")) { const d = bestSnap([x], tx, th); if (d) { x += d; w -= d; } }
  if (handle.includes("s")) { const d = bestSnap([y + h], ty, th); if (d) h += d; }
  if (handle.includes("n")) { const d = bestSnap([y], ty, th); if (d) { y += d; h -= d; } }
  const rect = { x, y, w: Math.max(4, w), h: Math.max(4, h) };
  return { rect, guides: guidesFor(rect, targets) };
}

// ── Alinear y distribuir ──

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vmiddle" | "bottom";
export const ALIGN_MODES: readonly AlignMode[] = ["left", "hcenter", "right", "top", "vmiddle", "bottom"];
export interface Delta { dx: number; dy: number }

/** Anchos de borde y relleno (px) de un contenedor, para obtener su ÁREA ÚTIL (caja de contenido). */
export interface BoxEdges { top: number; right: number; bottom: number; left: number }

/** Caja de contenido de un contenedor: su rectángulo menos borde y relleno. Nunca devuelve tamaños negativos. */
export function contentRect(outer: Rect, padding: BoxEdges, border: BoxEdges): Rect {
  const l = padding.left + border.left, t = padding.top + border.top;
  return {
    x: outer.x + l, y: outer.y + t,
    w: Math.max(0, outer.w - l - padding.right - border.right),
    h: Math.max(0, outer.h - t - padding.bottom - border.bottom),
  };
}

/** Un contenedor medido sin caja propia (p. ej. `display: contents`, 0 × 0) no sirve de referencia. */
export const isUsableContainer = (c: Rect | undefined): c is Rect => !!c && c.w > 0 && c.h >= 0 && Number.isFinite(c.x + c.w);

export function unionRect(rects: Rect[]): Rect {
  const x1 = Math.min(...rects.map((r) => r.x)), y1 = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w)), y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Desplazamientos para alinear. Con dos o más elementos se alinean entre sí (sobre su conjunto); con uno, a su contenedor. */
export function alignDeltas(rects: Rect[], mode: AlignMode, container?: Rect): Delta[] {
  if (!rects.length) return [];
  const ref = rects.length > 1 ? unionRect(rects) : container;
  // Sin contenedor útil (anchura 0) no se mueve nada: centrar sobre un contenedor sin caja daría -(ancho/2)
  if (!ref || (rects.length === 1 && !isUsableContainer(ref))) return rects.map(() => ({ dx: 0, dy: 0 }));
  return rects.map((r) => {
    switch (mode) {
      case "left": return { dx: ref.x - r.x, dy: 0 };
      case "hcenter": return { dx: ref.x + ref.w / 2 - (r.x + r.w / 2), dy: 0 };
      case "right": return { dx: ref.x + ref.w - (r.x + r.w), dy: 0 };
      case "top": return { dx: 0, dy: ref.y - r.y };
      case "vmiddle": return { dx: 0, dy: ref.y + ref.h / 2 - (r.y + r.h / 2) };
      default: return { dx: 0, dy: ref.y + ref.h - (r.y + r.h) };
    }
  });
}

/** Reparte con huecos iguales entre el primero y el último (en el eje pedido). Necesita tres o más elementos. */
export function distributeDeltas(rects: Rect[], axis: "h" | "v"): Delta[] {
  const zero = rects.map(() => ({ dx: 0, dy: 0 }));
  if (rects.length < 3) return zero;
  const pos = (r: Rect) => (axis === "h" ? r.x : r.y);
  const size = (r: Rect) => (axis === "h" ? r.w : r.h);
  const order = rects.map((_, i) => i).sort((a, b) => pos(rects[a]) - pos(rects[b]));
  const first = rects[order[0]], last = rects[order[order.length - 1]];
  const span = pos(last) + size(last) - pos(first);
  const total = order.reduce((s, i) => s + size(rects[i]), 0);
  const gap = (span - total) / (order.length - 1);
  const out = zero.slice();
  let cursor = pos(first) + size(first) + gap;
  for (let k = 1; k < order.length - 1; k++) {
    const i = order[k];
    const d = cursor - pos(rects[i]);
    out[i] = axis === "h" ? { dx: d, dy: 0 } : { dx: 0, dy: d };
    cursor += size(rects[i]) + gap;
  }
  return out;
}

// ── Escalado proporcional ──

export const SCALE_RANGE = { min: 0.1, max: 10 } as const;

const scaleLen = (l: Len | undefined, f: number, kind: "offset" | "size"): Len | undefined => (l && l.u === "px" ? normalizeLen(len(l.v * f, "px"), kind) ?? l : l);
const scaleDim = (d: Dim | undefined, f: number): Dim | undefined => (d && d.kind === "len" && d.len.u === "px" ? { kind: "len", len: scaleLen(d.len, f, "size") ?? d.len } : d);

/** Escala las medidas en px de posición (x, y) y dimensiones de un bloque, en el dispositivo indicado. Lo demás no cambia. */
export function scaleBlockLayout(b: PageBlock, device: Device, factor: number): PageBlock {
  if (b.locked || !Number.isFinite(factor) || factor <= 0 || factor === 1) return b;
  const f = Math.min(SCALE_RANGE.max, Math.max(SCALE_RANGE.min, factor));
  let pos = b.pos;
  let box = b.box;
  const p = pos?.[device];
  if (p && (p.x || p.y)) pos = setPosSpec(pos, device, { ...p, ...(p.x ? { x: scaleLen(p.x, f, "offset") } : {}), ...(p.y ? { y: scaleLen(p.y, f, "offset") } : {}) });
  const bx = box?.[device];
  if (bx) {
    const next: BoxSpec = { ...bx };
    for (const k of ["w", "h", "minW", "maxW", "minH", "maxH"] as const) {
      const d = scaleDim(bx[k], f);
      if (d) next[k] = d;
    }
    box = setBoxSpec(box, device, next);
  }
  if (pos === b.pos && box === b.box) return b;
  const { pos: _p, box: _b, ...rest } = b as PageBlock & { pos?: unknown; box?: unknown };
  return { ...rest, ...(pos ? { pos } : {}), ...(box ? { box } : {}) } as PageBlock;
}

/** Escala la composición formada por los bloques `ids` (cada uno, sus propias medidas en px). */
export function scaleComposition(blocks: PageBlock[], ids: readonly string[], device: Device, factor: number): PageBlock[] {
  let out = blocks;
  for (const id of ids) out = mapBlock(out, id, (b) => scaleBlockLayout(b, device, factor));
  return out;
}

/** Ids de un bloque y de todo lo que lleva dentro (para escalar una sección completa). */
export function subtreeIds(b: PageBlock): string[] {
  const out = [b.id];
  const cols = (b as { type: string; data?: { columns?: Array<{ blocks?: PageBlock[] }> } }).data?.columns;
  if (b.type === "section" && Array.isArray(cols)) for (const c of cols) for (const ch of c.blocks ?? []) out.push(...subtreeIds(ch));
  return out;
}

// ── Distribución circular de la selección ──

/**
 * Reparte los bloques `ids` en círculo alrededor del centro de su contenedor (absolutos, anclados al centro), en el dispositivo
 * indicado: el primero arriba (o en `startDeg`), en sentido horario. Con `centerId`, ese bloque se queda en el centro y los demás
 * forman el anillo. Conserva el resto de la posición de cada bloque (profundidad, rotación…). Los bloqueados no se tocan.
 */
export function distributeCircular(blocks: PageBlock[], ids: readonly string[], device: Device, o: { radius: number; startDeg?: number; centerId?: string }): PageBlock[] {
  const radius = Math.max(0, Math.min(2000, Number.isFinite(o.radius) ? o.radius : 0));
  const ring = ids.filter((id) => id !== o.centerId);
  const n = ring.length;
  let out = blocks;
  const place = (id: string, x: number, y: number) => {
    out = mapBlock(out, id, (b) => {
      if (b.locked) return b;
      const pos = setPosSpec(b.pos, device, { ...(b.pos?.[device] ?? {}), mode: "absolute", anchor: "c", x: len(Math.round(x * 100) / 100), y: len(Math.round(y * 100) / 100) });
      const { pos: _p, ...rest } = b as PageBlock & { pos?: unknown };
      return { ...rest, ...(pos ? { pos } : {}) } as PageBlock;
    });
  };
  ring.forEach((id, i) => {
    const a = (((o.startDeg ?? -90) + (360 / Math.max(1, n)) * i) * Math.PI) / 180;
    place(id, Math.cos(a) * radius, Math.sin(a) * radius);
  });
  if (o.centerId && ids.includes(o.centerId)) place(o.centerId, 0, 0);
  return out;
}
