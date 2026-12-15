import { useSyncExternalStore } from "react";
import type { SectionDevice } from "@shared/studio/sectionDevices";

/** Mismos cortes que los prefijos `md:` (768 px) y `lg:` (1024 px) de Tailwind. */
const MOBILE = "(max-width: 767px)";
const TABLET = "(min-width: 768px) and (max-width: 1023px)";

function subscribe(cb: () => void): () => void {
  const lists = [window.matchMedia(MOBILE), window.matchMedia(TABLET)];
  lists.forEach((m) => m.addEventListener("change", cb));
  return () => lists.forEach((m) => m.removeEventListener("change", cb));
}
const snapshot = (): SectionDevice => (window.matchMedia(MOBILE).matches ? "mobile" : window.matchMedia(TABLET).matches ? "tablet" : "desktop");

/**
 * Dispositivo según el ancho de la ventana (en el lienzo del editor, el del marco). Sirve para pintar las columnas en el
 * orden con que se leen y se recorren con el teclado: un `order` de CSS cambiaría lo que se ve, no lo que se lee.
 */
export function useDeviceKind(): SectionDevice {
  return useSyncExternalStore(subscribe, snapshot, () => "desktop");
}
