/**
 * Elephant Studio: ajustes de SEO por página y del sitio (lógica pura, compartida por el panel, el servidor y las pruebas).
 *
 * Sin migración: todo se guarda como JSON en los ajustes de la empresa (`system_settings`), nunca editado a mano:
 * lo escriben controles del editor (interruptores, selectores y campos de texto).
 *  - `studio_page_seo`: mapa «dirección de la página» → ajustes de esa página (noindex, imagen social, migas, datos estructurados).
 *  - `studio_site_seo`: ajustes de todo el sitio (nombre de «Inicio» en las migas por idioma, reglas extra de robots.txt).
 *
 * Todo se sanea al leer Y al guardar: lo que no se reconoce se descarta.
 */

export const PAGE_SEO_SETTING = "studio_page_seo";
export const SITE_SEO_SETTING = "studio_site_seo";

/** Qué datos estructurados (schema.org) se emiten; por defecto todos los que corresponden al contenido real de la página. */
export const JSON_LD_KINDS = ["webPage", "faq", "product"] as const;
export type JsonLdKind = (typeof JSON_LD_KINDS)[number];

export interface PageBreadcrumbSetting {
  /** «on»: Inicio › [página superior] › esta página; «off»: sin migas en esta página; ausente = lo que diga el sitio (apagado de serie). */
  mode?: "on" | "off";
  /** Dirección de la página superior (la jerarquía), vacío = cuelga de Inicio. */
  parentSlug?: string;
  /** Nombre de esta página en las migas (vacío = su título). */
  label?: string;
  /** Nombre por idioma (código de idioma → texto), para webs multidioma. */
  labels?: Record<string, string>;
}

export interface PageSeoEntry {
  noindex?: boolean;
  /** Imagen para compartir (Open Graph y Twitter) propia de la página; vacío = la de la empresa. */
  ogImageUrl?: string;
  breadcrumb?: PageBreadcrumbSetting;
  /** `false` apaga un tipo de dato estructurado en esta página. Ausente = encendido. */
  jsonLd?: Partial<Record<JsonLdKind, boolean>>;
}

export type PageSeoMap = Record<string, PageSeoEntry>;

import { ancestorPaths, isPagePath } from "./pagePaths";

export interface SiteSeo {
  /** Nombre de «Inicio» en las migas, por idioma. Vacío = el de siempre (Inicio / Startseite / Home). */
  homeLabels?: Record<string, string>;
  /** Rutas extra que no deben rastrearse (una por línea en el editor). */
  robotsDisallow?: string[];
  /** Rutas que se permiten expresamente aunque estén dentro de una prohibida. */
  robotsAllow?: string[];
  /** Migas en todas las páginas (salvo las que las apaguen). De serie, apagado: ninguna página nueva cambia de aspecto. */
  breadcrumbsDefault?: boolean;
  /** Pide a los rastreadores de entrenamiento de IA que no usen la web. */
  robotsBlockAiBots?: boolean;
}

export const PAGE_SEO_LIMITS = { label: 60, path: 200, paths: 30, url: 1000, pages: 500 } as const;

const SLUG_RE = { test: (s: string) => isPagePath(s) };
const LOCALE_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Texto de una línea, sin etiquetas ni caracteres de control. */
export function plainLine(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** URL de imagen apta para metadatos: https absoluta o ruta propia (`/files/…`), nada más (ni javascript:, ni data:). */
export function seoImageUrl(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (!s || s.length > PAGE_SEO_LIMITS.url || /[\s"'<>\\]/.test(s)) return "";
  if (/^\/(?![/\\])/.test(s)) return s;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : "";
  } catch {
    return "";
  }
}

function labelsOf(v: unknown): Record<string, string> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, raw] of Object.entries(v)) {
    const l = k.toLowerCase();
    if (!LOCALE_RE.test(l)) continue;
    const t = plainLine(raw, PAGE_SEO_LIMITS.label);
    if (t) out[l] = t;
  }
  return Object.keys(out).length ? out : undefined;
}

export function sanitizePageSeoEntry(raw: unknown): PageSeoEntry {
  const r = isObj(raw) ? raw : {};
  const out: PageSeoEntry = {};
  if (r.noindex === true) out.noindex = true;
  const img = seoImageUrl(r.ogImageUrl);
  if (img) out.ogImageUrl = img;
  if (isObj(r.breadcrumb)) {
    const b = r.breadcrumb;
    const bc: PageBreadcrumbSetting = {};
    if (b.mode === "off" || b.mode === "on") bc.mode = b.mode;
    const parent = typeof b.parentSlug === "string" ? b.parentSlug.trim() : "";
    if (parent && SLUG_RE.test(parent)) bc.parentSlug = parent;
    const label = plainLine(b.label, PAGE_SEO_LIMITS.label);
    if (label) bc.label = label;
    const labels = labelsOf(b.labels);
    if (labels) bc.labels = labels;
    if (Object.keys(bc).length) out.breadcrumb = bc;
  }
  if (isObj(r.jsonLd)) {
    const j: Partial<Record<JsonLdKind, boolean>> = {};
    for (const k of JSON_LD_KINDS) if (r.jsonLd[k] === false) j[k] = false;
    if (Object.keys(j).length) out.jsonLd = j;
  }
  return out;
}

