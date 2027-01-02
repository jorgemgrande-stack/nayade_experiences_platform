/**
 * Fondos multicapa (ES-009): hasta 5 capas apiladas (color, degradado o imagen) detrás del contenido de un bloque, cada una con su
 * opacidad y modo de mezcla. Propiedad OPCIONAL (`block.layers`) que se suma al fondo de siempre: sin ella el bloque se pinta igual.
 * Solo listas cerradas, números acotados, colores #rrggbb o del tema y rutas de imagen ya validadas; nunca CSS libre.
 */
export const LAYER_KINDS = ["color", "gradient", "image"] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];
export const LAYER_BLENDS = ["normal", "multiply", "screen", "overlay", "soft-light"] as const;
export type LayerBlend = (typeof LAYER_BLENDS)[number];
export const LAYER_FITS = ["cover", "contain"] as const;
export const LAYER_POSITIONS = ["center", "top", "bottom", "left", "right"] as const;
export const LAYERS_MAX = 5;
/** Forma del degradado (ES-041): lineal (con ángulo), radial o cónico (con centro). Sin forma = lineal, como antes. */
export const GRADIENT_SHAPES = ["linear", "radial", "conic"] as const;
export type GradientShape = (typeof GRADIENT_SHAPES)[number];

export const LAYER_DEVICES = ["desktop", "tablet", "mobile"] as const;
export type LayerDevice = (typeof LAYER_DEVICES)[number];
export const LAYER_SPAN_MAX = 10;
/** Centro del degradado radial o cónico: puede quedar fuera de la caja (halos que asoman por un borde) */
export const LAYER_CENTER_MIN = -100;
export const LAYER_CENTER_MAX = 200;
/** Número de bloques siguientes que comparten el fondo (0 = solo este bloque). */
export const layersSpan = (layers: readonly BgLayer[] | undefined): number => layers?.[0]?.span ?? 0;
/** Tras añadir, quitar o reordenar capas, la continuación sigue estando en la primera. */
export const withLayersSpan = (layers: BgLayer[], span: number): BgLayer[] =>
  layers.map((l, i) => {
    const { span: _old, ...rest } = l;
    return i === 0 && span > 0 ? { ...rest, span: Math.min(LAYER_SPAN_MAX, span) } : rest;
  });

export interface BgLayer {
  kind: LayerKind;
  /** Color (o primer color del degradado): `#rrggbb` o del tema */
  color?: string;
  color2?: string;
  /** Ángulo del degradado, 0–360 (en el radial no se usa) */
  angle?: number;
  /** ES-041: forma del degradado (ausente = lineal) y centro del radial/cónico en %, 0–100 */
  shape?: GradientShape;
  cx?: number;
  cy?: number;
  /** BE-21: radios del radial elíptico en % de la caja (10–300; sin ellos, círculo) y posición de las dos paradas en % (0–100; sin ellas, 0 y 100) */
  rx?: number;
  ry?: number;
  stop1?: number;
  stop2?: number;
  /** Opacidad de cada color del degradado, 0–99 (ausente = opaco, como siempre) */
  a1?: number;
  a2?: number;
  /** Imagen ya validada por el servidor */
  url?: string;
  alt?: never;
  fit?: (typeof LAYER_FITS)[number];
  position?: (typeof LAYER_POSITIONS)[number];
  /** ES-041: posición exacta de la imagen en %, 0–100 (sustituye a `position`); tamaño como % del ancho, 10–400; mosaico */
  posX?: number;
  posY?: number;
  size?: number;
  repeat?: boolean;
  /** Tamaños de pantalla en los que esta capa no se pinta */
  hideOn?: LayerDevice[];
  /** Solo en la primera capa: las capas del bloque continúan detrás de este número de bloques siguientes */
  span?: number;
  /** 0–100, valor exacto */
  opacity: number;
  blend: LayerBlend;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);

const int = (v: unknown, min: number, max: number): number | undefined => {
  const n = num(v);
  return n === undefined ? undefined : Math.round(Math.min(max, Math.max(min, n)));
};

/** Color ya resuelto con la opacidad de su parada. Sin opacidad propia (o al 100 %) sale el mismo texto. */
export const stopColor = (css: string, alpha: number | undefined): string => (alpha === undefined || alpha >= 100 ? css : `color-mix(in srgb, ${css} ${alpha}%, transparent)`);

/** CSS de un degradado a partir de colores ya resueltos (nunca texto libre): lineal, radial o cónico. */
export interface GradientExtras { rx?: number; ry?: number; stop1?: number; stop2?: number }

