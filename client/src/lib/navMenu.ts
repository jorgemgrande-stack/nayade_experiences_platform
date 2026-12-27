// Lógica pura del menú público: una categoría sin URL propia no navega, solo despliega sus opciones.

/** URL propia de un ítem de menú: texto sin espacios, o "" si no la tiene (null, vacía o solo espacios). */
export function ownMenuUrl(url: string | null | undefined): string {
  return typeof url === "string" ? url.trim() : "";
}

/** Un grupo con subelementos y sin URL propia se comporta como botón de despliegue, nunca como enlace a "/". */
export function isToggleOnly(href: string, hasChildren: boolean): boolean {
  return hasChildren && ownMenuUrl(href) === "";
}

/** Una ruta está "activa" solo si el ítem tiene URL propia (un grupo sin URL no marca ninguna ruta). */
export function isRouteActive(location: string, href: string): boolean {
  const own = ownMenuUrl(href);
  return own !== "" && location.startsWith(own);
}

/** Índice del siguiente elemento al pulsar flechas dentro del desplegable (circular). */
export function nextMenuIndex(current: number, count: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End"): number {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (current < 0) return key === "ArrowDown" ? 0 : count - 1;
  return key === "ArrowDown" ? (current + 1) % count : (current - 1 + count) % count;
}
