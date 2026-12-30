/**
 * Elephant Studio ES-048 (cierre): análisis de la comparación con la referencia. PURO (búferes RGBA, sin DOM).
 *
 * Todo son HEURÍSTICAS sobre píxeles, no lectura del DOM: sirven para orientar al diseñador («aquí el color difiere un 9 %»,
 * «esta zona está 12 px más abajo», «parece que falta una imagen»), no para certificar. Cada umbral está en `TH` y se documenta
 * en `docs/studio/COMPARADOR_REFERENCIA_FASE2.md`. Las coordenadas son píxeles de la imagen normalizada al ancho común.
 */
import { DEFAULT_BLOCK_STYLE, type BlockStyle, type PageBlock } from "../pageBlocks";
import type { CmpRect, Rgba } from "./refCompare";

export const TH = {
  /** Diferencia de color medio (0-100 %) a partir de la cual se avisa */
  colorPct: 6,
  /** Desplazamiento (px) del contenido a partir del cual se avisa de alineación */
  alignPx: 4,
  /** Diferencia relativa de tamaño del contenido a partir de la cual se avisa */
  sizePct: 8,
  /** Diferencia relativa de la altura de línea de texto a partir de la cual se avisa de tipografía */
  linePct: 15,
  /** Tamaño mínimo (celdas) de una zona «foto» para hablar de imagen ausente */
  photoCells: 6,
  /** Una celda es «foto» si su desviación de luminancia supera esto y la tinta cubre más de `photoInk` */
  photoStd: 22,
  photoInk: 0.6,
  /** Una celda es «lisa» por debajo de esta desviación */
  flatStd: 6,
  /** Distancia por canal para considerar un píxel «tinta» respecto al fondo de la zona */
  ink: 40,
} as const;

export const SECTION_MIN_HEIGHT = 48;
export const SECTION_FALLBACK_BAND = 800;
const CELL = 16;

const px = (i: Rgba, x: number, y: number): [number, number, number] => { const o = (y * i.width + x) * 4; return [i.data[o], i.data[o + 1], i.data[o + 2]]; };
const hex = (c: [number, number, number]): string => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const lum = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;
const q = (v: number): number => v >> 4;

/** Recorte válido de un rectángulo dentro de una imagen, o null si queda vacío. */
export function clipRect(r: CmpRect, w: number, h: number): CmpRect | null {
  const x0 = Math.max(0, Math.floor(r.x)); const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(w, Math.ceil(r.x + r.width)); const y1 = Math.min(h, Math.ceil(r.y + r.height));
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** Color dominante (cuantizado a 4 bits por canal) de una zona: el fondo. */
export function dominantColor(img: Rgba, r: CmpRect): [number, number, number] {
  const c = clipRect(r, img.width, img.height);
  if (!c) return [0, 0, 0];
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  const step = Math.max(1, Math.floor(Math.sqrt((c.width * c.height) / 40000)));
  for (let y = c.y; y < c.y + c.height; y += step) for (let x = c.x; x < c.x + c.width; x += step) {
    const [R, G, B] = px(img, x, y);
    const k = (q(R) << 8) | (q(G) << 4) | q(B);
    const e = counts.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += R; e.g += G; e.b += B;
    counts.set(k, e);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  counts.forEach((e) => { if (!best || e.n > best.n) best = e; });
  const b = best as { n: number; r: number; g: number; b: number } | null;
  return b ? [b.r / b.n, b.g / b.n, b.b / b.n] : [0, 0, 0];
}

function meanColor(img: Rgba, r: CmpRect): [number, number, number] {
  const c = clipRect(r, img.width, img.height);
  if (!c) return [0, 0, 0];
  let R = 0; let G = 0; let B = 0; let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((c.width * c.height) / 40000)));
  for (let y = c.y; y < c.y + c.height; y += step) for (let x = c.x; x < c.x + c.width; x += step) { const p = px(img, x, y); R += p[0]; G += p[1]; B += p[2]; n++; }
  return n ? [R / n, G / n, B / n] : [0, 0, 0];
}

