/**
 * Separadores de sección (ES-014): una forma (onda, arco, inclinada, triángulo, dientes) en el borde superior y/o inferior de un
 * bloque. Propiedad OPCIONAL de un bloque (`block.divider`): sin ella, el bloque se pinta como siempre. Las formas son trazos
 * predefinidos de una lista cerrada; el color es #rrggbb o un color del tema; la altura es un número acotado. Nunca SVG libre.
 */
export const DIVIDER_SHAPES = ["wave", "curve", "tilt", "triangle", "zigzag"] as const;
export type DividerShape = (typeof DIVIDER_SHAPES)[number];
export const DIVIDER_HEIGHT = [16, 240] as const;
export interface Divider { shape: DividerShape; /** `#rrggbb` o color del tema */ color: string; /** px */ height: number; flip?: true }
export interface BlockDivider { top?: Divider; bottom?: Divider }

/** Trazos en una caja de 1200×120 que descansan sobre el borde inferior (la forma «llena» desde abajo). */
const zigzag = Array.from({ length: 12 }, (_, i) => `L${i * 100 + 50},20 L${i * 100 + 100},120`).join(" ");
export const DIVIDER_PATHS: Record<DividerShape, string> = {
  wave: "M0,60 C200,120 400,0 600,60 C800,120 1000,0 1200,60 L1200,120 L0,120 Z",
  curve: "M0,120 C300,0 900,0 1200,120 Z",
  tilt: "M0,120 L1200,0 L1200,120 Z",
  triangle: "M0,120 L600,0 L1200,120 Z",
  zigzag: `M0,120 ${zigzag} Z`,
};

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function normalizeOne(raw: unknown, isColor: (v: unknown) => v is string): Divider | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (!(DIVIDER_SHAPES as readonly string[]).includes(r.shape as string) || !isColor(r.color)) return undefined;
  const h = Math.round(Math.min(DIVIDER_HEIGHT[1], Math.max(DIVIDER_HEIGHT[0], num(r.height) ?? 80)));
  const out: Divider = { shape: r.shape as DividerShape, color: r.color, height: h };
  if (r.flip === true) out.flip = true;
  return out;
}

export function normalizeDivider(raw: unknown, isColor: (v: unknown) => v is string): BlockDivider | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: BlockDivider = {};
  const top = normalizeOne(r.top, isColor);
  const bottom = normalizeOne(r.bottom, isColor);
  if (top) out.top = top;
  if (bottom) out.bottom = bottom;
  return Object.keys(out).length ? out : undefined;
}

export function setDivider(cur: BlockDivider | undefined, edge: "top" | "bottom", value: Divider | undefined, isColor: (v: unknown) => v is string): BlockDivider | undefined {
  const next: BlockDivider = { ...(cur ?? {}) };
  if (value) next[edge] = value;
  else delete next[edge];
  return normalizeDivider(next, isColor);
}
