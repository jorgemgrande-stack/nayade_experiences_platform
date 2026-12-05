/**
 * Idioma de la vista previa del equipo (lienzo de Elephant Studio y vista previa de una página): va en `?locale=` solo
 * en esas dos rutas privadas. La web pública nunca usa este camino.
 */
export function teamPreviewLocale(): string | null {
  if (typeof window === "undefined") return null;
  const path = window.location.pathname;
  if (!path.startsWith("/admin/cms/paginas/vista-previa/") && path !== "/admin/studio-lienzo") return null;
  const v = new URLSearchParams(window.location.search).get("locale");
  return v && /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/.test(v) ? v : null;
}
