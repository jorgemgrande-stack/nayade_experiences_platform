/**
 * Idioma de las páginas del recorrido de compra (/checkout y /reserva/*), que no llevan prefijo de idioma en la URL: toda
 * la página (contenido, menú, pie y `<html lang>`) usa el idioma de la web en que estaba quien compra. Puro.
 */
export const BUYER_LOCALE_KEY = "be_buyer_locale";

export const isBuyerFlowPath = (path: string): boolean => path === "/checkout" || path.startsWith("/reserva/");

/**
 * Prefijo de idioma que manda en una ruta: el de la URL; en el recorrido de compra, el recordado. Devuelve `undefined`
 * cuando toca el idioma principal (sin idiomas adicionales, idioma desconocido o el propio principal).
 */
export function siteLocalePrefix(
  path: string,
  site: { multilingual?: boolean; defaultLocale: string; locales: string[] } | null | undefined,
  remembered: string | null,
): string | undefined {
  if (!site?.multilingual) return undefined;
  const candidate = isBuyerFlowPath(path) ? remembered ?? "" : path.split("/")[1] ?? "";
  return candidate !== site.defaultLocale && site.locales.includes(candidate) ? candidate : undefined;
}
