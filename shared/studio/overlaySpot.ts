/**
 * Elephant Studio: posición de un elemento superpuesto (etiqueta, insignia o icono de una tarjeta) sobre su caja: nueve puntos de
 * anclaje y un desplazamiento en píxeles. Lista cerrada y números acotados: nunca CSS libre.
 */
export const OVERLAY_SPOTS = ["tl", "tc", "tr", "cl", "cc", "cr", "bl", "bc", "br"] as const;
export type OverlaySpot = (typeof OVERLAY_SPOTS)[number];

const LABELS: Record<OverlaySpot, string> = {
  tl: "Arriba a la izquierda", tc: "Arriba en el centro", tr: "Arriba a la derecha", cl: "En medio a la izquierda", cc: "En el centro",
  cr: "En medio a la derecha", bl: "Abajo a la izquierda", bc: "Abajo en el centro", br: "Abajo a la derecha",
};
/** Opciones del inspector: la primera es «como siempre» y no se guarda. */
export const overlaySpotOptions = (first: string): Array<{ value: string; label: string }> => [{ value: "auto", label: first }, ...OVERLAY_SPOTS.map((v) => ({ value: v, label: LABELS[v] }))];

const offset = (v: unknown): number => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? Math.min(400, Math.max(-400, n)) : 0;
};

/** Estilo en línea de la posición elegida, o `undefined` sin posición propia. `x` positivo = a la derecha; `y` positivo = hacia abajo. */
export function overlaySpotStyle(spot: string | undefined, x?: string, y?: string): Record<string, string | number> | undefined {
  if (!OVERLAY_SPOTS.includes(spot as OverlaySpot)) return undefined;
  const [v, h] = spot as string;
  const out: Record<string, string | number> = { position: "absolute" };
  if (v === "t") out.top = "0.75rem";
  else if (v === "b") out.bottom = "0.75rem";
  else out.top = "50%";
  if (h === "l") out.left = "0.75rem";
  else if (h === "r") out.right = "0.75rem";
  else out.left = "50%";
  const dx = offset(x), dy = offset(y);
  const tx = h === "c" ? `calc(-50% + ${dx}px)` : `${dx}px`;
  const ty = v === "c" ? `calc(-50% + ${dy}px)` : `${dy}px`;
  if (h === "c" || v === "c" || dx || dy) out.transform = `translate(${tx}, ${ty})`;
  return out;
}
