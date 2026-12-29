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

/** CSS de un degradado a partir de colores ya resueltos (nunca texto libre): lineal, radial o cónico. */
export function gradientCss(shape: GradientShape | undefined, c1: string, c2: string, angle: number | undefined, cx: number | undefined, cy: number | undefined): string {
  const at = `${cx ?? 50}% ${cy ?? 50}%`;
  if (shape === "radial") return `radial-gradient(circle at ${at}, ${c1}, ${c2})`;
  if (shape === "conic") return `conic-gradient(from ${angle ?? 0}deg at ${at}, ${c1}, ${c2}, ${c1})`;
  return `linear-gradient(${angle ?? 180}deg, ${c1}, ${c2})`;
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
          layer.cx = int(r.cx, 0, 100) ?? 50;
          layer.cy = int(r.cy, 0, 100) ?? 50;
        }
      }
    }
    out.push(layer);
  }
  return out.length ? out : undefined;
}