/** Distancia entre dos colores en % (0 = iguales, 100 = negro frente a blanco). */
export const colorDeltaPct = (a: [number, number, number], b: [number, number, number]): number =>
  Math.round((Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / Math.hypot(255, 255, 255)) * 1000) / 10;

interface Ink { bounds: CmpRect | null; rows: number[]; density: number }

/** Tinta de una zona: lo que se aparta del fondo. Devuelve su recuadro, las filas con tinta y su densidad. */
function inkOf(img: Rgba, r: CmpRect, bg: [number, number, number]): Ink {
  const c = clipRect(r, img.width, img.height);
  if (!c) return { bounds: null, rows: [], density: 0 };
  let x0 = Infinity; let y0 = Infinity; let x1 = -1; let y1 = -1; let n = 0;
  const rows: number[] = [];
  for (let y = c.y; y < c.y + c.height; y++) {
    let rowInk = 0;
    for (let x = c.x; x < c.x + c.width; x++) {
      const [R, G, B] = px(img, x, y);
      if (Math.abs(R - bg[0]) > TH.ink || Math.abs(G - bg[1]) > TH.ink || Math.abs(B - bg[2]) > TH.ink) {
        rowInk++; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
      }
    }
    rows.push(rowInk);
    if (rowInk) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return { bounds: x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, rows, density: n / (c.width * c.height) };
}

/** Líneas de texto probables: tramos seguidos de filas con tinta. Altura de línea mediana y paso mediano entre líneas. */
export function textLines(rows: number[]): { count: number; height: number; pitch: number } {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= rows.length; i++) {
    const on = i < rows.length && rows[i] > 0;
    if (on && start < 0) start = i;
    if (!on && start >= 0) { if (i - start >= 3) runs.push([start, i - 1]); start = -1; }
  }
  const med = (v: number[]) => { if (!v.length) return 0; const s = v.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  return { count: runs.length, height: med(runs.map((r) => r[1] - r[0] + 1)), pitch: med(runs.slice(1).map((r, i) => r[0] - runs[i][0])) };
}

export type FindingKind = "color" | "background" | "alignment" | "size" | "typography" | "missingImage" | "extraImage";
export interface Finding { kind: FindingKind; /** Números para el mensaje (ya redondeados) */ a: number; b: number; dx?: number; dy?: number }
export interface RegionAnalysis {
  rect: CmpRect;
  matchPercent: number;
  meanA: string; meanB: string;
  bgA: string; bgB: string;
  boundsA: CmpRect | null; boundsB: CmpRect | null;
  linesA: { count: number; height: number; pitch: number }; linesB: { count: number; height: number; pitch: number };
  findings: Finding[];
}

/** Análisis de una zona (sección o componente) en las dos imágenes ya normalizadas al mismo ancho. */
export function analyzeRegion(a: Rgba, b: Rgba, rect: CmpRect, tol: number): RegionAnalysis {
  const c = clipRect(rect, Math.min(a.width, b.width), Math.max(a.height, b.height));
  const empty: RegionAnalysis = { rect, matchPercent: 100, meanA: "#000000", meanB: "#000000", bgA: "#000000", bgB: "#000000", boundsA: null, boundsB: null, linesA: { count: 0, height: 0, pitch: 0 }, linesB: { count: 0, height: 0, pitch: 0 }, findings: [] };
  if (!c) return empty;
  const ca = clipRect(c, a.width, a.height); const cb = clipRect(c, b.width, b.height);
  // Coincidencia píxel a píxel con la misma regla que la comparación (lo que una imagen no cubre cuenta como distinto)
  let diff = 0;
  for (let y = c.y; y < c.y + c.height; y++) for (let x = c.x; x < c.x + c.width; x++) {
    if (y >= a.height || y >= b.height) { diff++; continue; }
    const pa = px(a, x, y); const pb = px(b, x, y);
    if (Math.abs(pa[0] - pb[0]) > tol || Math.abs(pa[1] - pb[1]) > tol || Math.abs(pa[2] - pb[2]) > tol) diff++;
  }
  const findings: Finding[] = [];
  if (!ca || !cb) {
    findings.push({ kind: ca ? "missingImage" : "extraImage", a: 0, b: 0 });
    return { ...empty, matchPercent: Math.round((1 - diff / (c.width * c.height)) * 10000) / 100, findings };
  }
  const mA = meanColor(a, ca); const mB = meanColor(b, cb);
  const bgA = dominantColor(a, ca); const bgB = dominantColor(b, cb);
  const inkA = inkOf(a, ca, bgA); const inkB = inkOf(b, cb, bgB);
  const lA = textLines(inkA.rows); const lB = textLines(inkB.rows);
  const dBg = colorDeltaPct(bgA, bgB); const dMean = colorDeltaPct(mA, mB);
  if (dBg >= TH.colorPct) findings.push({ kind: "background", a: dBg, b: 0 });
  else if (dMean >= TH.colorPct) findings.push({ kind: "color", a: dMean, b: 0 });
  if (inkA.bounds && inkB.bounds) {
    const A = inkA.bounds; const B = inkB.bounds;
    const dx = B.x - A.x; const dy = B.y - A.y;
    const dcx = B.x + B.width / 2 - (A.x + A.width / 2);
    if (Math.abs(dx) >= TH.alignPx || Math.abs(dy) >= TH.alignPx || Math.abs(dcx) >= TH.alignPx) findings.push({ kind: "alignment", a: Math.round(dx), b: Math.round(dy), dx: Math.round(dcx) });
    const dw = (B.width - A.width) / Math.max(1, A.width) * 100; const dh = (B.height - A.height) / Math.max(1, A.height) * 100;
    if (Math.abs(dw) >= TH.sizePct || Math.abs(dh) >= TH.sizePct) findings.push({ kind: "size", a: Math.round(dw), b: Math.round(dh) });
  }
  if (lA.count && lB.count) {
    const dl = lA.height ? Math.abs(lB.height - lA.height) / lA.height * 100 : 0;
    const dp = lA.pitch && lB.pitch ? Math.abs(lB.pitch - lA.pitch) / lA.pitch * 100 : 0;
    if (dl >= TH.linePct || dp >= TH.linePct || lA.count !== lB.count) findings.push({ kind: "typography", a: Math.round(lA.height * 10) / 10, b: Math.round(lB.height * 10) / 10, dx: lA.count, dy: lB.count });
  }
  return {
    rect: c, matchPercent: Math.round((1 - diff / (c.width * c.height)) * 10000) / 100,
    meanA: hex(mA), meanB: hex(mB), bgA: hex(bgA), bgB: hex(bgB), boundsA: inkA.bounds, boundsB: inkB.bounds, linesA: lA, linesB: lB, findings,
  };
}

// ─── Imágenes ausentes ───────────────────────────────────────────────────────

type CellClass = 0 | 1 | 2; // 0 lisa, 1 texto/otra cosa, 2 foto
function classifyCells(img: Rgba, cols: number, rows: number): Uint8Array {
  const out = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const r = clipRect({ x: cx * CELL, y: cy * CELL, width: CELL, height: CELL }, img.width, img.height);
    if (!r) continue;
    let s = 0; let s2 = 0; let n = 0;
    for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) { const p = px(img, x, y); const l = lum(p[0], p[1], p[2]); s += l; s2 += l * l; n++; }
    const std = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    let cls: CellClass = 1;
    if (std < TH.flatStd) cls = 0;
    else if (std > TH.photoStd) {
      const ink = inkOf(img, r, dominantColor(img, r)).density;
      if (ink > TH.photoInk) cls = 2;
    }
    out[cy * cols + cx] = cls;
  }
  return out;
}

