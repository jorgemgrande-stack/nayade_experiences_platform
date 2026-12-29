/**
 * Elephant Studio ES-043: marcas de texto dentro de un mismo párrafo o titular (color, tamaño, grosor, espaciado y «no separar»).
 * El editor las escribe como `style` de un `span`; el servidor las vuelve a sanear con su lista blanca (`cleanRunStyle`), con los mismos límites.
 */
export interface RunMarks { color?: string; size?: number; weight?: number; spacing?: number; noBreak?: boolean }

/** Límites de las marcas: los mismos que admite el saneado del servidor. */
export const RUN_LIMITS = { size: [50, 300], weight: [100, 900], spacing: [-0.2, 1] } as const;

/** Estilo en línea de unas marcas (solo valores dentro de los límites). Vacío si no hay ninguna. */
export function runStyle(m: RunMarks): string {
  const out: string[] = [];
  const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n));
  if (m.color && /^#[0-9a-f]{6}$/i.test(m.color)) out.push(`color:${m.color.toLowerCase()}`);
  if (m.size !== undefined && Number.isFinite(m.size)) out.push(`font-size:${Math.round(clamp(m.size, RUN_LIMITS.size) * 100) / 100}%`);
  if (m.weight !== undefined && Number.isFinite(m.weight)) out.push(`font-weight:${Math.round(clamp(m.weight, RUN_LIMITS.weight))}`);
  if (m.spacing !== undefined && Number.isFinite(m.spacing)) out.push(`letter-spacing:${Math.round(clamp(m.spacing, RUN_LIMITS.spacing) * 1000) / 1000}em`);
  if (m.noBreak) out.push("white-space:nowrap");
  return out.join(";");
}
