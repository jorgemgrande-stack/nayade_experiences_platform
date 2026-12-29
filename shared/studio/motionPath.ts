/**
 * Trayectorias de movimiento (ES-042): un trazado de curvas (órdenes M L H V C S Q T Z, sin arcos) por el que un componente se
 * desplaza durante su animación. Se muestrea a una polilínea para calcular el desplazamiento en cada instante, de modo que el CSS
 * resultante solo lleva números (`translate: Xpx Ypx`) y no depende de que el navegador admita `offset-path`.
 * Las coordenadas son píxeles relativos al punto de partida (el primer punto del trazado es el origen: el componente empieza
 * donde está). Puro (sin DOM).
 */
export interface MPt { x: number; y: number }

export const MOTION_PATH_MAX_CHARS = 800;
const PATH_RE = /^[MmLlHhVvCcSsQqTtZz0-9eE+\-.,\s]+$/;
const CMD_ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, z: 0 };
const STEPS = 14;
const MAX_POINTS = 600;

/** Trazado de trayectoria seguro (solo órdenes de dibujo sin arcos, números y separadores) y que se puede recorrer, o `undefined`. */
export function normalizeMotionPath(d: unknown): string | undefined {
  if (typeof d !== "string") return undefined;
  const t = d.trim();
  if (!t || t.length > MOTION_PATH_MAX_CHARS || !PATH_RE.test(t) || !/^[Mm]/.test(t)) return undefined;
  const clean = t.replace(/\s+/g, " ");
  const pts = parseMotionPath(clean);
  return pts && pts.length >= 2 && totalLength(pts) > 0 ? clean : undefined;
}

/** Polilínea que aproxima el trazado, o `undefined` si no se entiende. */
export function parseMotionPath(d: string): MPt[] | undefined {
  const pts: MPt[] = [];
  let cur: MPt = { x: 0, y: 0 };
  let start: MPt = { x: 0, y: 0 };
  let lastC: MPt | null = null; // último punto de control (cúbica) para S
  let lastQ: MPt | null = null; // último punto de control (cuadrática) para T
  const push = (p: MPt) => { if (pts.length < MAX_POINTS) pts.push(p); };
  const re = /([MmLlHhVvCcSsQqTtZz])([^MmLlHhVvCcSsQqTtZz]*)/g;
  let m: RegExpExecArray | null;
  let first = true;
  while ((m = re.exec(d))) {
    const cmd = m[1];
    const lower = cmd.toLowerCase();
    const rel = cmd === lower;
    const nums = (m[2].match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return undefined;
    const n = CMD_ARGS[lower];
    if (first && lower !== "m") return undefined;
    if (lower === "z") {
      if (pts.length) push({ ...start });
      cur = { ...start };
      lastC = lastQ = null;
      continue;
    }
    if (nums.length === 0 || nums.length % n !== 0) return undefined;
    for (let i = 0; i < nums.length; i += n) {
      const a = nums.slice(i, i + n);
      const ox = rel ? cur.x : 0;
      const oy = rel ? cur.y : 0;
      if (lower === "m") {
        cur = { x: a[0] + ox, y: a[1] + oy };
        if (i === 0) { start = { ...cur }; first = false; }
        push({ ...cur });
        lastC = lastQ = null;
      } else if (lower === "l" || lower === "h" || lower === "v") {
        cur = lower === "l" ? { x: a[0] + ox, y: a[1] + oy } : lower === "h" ? { x: a[0] + ox, y: cur.y } : { x: cur.x, y: a[0] + oy };
        push({ ...cur });
        lastC = lastQ = null;
      } else if (lower === "c" || lower === "s") {
        const c1: MPt = lower === "c" ? { x: a[0] + ox, y: a[1] + oy } : lastC ? { x: 2 * cur.x - lastC.x, y: 2 * cur.y - lastC.y } : { ...cur };
        const k = lower === "c" ? 2 : 0;
        const c2: MPt = { x: a[k] + ox, y: a[k + 1] + oy };
        const e: MPt = { x: a[k + 2] + ox, y: a[k + 3] + oy };
        for (let s = 1; s <= STEPS; s++) {
          const t = s / STEPS;
          const u = 1 - t;
          push({ x: u * u * u * cur.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * e.x, y: u * u * u * cur.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * e.y });
        }
        lastC = c2;
        lastQ = null;
        cur = e;
      } else {
        const c: MPt = lower === "q" ? { x: a[0] + ox, y: a[1] + oy } : lastQ ? { x: 2 * cur.x - lastQ.x, y: 2 * cur.y - lastQ.y } : { ...cur };
        const k = lower === "q" ? 2 : 0;
        const e: MPt = { x: a[k] + ox, y: a[k + 1] + oy };
        for (let s = 1; s <= STEPS; s++) {
          const t = s / STEPS;
          const u = 1 - t;
          push({ x: u * u * cur.x + 2 * u * t * c.x + t * t * e.x, y: u * u * cur.y + 2 * u * t * c.y + t * t * e.y });
        }
        lastQ = c;
        lastC = null;
        cur = e;
      }
    }
  }
  if (first || pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || Math.abs(p.x) > 1e5 || Math.abs(p.y) > 1e5)) return undefined;
  return pts;
}

function totalLength(pts: MPt[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return l;
}

/** Punto a la fracción `t` (0-1) de la longitud del trazado, relativo al primer punto. */
export function pointAlong(pts: MPt[], t: number): MPt {
  const o = pts[0];
  const total = totalLength(pts);
  if (!total) return { x: 0, y: 0 };
  let want = Math.min(1, Math.max(0, t)) * total;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (want <= seg || i === pts.length - 1) {
      const r = seg ? Math.min(1, want / seg) : 0;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * r - o.x, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * r - o.y };
    }
    want -= seg;
  }
  return { x: 0, y: 0 };
}

/** Curva de aceleración CSS `cubic-bezier(x1,y1,x2,y2)` evaluada en `t` (0-1). */
export function bezierEase(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  let lo = 0, hi = 1, s = t;
  for (let i = 0; i < 28; i++) {
    const x = ((ax * s + bx) * s + cx) * s;
    if (Math.abs(x - t) < 1e-6) break;
    if (x < t) lo = s; else hi = s;
    s = (lo + hi) / 2;
  }
  return ((ay * s + by) * s + cy) * s;
}
