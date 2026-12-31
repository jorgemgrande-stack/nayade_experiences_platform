/**
 * Importar SVG (ES-040): convierte el texto de un SVG en formas vectoriales editables (`VecShape`). No usa el DOM ni interpreta
 * el SVG: lee solo una lista cerrada de elementos y atributos y descarta todo lo demás. Nunca se conserva texto del SVG original,
 * de modo que no pueden llegar scripts, manejadores `on*`, `foreignObject`, imágenes, enlaces ni hojas de estilo externas.
 * Las medidas se normalizan a la caja 0-100 de la capa (las proporciones del SVG se estiran a la sección).
 */
import { DASH_ARRAY, VEC_DASH, VEC_LIMITS, safePath, type VecShape, type VecStyle } from "./vector";
import { parsePath, serializePath, type PathSeg } from "./vectorEdit";

export const SVG_MAX_CHARS = 200_000;
const SHAPE_TAGS = ["rect", "circle", "ellipse", "line", "polyline", "polygon", "path"] as const;
const CONTAINERS = ["svg", "g"];
/** Elementos que se omiten con todo su contenido (no se interpretan) */
const NAMED: Record<string, string> = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", orange: "#ffa500", purple: "#800080", gray: "#808080", grey: "#808080", pink: "#ffc0cb", brown: "#a52a2a", cyan: "#00ffff", magenta: "#ff00ff", navy: "#000080", teal: "#008080", lime: "#00ff00" };

export interface SvgImportResult { shapes: VecShape[]; /** avisos para la persona: qué se descartó y por qué */ notes: string[]; error?: string }

interface Ctx { sx: number; sy: number; tx: number; ty: number; fill: string | undefined; stroke: string | undefined; sw: number; op: number; fop: number; /** Modo icono: conserva `currentColor`, los extremos redondeados, la línea discontinua y las esquinas de los rectángulos */ icon?: boolean; cap?: VecStyle["cap"]; dash?: string }

const r2 = (n: number) => Math.round(n * 100) / 100;

function parseColor(v: string | undefined): string | "none" | undefined {
  if (!v) return undefined;
  const t = v.trim().toLowerCase();
  if (t === "none" || t === "transparent") return "none";
  const h3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(t);
  if (h3) return `#${h3[1]}${h3[1]}${h3[2]}${h3[2]}${h3[3]}${h3[3]}`;
  if (/^#[0-9a-f]{6}$/.test(t)) return t;
  const rgb = /^rgb\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/.exec(t);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
  return NAMED[t];
}

function parseAttrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  return out;
}
const numOf = (v: string | undefined, d = 0): number => { const n = v === undefined ? NaN : parseFloat(v); return Number.isFinite(n) ? n : d; };

/** Solo traslación y escala (y `matrix` sin giro): el resto se avisa y se ignora. */
function applyTransform(c: Ctx, t: string | undefined, notes: string[]): Ctx {
  if (!t) return c;
  let o = { ...c };
  const re = /(translate|scale|matrix|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const a = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (a.some((n) => !Number.isFinite(n))) continue;
    if (m[1] === "translate") { o = { ...o, tx: o.tx + (a[0] ?? 0) * o.sx, ty: o.ty + (a[1] ?? 0) * o.sy }; }
    else if (m[1] === "scale") { const sx = a[0] ?? 1; const sy = a[1] ?? sx; o = { ...o, sx: o.sx * sx, sy: o.sy * sy }; }
    else if (m[1] === "matrix" && a.length === 6 && a[1] === 0 && a[2] === 0) { o = { ...o, tx: o.tx + a[4] * o.sx, ty: o.ty + a[5] * o.sy, sx: o.sx * a[0], sy: o.sy * a[3] }; }
    else notes.push(`transformación «${m[1]}» no admitida: ignorada`);
  }
  return o;
}

function parseStyleAttr(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s) return out;
  for (const decl of s.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const k = decl.slice(0, i).trim().toLowerCase();
    if (["fill", "stroke", "stroke-width", "opacity", "fill-opacity", "stroke-linecap", "stroke-dasharray"].includes(k)) out[k] = decl.slice(i + 1).trim();
  }
  return out;
}

function inheritStyle(c: Ctx, at: Record<string, string>): Ctx {
  const st = { ...at, ...parseStyleAttr(at.style) };
  const o = { ...c };
  if (c.icon) {
    if (st["stroke-linecap"] !== undefined) o.cap = (["round", "square"] as const).find((x) => x === st["stroke-linecap"]);
    if (st["stroke-dasharray"] !== undefined) o.dash = st["stroke-dasharray"];
  }
  if (st.fill !== undefined) { const col = parseColor(st.fill); o.fill = col === undefined ? (/^currentcolor$/i.test(st.fill) ? (c.icon ? "currentColor" : undefined) : o.fill) : col; }
  if (st.stroke !== undefined) { const col = parseColor(st.stroke); o.stroke = col === undefined ? (c.icon && /^currentcolor$/i.test(st.stroke) ? "currentColor" : o.stroke) : col; }
  if (st["stroke-width"] !== undefined) o.sw = numOf(st["stroke-width"], o.sw);
  if (st.opacity !== undefined) o.op = Math.min(1, Math.max(0, numOf(st.opacity, 1))) * c.op;
  if (st["fill-opacity"] !== undefined) o.fop = Math.min(1, Math.max(0, numOf(st["fill-opacity"], 1)));
  return o;
}

