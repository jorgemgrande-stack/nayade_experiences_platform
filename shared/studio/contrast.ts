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
