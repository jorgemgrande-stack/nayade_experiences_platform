/**
 * Configurador (Studio) — contrato de parámetros de la dirección del configurador ORIGINAL de la web comercial (`/configurador`).
 * Puro, sin red ni reglas comerciales: solo traduce la dirección a una entrada del motor (`QuoteInput`) y al revés.
 *
 *   plan=<clave de plan>            periodo=mensual|anual
 *   items=<clave>[*<cantidad>],…    usuarios=<n>   sedes=<n>   almacenamiento=<n>
 *
 * Se aceptan además los nombres del Cotizador de Studio (`interval`, `users`, `sites`, `storageGb`, `clave:cantidad`) para que un
 * enlace creado con cualquiera de los dos bloques funcione. Lo que no se entiende se descarta, nunca se interpreta a medias.
 * Los enlaces hacia contratación, solicitud y prueba gratuita conservan la configuración completa y los parámetros comerciales
 * de procedencia (utm_*, ref, campaña…) que traiga la dirección.
 */
import { QUOTE_KEY_RE, QUOTE_LIMITS } from "./quoteCatalogView";
import type { QuoteInput, QuoteInterval } from "./quoteEngine";

/** Máximo de ítems en la dirección (el configurador original admite 60). */
export const CONFIGURATOR_MAX_ITEMS = 60;
/** Parámetros propios del configurador (el resto de la dirección no se toca). */
export const CONFIGURATOR_URL_PARAMS = ["plan", "periodo", "items", "usuarios", "sedes", "almacenamiento", "interval", "users", "sites", "storageGb"] as const;
/** Familias de producto que el configurador original deja elegir como ítems (las demás no se ofrecen ni se leen de la dirección). */
export const CONFIGURATOR_ITEM_FAMILIES: readonly string[] = ["net_module", "net_bundle", "connect", "connect_bundle", "extra", "service"];

const intIn = (raw: string | null | undefined, min: number, max: number): number | undefined => {
  if (raw === null || raw === undefined || raw.trim() === "" || !/^\d+$/.test(raw.trim())) return undefined;
  const n = Number(raw.trim());
  return n >= min && n <= max ? n : undefined;
};

/** `families`: familia de cada clave del catálogo; si se pasa, los ítems de familias no admitidas o desconocidas se descartan (como el original). */
export function parseConfiguratorQuery(search: string | URLSearchParams, defaultPlan: string, families?: ReadonlyMap<string, string>): QuoteInput {
  const q = typeof search === "string" ? new URLSearchParams(search) : search;
  const planRaw = (q.get("plan") ?? "").trim();
  const plan = QUOTE_KEY_RE.test(planRaw) ? planRaw : defaultPlan;
  const per = q.get("periodo") ?? q.get("interval");
  const interval: QuoteInterval = per === "anual" || per === "year" ? "year" : "month";
  const items: Array<{ key: string; quantity?: number }> = [];
  for (const part of (q.get("items") ?? "").split(",")) {
    const m = /^([a-z0-9][a-z0-9_-]{0,63})(?:[*:](\d{1,5}))?$/.exec(part.trim());
    if (!m || items.some((i) => i.key === m[1])) continue;
    if (families) {
      const fam = families.get(m[1]);
      if (!fam || !CONFIGURATOR_ITEM_FAMILIES.includes(fam)) continue;
    }
    const qty = m[2] === undefined ? 1 : (intIn(m[2], QUOTE_LIMITS.quantity.min, QUOTE_LIMITS.quantity.max) ?? 1);
    if (items.length < CONFIGURATOR_MAX_ITEMS) items.push(qty > 1 ? { key: m[1], quantity: qty } : { key: m[1] });
  }
  const out: QuoteInput = { plan, interval, ...(items.length ? { items } : {}) };
  const users = intIn(q.get("usuarios") ?? q.get("users"), QUOTE_LIMITS.users.min, QUOTE_LIMITS.users.max);
  const sites = intIn(q.get("sedes") ?? q.get("sites"), QUOTE_LIMITS.sites.min, QUOTE_LIMITS.sites.max);
  const storage = intIn(q.get("almacenamiento") ?? q.get("storageGb"), QUOTE_LIMITS.storageGb.min, QUOTE_LIMITS.storageGb.max);
  if (users !== undefined) out.users = users;
  if (sites !== undefined) out.sites = sites;
  if (storage !== undefined) out.storageGb = storage;
  return out;
}