/** Lee el valor guardado; JSON roto o ajeno = vacío (la web sigue como siempre). */
export function parsePageSeoMap(raw: string | null | undefined): PageSeoMap {
  if (!raw) return {};
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isObj(v)) return {};
  const out: PageSeoMap = {};
  let n = 0;
  for (const [slug, entry] of Object.entries(v)) {
    if (!SLUG_RE.test(slug) || ++n > PAGE_SEO_LIMITS.pages) continue;
    const e = sanitizePageSeoEntry(entry);
    if (Object.keys(e).length) out[slug] = e;
  }
  return out;
}

export const serializePageSeoMap = (map: PageSeoMap): string => JSON.stringify(parsePageSeoMap(JSON.stringify(map)));

/** Cambia (o borra, si queda vacía) los ajustes de una página. Devuelve un mapa nuevo. */
export function withPageSeo(map: PageSeoMap, slug: string, entry: PageSeoEntry): PageSeoMap {
  const next = { ...map };
  const clean = sanitizePageSeoEntry(entry);
  if (Object.keys(clean).length) next[slug] = clean;
  else delete next[slug];
  return next;
}

/** La página cambió de dirección: sus ajustes y las páginas que la tenían como superior la siguen. */
export function renamePageSeo(map: PageSeoMap, from: string, to: string): PageSeoMap {
  if (from === to) return map;
  const next: PageSeoMap = {};
  for (const [slug, entry] of Object.entries(map)) {
    const moved = slug === from ? to : slug;
    const e = entry.breadcrumb?.parentSlug === from ? { ...entry, breadcrumb: { ...entry.breadcrumb, parentSlug: to } } : entry;
    next[moved] = e;
  }
  return next;
}

/** La página se eliminó: se borran sus ajustes y deja de ser «superior» de otras. */
export function removePageSeo(map: PageSeoMap, slug: string): PageSeoMap {
  const next: PageSeoMap = {};
  for (const [s, entry] of Object.entries(map)) {
    if (s === slug) continue;
    if (entry.breadcrumb?.parentSlug === slug) {
      const { parentSlug: _drop, ...rest } = entry.breadcrumb;
      void _drop;
      const e: PageSeoEntry = { ...entry, breadcrumb: rest };
      if (!Object.keys(rest).length) delete e.breadcrumb;
      if (Object.keys(e).length) next[s] = e;
    } else next[s] = entry;
  }
  return next;
}

/** ¿Lleva migas esta página? Lo dice ella; si no, el ajuste del sitio (apagado de serie). */
export const breadcrumbsOn = (entry: PageSeoEntry | undefined, site: SiteSeo): boolean => (entry?.breadcrumb?.mode ? entry.breadcrumb.mode === "on" : site.breadcrumbsDefault === true);

export const pageIsNoindex = (map: PageSeoMap, slug: string): boolean => map[slug]?.noindex === true;
export const jsonLdEnabled = (entry: PageSeoEntry | undefined, kind: JsonLdKind): boolean => entry?.jsonLd?.[kind] !== false;

// ─── Ajustes del sitio ──────────────────────────────────────────────────────────

/** Una ruta de robots.txt válida: empieza por «/», sin espacios ni comodines raros. «/» solo se rechaza (eso es ocultar toda la web). */
export function robotsPath(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.trim();
  if (!s || s === "/" || s.length > PAGE_SEO_LIMITS.path || !/^\/[A-Za-z0-9_\-./~%*$]*$/.test(s)) return "";
  return s;
}

export function parseSiteSeo(raw: string | null | undefined): SiteSeo {
  if (!raw) return {};
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isObj(v)) return {};
  const out: SiteSeo = {};
  const home = labelsOf(v.homeLabels);
  if (home) out.homeLabels = home;
  const paths = (x: unknown): string[] =>
    Array.isArray(x) ? Array.from(new Set(x.map(robotsPath).filter(Boolean))).slice(0, PAGE_SEO_LIMITS.paths) : [];
  const dis = paths(v.robotsDisallow);
  if (dis.length) out.robotsDisallow = dis;
  const allow = paths(v.robotsAllow);
  if (allow.length) out.robotsAllow = allow;
  if (v.robotsBlockAiBots === true) out.robotsBlockAiBots = true;
  if (v.breadcrumbsDefault === true) out.breadcrumbsDefault = true;
  return out;
}

export const serializeSiteSeo = (s: SiteSeo): string => JSON.stringify(parseSiteSeo(JSON.stringify(s)));

/** Rastreadores de entrenamiento de IA conocidos (se piden fuera solo si la empresa lo elige). */
export const AI_BOTS = ["GPTBot", "ChatGPT-User", "CCBot", "Google-Extended", "anthropic-ai", "ClaudeBot", "PerplexityBot", "Bytespider"] as const;

