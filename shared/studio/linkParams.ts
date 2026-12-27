/**
 * Parámetros dinámicos de un botón o enlace (CAP-04/CAP-22): líneas `clave=valor` que se añaden a la dirección de destino, con
 * valores del momento (`{plan}`, `{periodo}`, `{pagina}`, `{idioma}`). Pura: el mismo resultado en el editor, la web y las pruebas.
 *
 * Solo para destinos de la propia web o https. Un destino de correo, teléfono o ancla suelta no recibe nada. Las claves son nombres
 * simples; los valores se codifican siempre. Los parámetros UTM por enlace son de otra función (SEO/atribución): aquí no se tocan.
 */
export const LINK_PARAM_MAX = 8;
const NAME = /^[a-z][a-z0-9_-]{0,29}$/i;
const TOKEN = /\{(plan|periodo|pagina|idioma)\}/g;

export interface LinkParamContext { plan?: string; periodo?: string; pagina?: string; idioma?: string }

/** Pares válidos de un texto de líneas `clave=valor` (las inválidas se ignoran). */
export function parseParamLines(text: unknown): Array<[string, string]> {
  if (typeof text !== "string") return [];
  const out: Array<[string, string]> = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (!NAME.test(k) || !v || v.length > 120) continue;
    out.push([k, v]);
    if (out.length >= LINK_PARAM_MAX) break;
  }
  return out;
}

/** Sustituye los `{…}` conocidos; un valor que queda con un `{…}` sin dato se descarta (nunca se envía el marcador). */
export function resolveParamValue(v: string, ctx: LinkParamContext): string | null {
  let missing = false;
  const r = v.replace(TOKEN, (_, k: keyof LinkParamContext) => { const x = ctx[k]; if (!x) missing = true; return x ?? ""; });
  return missing || !r.trim() ? null : r.trim();
}

/** Añade los parámetros a la dirección; una clave que ya está en la dirección NO se pisa. */
export function applyLinkParams(url: string, text: unknown, ctx: LinkParamContext = {}): string {
  const pairs = parseParamLines(text);
  const raw = (url ?? "").trim();
  if (!pairs.length || !raw || /^(mailto:|tel:|#)/i.test(raw) || /^javascript:/i.test(raw)) return url;
  const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(raw);
  if (!m) return url;
  const qs = new URLSearchParams(m[2] ?? "");
  for (const [k, v] of pairs) {
    const val = resolveParamValue(v, ctx);
    if (val !== null && !qs.has(k)) qs.set(k, val);
  }
  const q = qs.toString();
  return `${m[1]}${q ? `?${q}` : ""}${m[3] ?? ""}`;
}
