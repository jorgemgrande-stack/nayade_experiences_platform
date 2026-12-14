import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { headerCollapsed, neededHeaderWidth } from "@shared/headerFit";

/**
 * Cabecera que pasa al menú desplegable cuando sus opciones no caben (menú largo, botón propio, teléfono, carrito).
 * `signature` resume lo que contiene: al cambiar, se vuelve a medir desde cero.
 */
export function useHeaderFit(enabled: boolean, signature: string) {
  const rowRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ signature, needed: 0 });
  const [available, setAvailable] = useState(0);
  const needed = fit.signature === signature ? fit.needed : 0;
  const collapsed = enabled && headerCollapsed(needed, available);

  const measure = useCallback(() => {
    const row = rowRef.current;
    const end = endRef.current;
    if (!enabled || !row) return;
    const box = row.getBoundingClientRect();
    setAvailable(box.width);
    if (!end || !end.offsetWidth) return; // oculta: en el móvil o ya plegada
    const next = neededHeaderWidth(needed, box, end.getBoundingClientRect().right);
    if (next !== needed || fit.signature !== signature) setFit({ signature, needed: next });
  }, [enabled, needed, fit.signature, signature]);

  useLayoutEffect(measure);
  // El ancho de la ventana, el logotipo y las tipografías cambian las medidas sin que React vuelva a pintar
  useEffect(() => {
    const row = rowRef.current;
    if (!enabled || !row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    Array.from(row.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [enabled, measure]);

  return { rowRef, endRef, collapsed };
}
