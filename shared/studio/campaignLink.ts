/**
 * CAP-24: «Conservar la campaña» en un enlace. Opción por enlace (casilla en el selector «A dónde lleva»): al pulsarlo,
 * el destino recibe los `utm_*` de la visita actual (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content`).
 *
 * Sin columnas nuevas ni campo extra por botón: la opción se guarda como una marca en la propia dirección
 * (`/contratacion?keep_utm=1`), que el enlace público retira antes de pintarse. Un destino que ya lleva su propio `utm_*`
 * conserva el suyo (el de quien escribió el enlace manda sobre el de la visita).
 */

export const KEEP_CAMPAIGN_PARAM = "keep_utm";
export const CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
const VALUE_MAX = 200;

/** Destinos a los que tiene sentido llevar la campaña: rutas de la web y direcciones http(s). Nunca anclas, correo ni teléfono. */
export const supportsCampaign = (url: string): boolean => /^\/(?![/\\])/.test(url) || /^https?:\/\//i.test(url);

const split = (url: string): { path: string; query: string; hash: string } => {
  const h = url.indexOf("#");
  const hash = h >= 0 ? url.slice(h) : "";
  const rest = h >= 0 ? url.slice(0, h) : url;
  const q = rest.indexOf("?");
  return { path: q >= 0 ? rest.slice(0, q) : rest, query: q >= 0 ? rest.slice(q + 1) : "", hash };
};
const join = (p: { path: string; query: string; hash: string }) => `${p.path}${p.query ? `?${p.query}` : ""}${p.hash}`;

export function keepsCampaign(url: string): boolean {
  if (!supportsCampaign(url)) return false;
  return new URLSearchParams(split(url).query).get(KEEP_CAMPAIGN_PARAM) === "1";
}

/** Quita la marca (devuelve la dirección «limpia», sin tocar el resto de parámetros ni su orden). */
export function stripCampaignMark(url: string): string {
  if (!supportsCampaign(url)) return url;
  const p = split(url);
  if (!p.query) return url;
  const kept = p.query.split("&").filter((kv) => kv.split("=")[0] !== KEEP_CAMPAIGN_PARAM);
  return join({ ...p, query: kept.join("&") });
}

/** Activa o desactiva la marca en la dirección. */
export function setCampaignMark(url: string, on: boolean): string {
  if (!supportsCampaign(url)) return url;
  const clean = stripCampaignMark(url);
  if (!on) return clean;
  const p = split(clean);
  return join({ ...p, query: p.query ? `${p.query}&${KEEP_CAMPAIGN_PARAM}=1` : `${KEEP_CAMPAIGN_PARAM}=1` });
}

/** Los `utm_*` de una cadena de consulta (`?utm_source=…`), saneados y acotados. */
export function campaignParams(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  const sp = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const k of CAMPAIGN_KEYS) {
    const v = (sp.get(k) ?? "").replace(/[\u0000-\u001f<>"']/g, "").trim().slice(0, VALUE_MAX);
    if (v) out[k] = v;
  }
  return out;
}

/**
 * Dirección final del enlace: sin la marca y, si la tenía, con los `utm_*` de la visita (`search`). Sin marca, la
 * dirección no cambia ni un carácter.
 */
export function resolveCampaignHref(url: string, search: string): string {
  if (!keepsCampaign(url)) return url;
  const clean = stripCampaignMark(url);
  const params = campaignParams(search);
  if (!Object.keys(params).length) return clean;
  const p = split(clean);
  const own = new URLSearchParams(p.query);
  for (const [k, v] of Object.entries(params)) if (!own.has(k)) own.set(k, v);
  return join({ ...p, query: own.toString() });
}
