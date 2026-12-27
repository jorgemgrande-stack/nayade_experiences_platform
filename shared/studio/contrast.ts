/**
 * Contraste del texto sobre el fondo de una sección (WCAG 2.x): lo usa el inspector para avisar de colores
 * ilegibles. Solo colores `#rrggbb`; devuelve `null` si falta alguno.
 */

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export function luminance(hex: string): number | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Relación de contraste entre dos colores (de 1 a 21). */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Texto normal: 4,5 : 1 como mínimo (AA). */
export const MIN_TEXT_CONTRAST = 4.5;

export function isReadable(text: string, background: string): boolean | null {
  const r = contrastRatio(text, background);
  return r === null ? null : r >= MIN_TEXT_CONTRAST;
}

const hex2 = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
const rgbOf = (hex: string): [number, number, number] | null => (/^#[0-9a-fA-F]{6}$/.test(hex) ? [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)] : null);

/** Texto de botón que mejor se lee sobre ese fondo: blanco o casi negro (el de más contraste). */
export const LIGHT_TEXT = "#ffffff";
export const DARK_TEXT = "#111827";
export function bestTextColor(background: string): string {
  const w = contrastRatio(LIGHT_TEXT, background);
  const d = contrastRatio(DARK_TEXT, background);
  if (w === null || d === null) return LIGHT_TEXT;
  return d > w ? DARK_TEXT : LIGHT_TEXT;
}

/** Color del texto con cierta intensidad (0-100 %) sobre un fondo: lo que ve la persona cuando el texto es semitransparente. */
export function mixOver(text: string, background: string, percent: number): string | null {
  const t = rgbOf(text);
  const b = rgbOf(background);
  if (!t || !b) return null;
  const a = percent / 100;
  return `#${hex2(t[0] * a + b[0] * (1 - a))}${hex2(t[1] * a + b[1] * (1 - a))}${hex2(t[2] * a + b[2] * (1 - a))}`;
}

/**
 * Sugerencia de ajuste del fondo del botón: mismo tono, algo más oscuro, hasta que el texto claro llegue al mínimo.
 * Devuelve `null` si ya cumple, si falta un color o si no hay forma de llegar sin pasar del 60 % de oscurecimiento.
 */
export function darkenToReach(background: string, text = LIGHT_TEXT, min = MIN_TEXT_CONTRAST): string | null {
  const c = rgbOf(background);
  if (!c || (contrastRatio(text, background) ?? 0) >= min) return null;
  for (let p = 2; p <= 60; p += 2) {
    const k = 1 - p / 100;
    const h = `#${hex2(c[0] * k)}${hex2(c[1] * k)}${hex2(c[2] * k)}`;
    if ((contrastRatio(text, h) ?? 0) >= min) return h;
  }
  return null;
}
