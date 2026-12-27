/**
 * Rutas públicas de vuelta de las aportaciones voluntarias (páginas de Studio editables): alemán en la raíz, español bajo /es.
 * Las de agradecimiento no son contenido para buscadores: se sirven con noindex y no entran en el sitemap.
 */
export const CONTRIBUTION_PATHS: Record<"de" | "es", { landing: string; thanks: string }> = {
  de: { landing: "/von-herzen", thanks: "/von-herzen-danke" },
  es: { landing: "/es/desde-el-corazon", thanks: "/es/gracias-de-corazon" },
};

/** Páginas públicas que nunca se indexan (agradecimiento de aportaciones), con su traducción. */
export const NOINDEX_PATHS: readonly string[] = Object.values(CONTRIBUTION_PATHS).map((p) => p.thanks);

/** ¿La ruta (sin query, sin barra final, sin distinguir mayúsculas) es una página que no debe indexarse? */
export function isNoindexPath(pathname: string): boolean {
  const p = (pathname.split("?")[0] ?? "").replace(/\/+$/, "").toLowerCase();
  return NOINDEX_PATHS.includes(p);
}
