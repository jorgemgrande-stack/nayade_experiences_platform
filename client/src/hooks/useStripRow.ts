import { useSyncExternalStore } from "react";
import { DEVICE_MEDIA } from "@shared/studio/responsive";
import { subscribeBreakpoints } from "@shared/studio/siteBreakpoints";

function subscribe(cb: () => void): () => void {
  window.addEventListener("resize", cb);
  const off = subscribeBreakpoints(cb);
  return () => { window.removeEventListener("resize", cb); off(); };
}

/**
 * 048: ¿se está viendo la lista como tira horizontal? Solo cuando se pide (`enabled`) y en el tamaño móvil del sitio, el mismo
 * corte que usa `tabStripCss`. En el servidor es siempre falso, así que el HTML publicado no cambia.
 */
export function useStripRow(enabled: boolean): boolean {
  return useSyncExternalStore(subscribe, () => enabled && typeof window.matchMedia === "function" && window.matchMedia(DEVICE_MEDIA.mobile).matches, () => false);
}
