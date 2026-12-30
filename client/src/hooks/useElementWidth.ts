import { useLayoutEffect, useState } from "react";

/**
 * Ancho (px) del contenido de un elemento, actualizado con ResizeObserver (0 hasta medirlo).
 * Devuelve [ref de callback, ancho]: sirve aunque el elemento aparezca después del primer render.
 */
export function useElementWidth(): [(el: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => setW(Math.floor(el.clientWidth));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w];
}
