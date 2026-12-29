/**
 * ES-049: tras iniciar sesión, el login puede volver a la autorización OAuth de un conector de IA (`/oauth/authorize?...`).
 * Esa ruta la sirve el SERVIDOR (no la SPA), así que hace falta navegación completa. Lista blanca estricta: ruta exacta, solo los
 * parametros OAuth conocidos, sin repeticiones, longitud acotada y sin barras ni esquemas fuera de los valores. Cualquier otra cosa: no.
 */
const ALLOWED_PARAMS = new Set(["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "resource", "scope"]);

export function isOauthAuthorizeReturn(returnTo: string | null | undefined): boolean {
  if (typeof returnTo !== "string" || returnTo.length > 2500 || /[\u0000-\u001f\\]/.test(returnTo)) return false;
  if (!returnTo.startsWith("/oauth/authorize?")) return false;
  const query = returnTo.slice("/oauth/authorize?".length);
  if (query.includes("#")) return false;
  const seen = new Set<string>();
  for (const [k] of new URLSearchParams(query)) {
    if (!ALLOWED_PARAMS.has(k) || seen.has(k)) return false;
    seen.add(k);
  }
  return seen.has("client_id") && seen.has("redirect_uri") && seen.has("code_challenge");
}
