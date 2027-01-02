/**
 * Posicionamiento avanzado y composición libre (ES-035). Propiedad OPCIONAL de bloque (`block.pos`), independiente por dispositivo:
 * modo (estático, relativo, absoluto, fijo, pegajoso), anclaje respecto al contenedor, coordenadas X/Y, profundidad, rotación,
 * escala, origen de la transformación y desbordamiento. Sin `pos`, el bloque se coloca como siempre.
 */
import { DEVICES, type Device } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";
import { isObj, len, lenCss, normalizeLen, num, oneOf, type Len } from "./lengths";

export const POS_MODES = ["static", "relative", "absolute", "fixed", "sticky"] as const;
export type PosMode = (typeof POS_MODES)[number];
export const POS_ANCHORS = ["tl", "tc", "tr", "cl", "c", "cr", "bl", "bc", "br"] as const;
export type PosAnchor = (typeof POS_ANCHORS)[number];
export const POS_OVERFLOW = ["visible", "hidden", "clip", "auto"] as const;
export type PosOverflow = (typeof POS_OVERFLOW)[number];

export interface PosSpec {
  mode?: PosMode;
  /** Esquina, borde o centro del contenedor desde el que se miden X e Y (absoluto y fijo) */
  anchor?: PosAnchor;
  x?: Len;
  y?: Len;
  /** Profundidad (z-index) */
  z?: number;
  /** Grados */
  rotate?: number;
  scale?: number;
  /** Inclinación 3D en grados: sobre el eje vertical (girar a los lados) y sobre el horizontal (abatir) */
  tiltY?: number;
  tiltX?: number;
  /** Distancia de la perspectiva en px (solo con inclinación; de serie 1200) */
  perspective?: number;
  /** Punto fijo de la rotación y la escala */
  origin?: PosAnchor;
  /** Origen exacto en % del propio elemento (0–100); cada eje sustituye al del punto elegido */
  originX?: number;
  originY?: number;
  overflow?: PosOverflow;
}
export type BlockPosition = Partial<Record<Device, PosSpec>>;

export const PERSPECTIVE_DEFAULT = 1200;

export function normalizePosSpec(raw: unknown): PosSpec | undefined {
  if (!isObj(raw)) return undefined;
  const s: PosSpec = {};
  const mode = oneOf(POS_MODES, raw.mode);
  if (mode && mode !== "static") s.mode = mode;
  const anchor = oneOf(POS_ANCHORS, raw.anchor);
  if (anchor) s.anchor = anchor;
  const x = normalizeLen(raw.x);
  const y = normalizeLen(raw.y);
  if (x) s.x = x;
  if (y) s.y = y;
  const z = num(raw.z, -100, 1000, 0);
  if (z !== undefined) s.z = z;
  const rotate = num(raw.rotate, -3600, 3600);
  if (rotate) s.rotate = rotate;
  const scale = num(raw.scale, 0.05, 20, 3);
  if (scale !== undefined && scale !== 1) s.scale = scale;
  const tiltY = num(raw.tiltY, -60, 60, 2);
  if (tiltY) s.tiltY = tiltY;
  const tiltX = num(raw.tiltX, -60, 60, 2);
  if (tiltX) s.tiltX = tiltX;
  const perspective = num(raw.perspective, 200, 5000, 0);
  if (perspective !== undefined && perspective !== PERSPECTIVE_DEFAULT) s.perspective = perspective;
  const origin = oneOf(POS_ANCHORS, raw.origin);
  if (origin && origin !== "c") s.origin = origin;
  const originX = num(raw.originX, 0, 100, 2);
  if (originX !== undefined) s.originX = originX;
  const originY = num(raw.originY, 0, 100, 2);
  if (originY !== undefined) s.originY = originY;
  const overflow = oneOf(POS_OVERFLOW, raw.overflow);
  if (overflow && overflow !== "visible") s.overflow = overflow;
  return Object.keys(s).length ? s : undefined;
}

export function normalizePosition(raw: unknown, _h?: unknown): BlockPosition | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockPosition = {};
  for (const d of DEVICES) {
    const s = normalizePosSpec(raw[d]);
    if (s) out[d] = s;
  }
  return Object.keys(out).length ? out : undefined;
}

const ORIGIN_CSS: Record<PosAnchor, string> = { tl: "0 0", tc: "50% 0", tr: "100% 0", cl: "0 50%", c: "50% 50%", cr: "100% 50%", bl: "0 100%", bc: "50% 100%", br: "100% 100%" };

