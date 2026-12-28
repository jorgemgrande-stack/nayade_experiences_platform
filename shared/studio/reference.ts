/** Elephant Studio: comparación con una captura de referencia (ES-031). Parte pura: límites y lectura de guías. */
export const REF_OPACITY_MIN = 0.05;
export const REF_OPACITY_MAX = 0.95;
export const REF_MAX_BYTES = 8 * 1024 * 1024;
export const REF_MAX_GUIDES = 12;

export const clampRefOpacity = (v: number): number => (Number.isFinite(v) ? Math.min(REF_OPACITY_MAX, Math.max(REF_OPACITY_MIN, v)) : 0.5);

/** «120, 640 960» → [120, 640, 960]: solo enteros 0..width, sin repetidos, orden ascendente. */
export function parseGuides(text: string, width: number): number[] {
  const out = new Set<number>();
  for (const part of text.split(/[\s,;]+/)) {
    if (!/^\d{1,5}$/.test(part)) continue;
    const n = Number(part);
    if (n >= 0 && n <= width) out.add(n);
    if (out.size >= REF_MAX_GUIDES) break;
  }
  return Array.from(out).sort((a, b) => a - b);
}

/** Solo imágenes de ráster comunes; el tamaño máximo evita colgar el editor. */
export function refFileProblem(file: { type: string; size: number }): "type" | "size" | null {
  if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) return "type";
  return file.size > REF_MAX_BYTES ? "size" : null;
}
