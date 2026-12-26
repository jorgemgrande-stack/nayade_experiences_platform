/**
 * Puente mínimo entre el inspector (profundo en el árbol) y el panel «Catálogo» del editor: el inspector pide abrir la gestión del catálogo
 * propio y `StudioPage` la abre. Solo el navegador del editor; no lleva datos.
 */
const EVENT = "studio:open-catalog";
export const openCatalogManager = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT)); };
export function onOpenCatalogManager(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}