/**
 * robots.txt de la empresa. Sin ajustes propios es EXACTAMENTE el de siempre (`server/searchIndexing.ts`); con ellos, solo
 * se añaden reglas: nunca se quita la protección de /admin/ y /api/, ni se puede cerrar toda la web desde aquí.
 * `noindexPaths`: páginas con «no indexar» propia (se piden fuera del rastreo además de llevar la etiqueta noindex en la
 * página; ver nota en el informe: bloquear en robots impide ver la etiqueta, por eso por defecto NO se listan).
 */
export function buildRobotsTxt(base: string, site: SiteSeo, opts: { listNoindexPaths?: string[] } = {}): string {
  const lines = ["User-agent: *", "Allow: /", "Disallow: /admin/", "Disallow: /api/"];
  for (const p of site.robotsDisallow ?? []) lines.push(`Disallow: ${p}`);
  for (const p of site.robotsAllow ?? []) lines.push(`Allow: ${p}`);
  for (const p of opts.listNoindexPaths ?? []) if (robotsPath(p)) lines.push(`Disallow: ${p}`);
  let out = lines.join("\n") + "\n";
  if (site.robotsBlockAiBots) for (const bot of AI_BOTS) out += `\nUser-agent: ${bot}\nDisallow: /\n`;
  return `${out}\nSitemap: ${base}/sitemap.xml\n`;
}

// ─── Textos públicos por idioma ─────────────────────────────────────────────────

const HOME_LABEL: Record<string, string> = { es: "Inicio", de: "Startseite", en: "Home" };
const SKIP_LABEL: Record<string, string> = { es: "Saltar al contenido", de: "Zum Inhalt springen", en: "Skip to content" };
const BREADCRUMB_LABEL: Record<string, string> = { es: "Migas de pan", de: "Brotkrumennavigation", en: "Breadcrumb" };
const lang = (locale: string | null | undefined) => (locale ?? "es").toLowerCase().split("-")[0];

export const homeCrumbLabel = (locale: string | null | undefined, site: SiteSeo): string => {
  const l = (locale ?? "es").toLowerCase();
  return site.homeLabels?.[l] ?? site.homeLabels?.[lang(l)] ?? HOME_LABEL[lang(l)] ?? HOME_LABEL.es;
};
export const skipLinkLabel = (locale: string | null | undefined): string => SKIP_LABEL[lang(locale)] ?? SKIP_LABEL.es;
export const breadcrumbAriaLabel = (locale: string | null | undefined): string => BREADCRUMB_LABEL[lang(locale)] ?? BREADCRUMB_LABEL.es;

export interface Crumb {
  name: string;
  /** Ruta absoluta del sitio («/quienes-somos»); la última miga (la página actual) no lleva enlace en la web, pero sí URL en los datos. */
  path: string;
}

/** Una página tal y como se nombra y enlaza en el idioma pedido (en un idioma adicional, su título y su dirección traducidos). */
export interface CrumbPage {
  title: string;
  /** Dirección en la URL de ese idioma (la traducida, si la hay) */
  urlSlug: string;
}

/**
 * Migas de una página: Inicio › [superior] › página. Pura: recibe las páginas ya resueltas en el idioma pedido.
 * `null` si esta página no lleva migas (apagadas, o es la portada).
 */
export function buildCrumbs(input: {
  slug: string;
  isHome: boolean;
  locale?: string | null;
  /** Prefijo de idioma de las rutas («/de») o vacío. */
  prefix?: string;
  page: (slug: string) => CrumbPage | null;
  map: PageSeoMap;
  site: SiteSeo;
}): Crumb[] | null {
  const entry = input.map[input.slug];
  if (input.isHome || !breadcrumbsOn(entry, input.site)) return null;
  const prefix = input.prefix ?? "";
  const l = (input.locale ?? "").toLowerCase();
  const nameOf = (slug: string, fallback: string): string => {
    const b = input.map[slug]?.breadcrumb;
    return b?.labels?.[l] ?? b?.labels?.[lang(l)] ?? b?.label ?? fallback;
  };
  const crumbs: Crumb[] = [{ name: homeCrumbLabel(input.locale, input.site), path: prefix || "/" }];
  const parent = entry?.breadcrumb?.parentSlug;
  if (parent && parent !== input.slug) {
    const p = input.page(parent);
    // Un superior que ya no existe o no está publicado simplemente no sale
    if (p) crumbs.push({ name: nameOf(parent, p.title), path: `${prefix}/${p.urlSlug}` });
  } else if (!parent && input.slug.includes("/")) {
    // ES-023: sin superior elegido, una página con niveles muestra las páginas de las que cuelga (las que existan y estén publicadas)
    for (const a of ancestorPaths(input.slug)) {
      const p = input.page(a);
      if (p) crumbs.push({ name: nameOf(a, p.title), path: `${prefix}/${p.urlSlug}` });
    }
  }
  const own = input.page(input.slug);
  crumbs.push({ name: nameOf(input.slug, own?.title ?? input.slug), path: `${prefix}/${own?.urlSlug ?? input.slug}` });
  return crumbs;
}
