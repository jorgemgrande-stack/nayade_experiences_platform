/**
 * Elephant Studio: botones exactos (ES-011). Variante (relleno / contorno / transparente), radio, borde, relleno interior y
 * ancho completo, por dispositivo. Complementa los ajustes predefinidos de `parts.ts`: sin configurar, nada cambia.
 * Solo números acotados, colores #rrggbb o del tema y listas cerradas; nunca CSS libre.
 */
export const BUTTON_VARIANTS = ["solid", "outline", "ghost"] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];
export interface PartButton {
  variant?: ButtonVariant;
  /** Radio de las esquinas en px (0–64; 999 = píldora) */
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  /** Relleno interior en px: horizontal y vertical */
  padX?: number;
  padY?: number;
  fullWidth?: true;
}
export const BUTTON_LIMITS = { radius: [0, 64], borderWidth: [0, 8], padX: [0, 96], padY: [0, 48] } as const;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const clampTo = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n));
const r1 = (n: number) => Math.round(n * 10) / 10;

export function normalizeButton(raw: unknown, isColor: (v: unknown) => v is string): PartButton | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: PartButton = {};
  if ((BUTTON_VARIANTS as readonly string[]).includes(r.variant as string)) out.variant = r.variant as ButtonVariant;
  const radius = num(r.radius);
  if (radius !== undefined) out.radius = radius >= 999 ? 999 : r1(clampTo(radius, BUTTON_LIMITS.radius));
  for (const k of ["borderWidth", "padX", "padY"] as const) {
    const v = num(r[k]);
    if (v !== undefined) out[k] = r1(clampTo(v, BUTTON_LIMITS[k]));
  }
  if (isColor(r.borderColor)) out.borderColor = r.borderColor;
  if (r.fullWidth === true) out.fullWidth = true;
  return Object.keys(out).length ? out : undefined;
}

/** CSS (con !important) del botón; `colorCss` convierte #rrggbb / color del tema. */
export function buttonCss(b: PartButton | undefined, colorCss: (c: string) => string): string {
  if (!b) return "";
  let css = "";
  if (b.variant === "outline") css += "background-color:transparent!important;border-style:solid!important;";
  if (b.variant === "ghost") css += "background-color:transparent!important;border-color:transparent!important;box-shadow:none!important;";
  if (b.radius !== undefined) css += `border-radius:${b.radius}px!important;`;
  if (b.borderWidth !== undefined) css += `border-width:${b.borderWidth}px!important;${b.borderWidth > 0 ? "border-style:solid!important;" : ""}`;
  if (b.borderColor && b.variant !== "ghost") css += `border-color:${colorCss(b.borderColor)}!important;`;
  if (b.padX !== undefined) css += `padding-left:${b.padX}px!important;padding-right:${b.padX}px!important;`;
  if (b.padY !== undefined) css += `padding-top:${b.padY}px!important;padding-bottom:${b.padY}px!important;`;
  if (b.fullWidth) css += "display:flex!important;width:100%!important;justify-content:center!important;";
  return css;
}

export function setButtonProp<K extends keyof PartButton>(b: PartButton | undefined, key: K, value: PartButton[K] | undefined, isColor: (v: unknown) => v is string): PartButton | undefined {
  const next: PartButton = { ...(b ?? {}) };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return normalizeButton(next, isColor);
}
