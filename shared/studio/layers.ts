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

export interface BgLayer {
  kind: LayerKind;
  /** Color (o primer color del degradado): `#rrggbb` o del tema */
  color?: string;
  color2?: string;
  /** Ángulo del degradado, 0–360 */
  angle?: number;
  /** Imagen ya validada por el servidor */
  url?: string;
  alt?: never;
  fit?: (typeof LAYER_FITS)[number];
  position?: (typeof LAYER_POSITIONS)[number];
  /** 5–100 */
  opacity: number;
  blend: LayerBlend;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);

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
    } else {
      if (!isColor(r.color)) continue;
      layer.color = r.color;
      if (kind === "gradient") {
        layer.color2 = isColor(r.color2) ? r.color2 : "background";
        layer.angle = Math.round(Math.min(360, Math.max(0, num(r.angle) ?? 180)));
      }
    }
    out.push(layer);
  }
  return out.length ? out : undefined;
}