export function gradientCss(shape: GradientShape | undefined, c1: string, c2: string, angle: number | undefined, cx: number | undefined, cy: number | undefined, extras?: GradientExtras): string {
  const at = `${cx ?? 50}% ${cy ?? 50}%`;
  const p1 = extras?.stop1 !== undefined ? ` ${extras.stop1}%` : "";
  const p2 = extras?.stop2 !== undefined ? ` ${extras.stop2}%` : "";
  if (shape === "radial") {
    const size = extras?.rx !== undefined && extras?.ry !== undefined ? `${extras.rx}% ${extras.ry}%` : "circle";
    return `radial-gradient(${size} at ${at}, ${c1}${p1}, ${c2}${p2})`;
  }
  if (shape === "conic") return `conic-gradient(from ${angle ?? 0}deg at ${at}, ${c1}${p1}, ${c2}${p2}, ${c1})`;
  return `linear-gradient(${angle ?? 180}deg, ${c1}${p1}, ${c2}${p2})`;
}

export function normalizeLayers(raw: unknown, isColor: (v: unknown) => v is string, safeUrl: (v: unknown) => string): BgLayer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: BgLayer[] = [];
  for (const r0 of raw.slice(0, LAYERS_MAX)) {
    if (!r0 || typeof r0 !== "object") continue;
    const r = r0 as Record<string, unknown>;
    const kind = oneOf(LAYER_KINDS, r.kind);
    if (!kind) continue;
    const layer: BgLayer = { kind, opacity: Math.round(Math.min(100, Math.max(0, num(r.opacity) ?? 100)) * 100) / 100, blend: oneOf(LAYER_BLENDS, r.blend) ?? "normal" };
    if (kind === "image") {
      const url = safeUrl(r.url);
      if (!url) continue;
      layer.url = url;
      layer.fit = oneOf(LAYER_FITS, r.fit) ?? "cover";
      layer.position = oneOf(LAYER_POSITIONS, r.position) ?? "center";
      const px = int(r.posX, 0, 100), py = int(r.posY, 0, 100), size = int(r.size, 10, 400);
      if (px !== undefined && py !== undefined) { layer.posX = px; layer.posY = py; }
      if (size !== undefined) layer.size = size;
      if (r.repeat === true) layer.repeat = true;
    } else {
      if (!isColor(r.color)) continue;
      layer.color = r.color;
      if (kind === "gradient") {
        layer.color2 = isColor(r.color2) ? r.color2 : "background";
        layer.angle = Math.round(Math.min(360, Math.max(0, num(r.angle) ?? 180)));
        const shape = oneOf(GRADIENT_SHAPES, r.shape);
        if (shape && shape !== "linear") {
          layer.shape = shape;
          layer.cx = int(r.cx, LAYER_CENTER_MIN, LAYER_CENTER_MAX) ?? 50;
          layer.cy = int(r.cy, LAYER_CENTER_MIN, LAYER_CENTER_MAX) ?? 50;
        }
        // Radios de la elipse (solo radial: ambos o ninguno) y posición de las paradas (cualquier forma)
        if (shape === "radial") {
          const rx = int(r.rx, 10, 300), ry = int(r.ry, 10, 300);
          if (rx !== undefined && ry !== undefined) { layer.rx = rx; layer.ry = ry; }
        }
        const s1 = int(r.stop1, 0, 100), s2 = int(r.stop2, 0, 100);
        if (s1 !== undefined && s2 !== undefined && s1 <= s2 && (s1 !== 0 || s2 !== 100)) { layer.stop1 = s1; layer.stop2 = s2; }
        const a1 = int(r.a1, 0, 100), a2 = int(r.a2, 0, 100);
        if (a1 !== undefined && a1 < 100) layer.a1 = a1;
        if (a2 !== undefined && a2 < 100) layer.a2 = a2;
      }
    }
    const hide = Array.isArray(r.hideOn) ? LAYER_DEVICES.filter((d) => (r.hideOn as unknown[]).includes(d)) : [];
    if (hide.length) layer.hideOn = hide;
    out.push(layer);
  }
  const span = raw.map((l) => (l && typeof l === "object" ? num((l as Record<string, unknown>).span) : undefined)).find((n) => n !== undefined && n >= 1);
  if (span !== undefined && out.length) out[0].span = Math.round(Math.min(LAYER_SPAN_MAX, span));
  return out.length ? out : undefined;
}
