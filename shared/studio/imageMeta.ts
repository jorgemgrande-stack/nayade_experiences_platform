/**
 * Elephant Studio: lo que acompaña a una imagen (descripción alternativa, pie, encuadre, foto de móvil) pertenece a ESA
 * imagen. Al quitarla o cambiarla por otra no puede quedar en el bloque: una descripción de la foto anterior engaña a
 * quien usa lector de pantalla, un pie huérfano se ve sin foto, y el encuadre o la foto de móvil antiguos reaparecen
 * al volver a poner una imagen (ST-06 y ST-23). Función pura: devuelve el bloque nuevo y qué se retiró.
 */
const COMPANIONS = ["caption", "framing", "mobileImageUrl", "focusX", "focusY"] as const;
const RESET_VALUE: Record<string, string | undefined> = { focusX: "50", focusY: "50" };

export interface ImageChange<T> {
  data: T;
  /** Nombres de lo que se quitó, para avisar a la persona (vacío: no había nada que quitar) */
  removed: Array<"alt" | "caption" | "framing" | "mobile">;
}

export function changeImage<T extends Record<string, unknown>>(data: T, key: string, next: string, altKey?: string): ImageChange<T> {
  const prev = typeof data[key] === "string" ? (data[key] as string) : "";
  if (prev === next && next) return { data, removed: [] };
  const out: Record<string, unknown> = { ...data, [key]: next };
  const removed: ImageChange<T>["removed"] = [];
  const clear = (k: string, label: ImageChange<T>["removed"][number]) => {
    if (!(k in data)) return;
    const cur = data[k];
    const base = RESET_VALUE[k];
    const had = base !== undefined ? cur !== base && cur !== undefined && cur !== "" : cur !== undefined && cur !== "" && cur !== null;
    if (!had) return;
    if (base !== undefined) out[k] = base;
    else if (k === "framing" || k === "mobileImageUrl") delete out[k];
    else out[k] = "";
    if (!removed.includes(label)) removed.push(label);
  };
  if (altKey) clear(altKey, "alt");
  for (const k of COMPANIONS) clear(k, k === "caption" ? "caption" : k === "mobileImageUrl" ? "mobile" : "framing");
  return { data: out as T, removed };
}
