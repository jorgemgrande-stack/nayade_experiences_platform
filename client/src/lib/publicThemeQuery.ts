/**
 * Opciones de `public.getTheme` (identidad de la web pública). Con la API caída la consulta queda en error; sin
 * `retryOnMount:false` cada componente que monta (Home, PublicLayout, banner de cookies...) la relanza, la consulta
 * vuelve a `pending`, HomeGate/CatalogRoute vuelven a pintar el spinner y desmontan el contenido: bucle de cientos de
 * peticiones por segundo. Tras un fallo no se reintenta hasta recargar la página.
 */
export const PUBLIC_THEME_QUERY = {
  staleTime: 5 * 60_000,
  retry: false,
  retryOnMount: false,
  refetchOnWindowFocus: false,
} as const;