export interface MissingImage { rect: CmpRect; kind: "missing" | "extra" }

/**
 * Zonas donde una imagen tiene una foto (textura densa) y la otra no: la foto falta (`missing`: está en la referencia y no en Studio)
 * o sobra (`extra`). Heurística por celdas de 16 px; ignora zonas pequeñas (`TH.photoCells`).
 */
export function findMissingImages(ref: Rgba, studio: Rgba): MissingImage[] {
  const width = ref.width; const height = Math.min(ref.height, studio.height);
  if (width !== studio.width || height < CELL) return [];
  const cols = Math.ceil(width / CELL); const rows = Math.ceil(height / CELL);
  const A = classifyCells(ref, cols, rows); const B = classifyCells({ ...studio, height }, cols, rows);
  const out: MissingImage[] = [];
  for (const kind of ["missing", "extra"] as const) {
    const on = (k: number) => (kind === "missing" ? A[k] === 2 && B[k] !== 2 : B[k] === 2 && A[k] !== 2);
    const seen = new Uint8Array(cols * rows);
    for (let s = 0; s < cols * rows; s++) {
      if (seen[s] || !on(s)) continue;
      const stack = [s]; seen[s] = 1; let n = 0; let x0 = cols; let y0 = rows; let x1 = -1; let y1 = -1;
      while (stack.length) {
        const k = stack.pop() as number; n++;
        const cx = k % cols; const cy = Math.floor(k / cols);
        if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
        for (const nb of [cx > 0 ? k - 1 : -1, cx < cols - 1 ? k + 1 : -1, cy > 0 ? k - cols : -1, cy < rows - 1 ? k + cols : -1]) if (nb >= 0 && !seen[nb] && on(nb)) { seen[nb] = 1; stack.push(nb); }
      }
      if (n >= TH.photoCells) out.push({ kind, rect: { x: x0 * CELL, y: y0 * CELL, width: Math.min(width, (x1 + 1) * CELL) - x0 * CELL, height: Math.min(height, (y1 + 1) * CELL) - y0 * CELL } });
    }
  }
  return out.sort((p, r) => r.rect.width * r.rect.height - p.rect.width * p.rect.height);
}

