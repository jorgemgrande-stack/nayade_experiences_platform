/** Número de «páginas» de un carril (una página = el ancho visible). Nunca menos de 1. */
export function railPages(scrollWidth: number, clientWidth: number): number {
  if (!(clientWidth > 0) || !(scrollWidth > clientWidth + 1)) return 1;
  return Math.max(1, Math.ceil((scrollWidth - 1) / clientWidth));
}

/** Página visible de un carril; al final del desplazamiento, siempre la última. */
export function railPage(scrollLeft: number, scrollWidth: number, clientWidth: number): number {
  const pages = railPages(scrollWidth, clientWidth);
  if (pages === 1) return 0;
  if (scrollLeft + clientWidth >= scrollWidth - 2) return pages - 1;
  return Math.min(pages - 1, Math.max(0, Math.round(scrollLeft / clientWidth)));
}

/** Posición de la página `page` de un carril (acotada a su recorrido). */
export function railOffset(page: number, scrollWidth: number, clientWidth: number): number {
  const max = Math.max(0, scrollWidth - clientWidth);
  return Math.min(max, Math.max(0, page * clientWidth));
}