/** Declaraciones CSS de un dispositivo (sin llaves). */
export function posDeclarations(p: PosSpec): string {
  const d: string[] = [];
  const x = p.x ?? len(0);
  const y = p.y ?? len(0);
  const mode = p.mode ?? (p.z !== undefined ? "relative" : undefined);
  let translate = "";
  if (mode) d.push(`position:${mode}`);
  if (mode === "absolute" || mode === "fixed") {
    const a = p.anchor ?? "tl";
    const col = a[1] === "l" || a === "tl" || a === "bl" ? "l" : a === "tr" || a === "br" || a === "cr" ? "r" : "c";
    const row = a[0] === "t" ? "t" : a[0] === "b" ? "b" : "c";
    if (col === "l") d.push(`left:${lenCss(x)}`);
    else if (col === "r") d.push(`right:${lenCss(x)}`);
    else d.push(`left:calc(50% + ${lenCss(x)})`);
    if (row === "t") d.push(`top:${lenCss(y)}`);
    else if (row === "b") d.push(`bottom:${lenCss(y)}`);
    else d.push(`top:calc(50% + ${lenCss(y)})`);
    if (col === "c" || row === "c") translate = `translate(${col === "c" ? "-50%" : "0"},${row === "c" ? "-50%" : "0"}) `;
  } else if (mode === "relative") {
    if (p.x) d.push(`left:${lenCss(x)}`);
    if (p.y) d.push(`top:${lenCss(y)}`);
  } else if (mode === "sticky") {
    d.push(`top:${lenCss(y)}`);
  }
  if (p.z !== undefined) d.push(`z-index:${p.z}`);
  const tilt = p.tiltX || p.tiltY ? `perspective(${p.perspective ?? PERSPECTIVE_DEFAULT}px) ${p.tiltY ? `rotateY(${p.tiltY}deg) ` : ""}${p.tiltX ? `rotateX(${p.tiltX}deg) ` : ""}` : "";
  const tf = `${translate}${tilt}${p.rotate ? `rotate(${p.rotate}deg) ` : ""}${p.scale ? `scale(${p.scale})` : ""}`.trim();
  if (tf) d.push(`transform:${tf}`);
  if (tf && (p.originX !== undefined || p.originY !== undefined)) {
    const [ox, oy] = ORIGIN_CSS[p.origin ?? "c"].split(" ");
    d.push(`transform-origin:${p.originX !== undefined ? `${p.originX}%` : ox} ${p.originY !== undefined ? `${p.originY}%` : oy}`);
  } else if (tf && p.origin) d.push(`transform-origin:${ORIGIN_CSS[p.origin]}`);
  if (p.overflow) d.push(`overflow:${p.overflow}`);
  return d.map((x2) => `${x2}!important`).join(";");
}

/** CSS por dispositivo. `sel` lo construye el llamador (nunca texto libre). */
export function posCss(pos: BlockPosition | undefined, sel: string): string {
  if (!pos) return "";
  return DEVICES.map((dv) => {
    const p = pos[dv];
    const decl = p ? posDeclarations(p) : "";
    return decl ? `@media ${DEVICE_MEDIA[dv]}{${sel}{${decl}}}` : "";
  }).join("");
}

/** Cambia un dispositivo (o lo quita con `undefined`). Devuelve `undefined` si el bloque se queda sin posición propia. */
export function setPosSpec(pos: BlockPosition | undefined, device: Device, spec: PosSpec | undefined): BlockPosition | undefined {
  return normalizePosition({ ...(pos ?? {}), [device]: spec });
}

/** Copia la posición de un dispositivo a los demás. */
export function copyPosToAll(pos: BlockPosition | undefined, from: Device): BlockPosition | undefined {
  const src = pos?.[from];
  return src ? normalizePosition(Object.fromEntries(DEVICES.map((d) => [d, src]))) : pos;
}

/** Posiciones de `n` elementos repartidos en círculo alrededor del centro del contenedor (absolutos, anclados al centro). */
export function circularLayout(n: number, radius: number, startDeg = -90): PosSpec[] {
  const count = Math.max(0, Math.min(36, Math.floor(n)));
  return Array.from({ length: count }, (_, i) => {
    const a = ((startDeg + (360 / Math.max(1, count)) * i) * Math.PI) / 180;
    return { mode: "absolute" as const, anchor: "c" as const, x: len(Math.round(Math.cos(a) * radius * 100) / 100), y: len(Math.round(Math.sin(a) * radius * 100) / 100) };
  });
}