// ─── Secciones ───────────────────────────────────────────────────────────────

/**
 * Secciones de una página por cambio de color de fondo: cada fila se resume por su color dominante (4 bits por canal); una
 * sección nueva empieza cuando ese color cambia y se mantiene al menos `SECTION_MIN_HEIGHT` filas. Sin cambios claros en una página
 * larga, bandas iguales. Devuelve rangos verticales [y, y+height).
 */
export function detectSections(img: Rgba): Array<{ y: number; height: number }> {
  const key = new Int32Array(img.height);
  for (let y = 0; y < img.height; y++) {
    const counts = new Map<number, number>();
    const step = Math.max(1, Math.floor(img.width / 64));
    for (let x = 0; x < img.width; x += step) { const p = px(img, x, y); const k = (q(p[0]) << 8) | (q(p[1]) << 4) | q(p[2]); counts.set(k, (counts.get(k) ?? 0) + 1); }
    let best = 0; let bn = -1;
    counts.forEach((n, k) => { if (n > bn) { bn = n; best = k; } });
    key[y] = best;
  }
  const starts: number[] = [0];
  let cur = key[0];
  for (let y = 1; y < img.height; y++) {
    if (key[y] === cur) continue;
    let stable = 0;
    for (let t = y; t < Math.min(img.height, y + SECTION_MIN_HEIGHT) && key[t] === key[y]; t++) stable++;
    if (stable >= Math.min(SECTION_MIN_HEIGHT, img.height - y) && y - starts[starts.length - 1] >= SECTION_MIN_HEIGHT) { starts.push(y); cur = key[y]; }
    else if (stable >= Math.min(SECTION_MIN_HEIGHT, img.height - y)) cur = key[y];
  }
  let out = starts.map((y, i) => ({ y, height: (i + 1 < starts.length ? starts[i + 1] : img.height) - y }));
  if (out.length === 1 && img.height > SECTION_FALLBACK_BAND * 1.5) {
    const n = Math.round(img.height / SECTION_FALLBACK_BAND);
    out = Array.from({ length: n }, (_, i) => ({ y: Math.round((i * img.height) / n), height: Math.round(((i + 1) * img.height) / n) - Math.round((i * img.height) / n) }));
  }
  return out;
}