function scalePath(d: string, k: { fx: (x: number) => number; fy: (y: number) => number; sx: number; sy: number }): string | undefined {
  const segs = parsePath(d);
  if (!segs) return undefined;
  const out: PathSeg[] = segs.map((s) => {
    if (s.c === "Z") return s;
    const n = s.n.slice();
    if (s.c === "A") { n[0] = n[0] * k.sx; n[1] = n[1] * k.sy; n[5] = k.fx(n[5]); n[6] = k.fy(n[6]); }
    else for (let i = 0; i < n.length; i += 2) { n[i] = k.fx(n[i]); n[i + 1] = k.fy(n[i + 1]); }
    return { c: s.c, n };
  });
  return safePath(serializePath(out));
}

export function importSvg(text: string, o: { idPrefix?: string; room?: number; icon?: boolean } = {}): SvgImportResult {
  const notes: string[] = [];
  const room = Math.max(0, Math.min(VEC_LIMITS.shapes, o.room ?? VEC_LIMITS.shapes));
  if (typeof text !== "string" || !text.trim()) return { shapes: [], notes, error: "El SVG está vacío." };
  if (text.length > SVG_MAX_CHARS) return { shapes: [], notes, error: "El SVG es demasiado grande (máximo 200 000 caracteres)." };
  if (/<!ENTITY/i.test(text)) return { shapes: [], notes, error: "El SVG declara entidades y no se importa." };
  const src = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!DOCTYPE[^>]*>/gi, "");
  if (!/<svg[\s>]/i.test(src)) return { shapes: [], notes, error: "No parece un SVG: falta la etiqueta svg." };

  const tagRe = /<\s*(\/?)\s*([a-zA-Z][-\w:]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const prefix = o.idPrefix ?? "svg";
  const stack: Ctx[] = [];
  let ctx: Ctx = { sx: 1, sy: 1, tx: 0, ty: 0, fill: "#000000", stroke: undefined, sw: 1, op: 1, fop: 1, icon: o.icon };
  let vb = { x: 0, y: 0, w: 100, h: 100 };
  let skipDepth = 0;
  let seenRoot = false;
  const dropped = new Set<string>();
  const shapes: VecShape[] = [];
  let overflow = 0;
  let m: RegExpExecArray | null;

  const styleFor = (c: Ctx, kind: string) => {
    const filled = kind !== "line" && kind !== "polyline";
    const st: NonNullable<VecShape["style"]> = {};
    if (c.stroke && c.stroke !== "none") { st.stroke = c.stroke; st.width = r2(Math.min(60, Math.max(0.5, c.sw * ((Math.abs(c.sx) + Math.abs(c.sy)) / 2) * (c.icon ? 100 / vb.w : 1)))); } else st.stroke = "none";
    if (filled) { st.fill = c.fill ?? "none"; if (c.fop < 1) st.fillOpacity = Math.round(c.fop * 100); }
    else if (st.stroke === "none") st.stroke = c.fill && c.fill !== "none" ? c.fill : "#000000";
    if (c.icon && st.stroke !== "none") {
      if (c.cap) st.cap = c.cap;
      const dash = c.dash ? VEC_DASH.find((x) => DASH_ARRAY[x](st.width ?? 2) === c.dash) : undefined;
      if (dash) st.dash = dash;
    }
    if (c.op < 1) st.opacity = Math.round(c.op * 100);
    return st;
  };

  while ((m = tagRe.exec(src))) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    const selfClose = m[4] === "/";
    if (closing) {
      if (skipDepth > 0) { skipDepth--; continue; }
      if (CONTAINERS.includes(name)) ctx = stack.pop() ?? ctx;
      continue;
    }
    if (skipDepth > 0) { if (!selfClose) skipDepth++; continue; }
    const at = parseAttrs(m[3]);
    if (CONTAINERS.includes(name)) {
      if (name === "svg" && !seenRoot) {
        seenRoot = true;
        const box = (at.viewbox ?? "").split(/[\s,]+/).map(Number);
        if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) vb = { x: box[0], y: box[1], w: box[2], h: box[3] };
        else { const w = numOf(at.width, 100), h = numOf(at.height, 100); vb = { x: 0, y: 0, w: w > 0 ? w : 100, h: h > 0 ? h : 100 }; }
        // Un icono conserva sus proporciones: caja cuadrada con el dibujo centrado (el grosor escala con ella)
        if (o.icon) { const side = Math.max(vb.w, vb.h); vb = { x: vb.x - (side - vb.w) / 2, y: vb.y - (side - vb.h) / 2, w: side, h: side }; }
      } else if (name === "svg") { notes.push("svg anidado: se importa su contenido sin su propio marco"); }
      if (!selfClose) stack.push(ctx);
      ctx = inheritStyle(applyTransform(ctx, at.transform, notes), at);
      if (selfClose) ctx = stack.pop() ?? ctx;
      continue;
    }
    if (!(SHAPE_TAGS as readonly string[]).includes(name)) {
      dropped.add(name);
      if (!selfClose) skipDepth = 1;
      continue;
    }
    if (selfClose === false) skipDepth = 1; // los elementos de forma no tienen hijos útiles (p. ej. animaciones): se omite su contenido
    const c = inheritStyle(applyTransform(ctx, at.transform, notes), at);
    const k = { fx: (x: number) => ((x * c.sx + c.tx - vb.x) / vb.w) * 100, fy: (y: number) => ((y * c.sy + c.ty - vb.y) / vb.h) * 100, sx: (c.sx / vb.w) * 100, sy: (c.sy / vb.h) * 100 };
    const pt = (x: number, y: number): [number, number] => [r2(k.fx(x)), r2(k.fy(y))];
    let shape: VecShape | undefined;
    const id = `${prefix}${shapes.length + overflow + 1}`;
    if (name === "rect") {
      const [x, y] = pt(numOf(at.x), numOf(at.y));
      const w = r2(numOf(at.width) * k.sx), h = r2(numOf(at.height) * k.sy);
      const rx = r2(Math.min(w / 2, numOf(at.rx, numOf(at.ry)) * k.sx)), ry = r2(Math.min(h / 2, numOf(at.ry, numOf(at.rx)) * k.sy));
      if (w > 0 && h > 0 && c.icon && rx > 0 && ry > 0) {
        const a = `A${rx} ${ry} 0 0 1`, x2 = r2(x + w), y2 = r2(y + h);
        shape = { id, kind: "path", d: `M${r2(x + rx)} ${y} L${r2(x2 - rx)} ${y} ${a} ${x2} ${r2(y + ry)} L${x2} ${r2(y2 - ry)} ${a} ${r2(x2 - rx)} ${y2} L${r2(x + rx)} ${y2} ${a} ${x} ${r2(y2 - ry)} L${x} ${r2(y + ry)} ${a} ${r2(x + rx)} ${y} Z` };
      } else if (w > 0 && h > 0) shape = { id, kind: "rect", x, y, w, h };
    } else if (name === "circle" || name === "ellipse") {
      const rx = name === "circle" ? numOf(at.r) : numOf(at.rx), ry = name === "circle" ? numOf(at.r) : numOf(at.ry);
      if (rx > 0 && ry > 0) { const [x, y] = pt(numOf(at.cx) - rx, numOf(at.cy) - ry); shape = { id, kind: "ellipse", x, y, w: r2(rx * 2 * k.sx), h: r2(ry * 2 * k.sy) }; }
    } else if (name === "line") {
      const [a, b] = pt(numOf(at.x1), numOf(at.y1));
      const [c2, d] = pt(numOf(at.x2), numOf(at.y2));
      shape = { id, kind: "line", points: [a, b, c2, d] };
    } else if (name === "polyline" || name === "polygon") {
      const nums = (at.points ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
      if (nums.length >= 4 && nums.every(Number.isFinite)) {
        const pts: number[] = [];
        for (let i = 0; i + 1 < nums.length && pts.length < VEC_LIMITS.points * 2; i += 2) pts.push(...pt(nums[i], nums[i + 1]));
        if (nums.length / 2 > VEC_LIMITS.points) notes.push(`una forma tenía más de ${VEC_LIMITS.points} puntos: se han recortado`);
        shape = { id, kind: name === "polygon" ? "polygon" : "line", points: pts };
      }
    } else if (name === "path") {
      const d = scalePath(at.d ?? "", k);
      if (d) shape = { id, kind: "path", d };
      else notes.push("un trazado no es válido o supera 2000 caracteres: omitido");
    }
    if (!shape) continue;
    if (shapes.length >= room) { overflow++; continue; }
    const st = styleFor(c, shape.kind);
    shapes.push({ ...shape, style: shape.kind === "path" ? { ...st, fill: c.fill ?? "none" } : st });
  }
  dropped.forEach((n) => notes.push(`elemento «${n}» no admitido: omitido`));
  if (overflow) notes.push(`${overflow} forma(s) más allá del límite de ${VEC_LIMITS.shapes} por sección: omitidas`);
  const uniq = notes.filter((n, i) => notes.indexOf(n) === i);
  if (!shapes.length) return { shapes, notes: uniq, error: "No se ha encontrado ninguna forma importable (rectángulo, círculo, elipse, línea, polilínea, polígono o trazado)." };
  return { shapes, notes: uniq };
}