/** Misma serialización y mismo orden que el configurador original. */
export function serializeConfiguratorQuery(s: QuoteInput): URLSearchParams {
  const a = new URLSearchParams();
  a.set("plan", s.plan);
  a.set("periodo", s.interval === "year" ? "anual" : "mensual");
  if (s.items?.length) a.set("items", s.items.map((i) => (i.quantity && i.quantity > 1 ? `${i.key}*${i.quantity}` : i.key)).join(","));
  if (s.users !== undefined) a.set("usuarios", String(s.users));
  if (s.sites !== undefined) a.set("sedes", String(s.sites));
  if (s.storageGb !== undefined) a.set("almacenamiento", String(s.storageGb));
  return a;
}

/** Parámetros de procedencia comercial que se arrastran a los enlaces de salida (utm_*, ref, campaña, códigos de promoción…). */
const CARRIED = /^(utm_[a-z0-9_]{1,40}|ref|referrer|campana|campaign|promo|cupon|coupon|gclid|fbclid|msclkid|origen|source|lang)$/i;

export function carriedParams(currentSearch: string): URLSearchParams {
  const out = new URLSearchParams();
  new URLSearchParams(currentSearch).forEach((v, k) => {
    if (CARRIED.test(k) && v.length <= 200) out.set(k, v);
  });
  return out;
}

/** Dirección con el estado del configurador: sustituye los parámetros propios y conserva todos los demás (devuelve «?…» o vacío). */
export function mergeConfiguratorSearch(currentSearch: string, input: QuoteInput): string {
  const q = new URLSearchParams(currentSearch);
  for (const p of CONFIGURATOR_URL_PARAMS) q.delete(p);
  const own = serializeConfiguratorQuery(input);
  const merged = new URLSearchParams(own);
  q.forEach((v, k) => { merged.append(k, v); });
  const s = merged.toString();
  return s ? `?${s}` : "";
}

export interface ConfiguratorPaths {
  contract: string;
  request: string;
  trial: string;
}
export const CONFIGURATOR_DEFAULT_PATHS: ConfiguratorPaths = { contract: "/contratacion", request: "/contratacion", trial: "/prueba-gratuita" };

/** Solo rutas del propio sitio o https; nada de `javascript:` ni rutas protocolo-relativas. */
export function normalizeConfiguratorPath(v: unknown, fallback: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 200) return fallback;
  if (/^\/(?![\/\\])[^\s]*$/.test(s) && !/[?#]/.test(s)) return s;
  if (/^https:\/\/[^\s]+$/i.test(s) && !/[?#]/.test(s)) return s;
  return fallback;
}

export interface ConfiguratorLinks {
  contract: string;
  request: string;
  trial: string;
}

/**
 * Enlaces de salida del recorrido (contratación, solicitud de presupuesto, prueba gratuita). Como en el original: la contratación y
 * la solicitud llevan la configuración completa; la prueba gratuita lleva el plan. Siempre con la procedencia comercial.
 */
export function configuratorLinks(input: QuoteInput, paths: ConfiguratorPaths, currentSearch = ""): ConfiguratorLinks {
  const carried = carriedParams(currentSearch);
  const withCarried = (base: URLSearchParams) => { carried.forEach((v, k) => { if (!base.has(k)) base.set(k, v); }); return base; };
  const cfg = withCarried(serializeConfiguratorQuery(input));
  const req = withCarried(serializeConfiguratorQuery(input));
  req.set("solicitud", "presupuesto");
  const trial = withCarried(new URLSearchParams({ plan: input.plan }));
  return { contract: `${paths.contract}?${cfg.toString()}`, request: `${paths.request}?${req.toString()}`, trial: `${paths.trial}?${trial.toString()}` };
}