export interface SectionRow { index: number; refY: number; refHeight: number; studioY: number | null; studioHeight: number | null; dy: number | null; dh: number | null; analysis: RegionAnalysis }

/** Comparación por sección: las secciones de la referencia, la que les corresponde en Studio (misma posición en la lista) y su análisis. */
export function compareBySection(ref: Rgba, studio: Rgba, tol: number): SectionRow[] {
  const sa = detectSections(ref); const sb = detectSections(studio);
  return sa.map((s, i) => {
    const m = sb.length === sa.length ? sb[i] : null;
    return {
      index: i + 1, refY: s.y, refHeight: s.height, studioY: m ? m.y : null, studioHeight: m ? m.height : null,
      dy: m ? m.y - s.y : null, dh: m ? m.height - s.height : null,
      analysis: analyzeRegion(ref, studio, { x: 0, y: s.y, width: ref.width, height: s.height }, tol),
    };
  });
}

// ─── Medidas ─────────────────────────────────────────────────────────────────

export interface Distance { dx: number; dy: number; length: number }
/** Distancia entre dos puntos, en píxeles del dispositivo (`scale` = ancho del dispositivo / ancho de la imagen normalizada). */
export function measureDistance(p: { x: number; y: number }, q2: { x: number; y: number }, scale = 1): Distance {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const dx = Math.round(Math.abs(q2.x - p.x) * k * 10) / 10; const dy = Math.round(Math.abs(q2.y - p.y) * k * 10) / 10;
  return { dx, dy, length: Math.round(Math.hypot(dx, dy) * 10) / 10 };
}

// ─── Inspector de referencia (capturas hechas por el servidor) ───────────────

/** Propiedades visuales calculadas que el servidor devuelve de cada elemento de la captura (lista cerrada; sin textos del sitio). */
export const COMPUTED_KEYS = ["color", "backgroundColor", "fontFamily", "fontSize", "fontWeight", "lineHeight", "textAlign", "borderRadius", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "marginBottom", "letterSpacing", "boxShadow"] as const;
export type ComputedKey = (typeof COMPUTED_KEYS)[number];
export interface RefElement { tag: string; x: number; y: number; width: number; height: number; style: Partial<Record<ComputedKey, string>> }
export const REF_ELEMENTS_MAX = 600;

/** Sanea la lista que llega del servidor: cajas finitas y solo las claves permitidas, textos acotados. */
export function normalizeRefElements(raw: unknown): RefElement[] {
  if (!Array.isArray(raw)) return [];
  const out: RefElement[] = [];
  for (const e of raw.slice(0, REF_ELEMENTS_MAX)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    const nums = [o.x, o.y, o.width, o.height].map((v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : NaN));
    if (nums.some((n) => Number.isNaN(n)) || nums[2] <= 0 || nums[3] <= 0) continue;
    const style: Partial<Record<ComputedKey, string>> = {};
    const s = (o.style && typeof o.style === "object" ? o.style : {}) as Record<string, unknown>;
    for (const k of COMPUTED_KEYS) if (typeof s[k] === "string") style[k] = (s[k] as string).slice(0, 120);
    out.push({ tag: typeof o.tag === "string" ? o.tag.replace(/[^a-z0-9-]/gi, "").slice(0, 20).toLowerCase() : "div", x: nums[0], y: nums[1], width: nums[2], height: nums[3], style });
  }
  return out;
}

