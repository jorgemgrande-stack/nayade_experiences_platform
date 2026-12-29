import { useSyncExternalStore } from "react";
import type { SectionDevice } from "@shared/studio/sectionDevices";
import { getActiveBreakpoints, subscribeBreakpoints, type SiteBreakpoints } from "@shared/studio/siteBreakpoints";

/** Cortes del sitio (por defecto, los mismos que los prefijos `md:` (768 px) y `lg:` (1024 px) de Tailwind; ES-047 permite otros). */
const queries = (bp: SiteBreakpoints) => [`(max-width: ${bp.tablet - 1}px)`, `(min-width: ${bp.tablet}px) and (max-width: ${bp.desktop - 1}px)`] as const;

/** El ancho cambia al redimensionar la ventana (o el marco del lienzo) y los cortes pueden cambiar al cargar los del sitio. */
function subscribe(cb: () => void): () => void {
  window.addEventListener("resize", cb);
  const off = subscribeBreakpoints(cb);
  return () => { window.removeEventListener("resize", cb); off(); };
}
const snapshot = (): SectionDevice => {
  const [mobile, tablet] = queries(getActiveBreakpoints());
  return window.matchMedia(mobile).matches ? "mobile" : window.matchMedia(tablet).matches ? "tablet" : "desktop";
};

/**
 * Dispositivo según el ancho de la ventana (en el lienzo del editor, el del marco). Sirve para pintar las columnas en el
 * orden con que se leen y se recorren con el teclado: un `order` de CSS cambiaría lo que se ve, no lo que se lee.
 */
export function useDeviceKind(): SectionDevice {
  return useSyncExternalStore(subscribe, snapshot, () => "desktop");
}