/** El elemento más pequeño que contiene el punto (coordenadas de la captura en px del dispositivo). */
export function elementAt(list: readonly RefElement[], x: number, y: number): RefElement | null {
  let best: RefElement | null = null;
  for (const e of list) {
    if (x < e.x || y < e.y || x > e.x + e.width || y > e.y + e.height) continue;
    if (!best || e.width * e.height < best.width * best.height) best = e;
  }
  return best;
}

/** `rgb(…)`/`rgba(…)` calculado por el navegador → `#rrggbb` (o null si es transparente o no se entiende). */
export function cssColorToHex(css: string | undefined): string | null {
  const m = /^rgba?\(\s*(\d{1,3})[,\s]+(\d{1,3})[,\s]+(\d{1,3})(?:[,\s/]+([\d.]+))?\s*\)$/.exec((css ?? "").trim());
  if (!m) return null;
  if (m[4] !== undefined && Number(m[4]) === 0) return null;
  return hex([Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])]);
}

export type NativeProp = "textColor" | "accentColor" | "background";
/** Propiedades del estilo de un bloque de Studio que se pueden rellenar con lo calculado (solo colores; el resto no tiene equivalente exacto). */
export function nativeFromComputed(e: RefElement): Array<{ prop: NativeProp; value: string; from: ComputedKey }> {
  const out: Array<{ prop: NativeProp; value: string; from: ComputedKey }> = [];
  const t = cssColorToHex(e.style.color); const b = cssColorToHex(e.style.backgroundColor);
  if (t) { out.push({ prop: "textColor", value: t, from: "color" }); out.push({ prop: "accentColor", value: t, from: "color" }); }
  if (b) out.push({ prop: "background", value: b, from: "backgroundColor" });
  return out;
}

// ─── Registro histórico (en este navegador) ──────────────────────────────────

export const HISTORY_MAX = 30;
export interface HistoryEntry { at: string; device: "mobile" | "tablet" | "desktop"; title: string; matchPercent: number; differentPixels: number; totalPixels: number; tolerance: number; regions: number; excluded: number; findings: number }

export function normalizeHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: HistoryEntry[] = [];
  const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : null);
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    const device = o.device === "mobile" || o.device === "tablet" || o.device === "desktop" ? o.device : null;
    const m = n(o.matchPercent, 100); const d = n(o.differentPixels, 1e9); const t = n(o.totalPixels, 1e9); const tol = n(o.tolerance, 50);
    if (!device || m === null || d === null || t === null || tol === null || typeof o.at !== "string" || Number.isNaN(Date.parse(o.at))) continue;
    out.push({ at: new Date(o.at).toISOString(), device, title: typeof o.title === "string" ? o.title.slice(0, 80) : "", matchPercent: m, differentPixels: d, totalPixels: t, tolerance: tol, regions: n(o.regions, 1e6) ?? 0, excluded: n(o.excluded, 1000) ?? 0, findings: n(o.findings, 1e6) ?? 0 });
  }
  return out.slice(0, HISTORY_MAX);
}
/** Añade una entrada la primera (la más reciente) respetando el tope. */
export const pushHistory = (list: HistoryEntry[], e: HistoryEntry): HistoryEntry[] => [e, ...list].slice(0, HISTORY_MAX);

/** Acción explícita del diseñador: traslada un color calculado de la referencia al estilo del bloque (solo colores válidos `#rrggbb`). */
export function applyNativeColor<B extends PageBlock>(block: B, prop: NativeProp, value: string): B {
  if (!/^#[0-9a-f]{6}$/i.test(value)) return block;
  const style = { ...DEFAULT_BLOCK_STYLE, ...block.style } as BlockStyle;
  if (prop === "background") { style.background = "color"; style.bgColor = value; }
  else style[prop] = value;
  return { ...block, style } as B;
}
