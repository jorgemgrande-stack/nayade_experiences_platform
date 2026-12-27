/**
 * Colecciones y fichas dinámicas de Elephant Studio (CAP-03): modelo PURO, sin servidor ni React.
 *
 * Una colección (equipo, casos, cursos, propiedades…) define campos configurables; cada entrada es una ficha con su
 * dirección `/{prefijo}/{slug}`, su SEO y su estado. La ficha se pinta con UNA plantilla de bloques (una página normal de
 * Studio) cuyos textos llevan «enlaces a campo» `{{campo.clave}}`. Aquí viven los tipos, la validación de valores, las
 * reglas de dirección, los datos estructurados (JSON-LD), la resolución de los enlaces y la importación CSV.
 *
 * Nada de lo de aquí es específico de una empresa: todo se parametriza con la definición de la colección.
 */

import { createBlock, type PageBlock, type FilterListItem } from "../pageBlocks";

// ─── Tipos de campo ───────────────────────────────────────────────────────────

export const FIELD_TYPES = [
  "text", "rich", "image", "gallery", "number", "price", "link", "features", "faq", "date", "select", "boolean", "relation",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Para qué sirve un campo en el SEO y los datos estructurados (a lo sumo un campo por función). */
export const FIELD_ROLES = ["summary", "image", "price", "date"] as const;
export type FieldRole = (typeof FIELD_ROLES)[number];

/** Datos estructurados que puede emitir una colección. «none»: ninguno. */
export const SCHEMA_TYPES = ["none", "Product", "Service", "Article", "Event", "Person", "Course"] as const;
export type SchemaType = (typeof SCHEMA_TYPES)[number];

export const SORT_MODES = ["manual", "title", "title_desc", "newest", "oldest", "date_asc", "date_desc"] as const;
export type SortMode = (typeof SORT_MODES)[number];

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Solo `select`: opciones (valores que se guardan y se ven). */
  options?: string[];
  /** Solo `relation`: dirección interna (`slug`) de la colección a la que apunta. */
  relation?: string;
  role?: FieldRole | null;
  help?: string;
}

export interface CollectionDef {
  id?: number;
  slug: string;
  name: string;
  /** Primer tramo de la dirección pública: `/{prefix}/{slug-de-la-ficha}`. */
  prefix: string;
  templateSlug: string;
  categories: string[];
  sort: SortMode;
  schemaType: SchemaType;
  fields: FieldDef[];
}

export type EntryStatus = "draft" | "published" | "unpublished";

export interface ImageValue { url: string; alt: string }
export interface LinkValue { url: string; label: string }
export interface FaqValue { q: string; a: string }
/** Precio vinculado: SOLO una referencia al catálogo propio (`product:12`, `plan:clave`). Nunca un importe. */
export interface PriceValue { ref: string }
export type FieldValue = string | number | boolean | ImageValue | ImageValue[] | LinkValue | string[] | FaqValue[] | PriceValue | null;
export type EntryData = Record<string, FieldValue>;

export interface EntryContent {
  title: string;
  category: string;
  data: EntryData;
  seoTitle: string;
  seoDescription: string;
  socialImage: string;
  noindex: boolean;
}

export const LIMITS = {
  fields: 40, categories: 40, entries: 5000, text: 500, rich: 30_000, gallery: 24, features: 50, featureLen: 200, faq: 40,
  faqQ: 300, faqA: 3000, options: 40, optionLen: 80, title: 160, seoTitle: 70, seoDescription: 200, versions: 30,
  csvRows: 500, number: 1e12,
} as const;

// ─── Direcciones ──────────────────────────────────────────────────────────────

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** Primeros tramos de dirección que ya usa la plataforma: una colección no puede ocuparlos. */
export const RESERVED_PREFIXES: readonly string[] = [
  "admin", "api", "empleado", "partner", "supplier", "gestoria", "mi-formacion", "comunidad", "experiencias", "tienda", "galeria",
  "presupuesto", "propuesta", "colegios", "grupos", "canjear-cupon", "verificar-bono", "registrar-gasto", "solicitar-anulacion",
  "contacto", "ubicaciones", "lego-packs", "hotel", "spa", "restaurantes", "checkout", "reserva", "login", "recuperar-contrasena",
  "nueva-contrasena", "establecer-contrasena", "privacidad", "terminos", "cookies", "condiciones-cancelacion", "pagina", "blog",
  "sitemap", "robots", "assets", "static", "uploads", "media", "files", "404",
];

/** Prefijo de plantilla: las páginas con este arranque son plantillas de ficha y nunca se sirven por su propia dirección. */
export const TEMPLATE_SLUG_PREFIX = "ficha-plantilla-";
export const isCollectionTemplateSlug = (slug: string): boolean => slug.startsWith(TEMPLATE_SLUG_PREFIX);
export const templateSlugFor = (collectionSlug: string): string => `${TEMPLATE_SLUG_PREFIX}${collectionSlug}`.slice(0, 64).replace(/-+$/, "");

/** Texto → dirección legible (sin tildes, minúsculas, guiones). */
export function slugify(s: string, max = 80): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/, "");
}

export function entrySlugProblem(slug: string): string | null {
  if (!slug) return "Indica la dirección de la ficha";
  if (slug.length > 80) return "La dirección es demasiado larga (máximo 80 caracteres)";
  if (!SLUG_RE.test(slug)) return "Usa solo minúsculas sin tildes, números y guiones (por ejemplo, mi-ficha)";
  return null;
}

export function collectionSlugProblem(slug: string): string | null {
  if (!slug) return "Indica el nombre interno de la colección";
  if (slug.length > 40 || !SLUG_RE.test(slug)) return "Usa solo minúsculas sin tildes, números y guiones (máximo 40 caracteres)";
  return null;
}

export function prefixProblem(prefix: string): string | null {
  if (!prefix) return "Indica el prefijo de la dirección";
  if (prefix.length > 40 || !SLUG_RE.test(prefix)) return "El prefijo usa solo minúsculas sin tildes, números y guiones (máximo 40 caracteres)";
  // Dos letras (o «es-ES»): son los idiomas de la web (/de/…); una colección no puede taparlos
  if (/^[a-z]{2}(-[a-z]{2,4})?$/.test(prefix)) return "Ese prefijo se parece a un idioma de la web. Elige otro más descriptivo";
  if (RESERVED_PREFIXES.includes(prefix)) return "Esa dirección ya la usa otra parte de tu web. Elige otra";
  if (isCollectionTemplateSlug(prefix)) return "Esa dirección está reservada";
  return null;
}

export const entryPath = (prefix: string, slug: string): string => `/${prefix}/${slug}`;

/** `/prefijo/slug` → partes, o null. */
export function splitEntryPath(pathname: string): { prefix: string; slug: string } | null {
  const m = /^\/([a-z0-9-]{1,40})\/([a-z0-9-]{1,80})\/?$/.exec(pathname.split(/[?#]/)[0] ?? "");
  return m ? { prefix: m[1], slug: m[2] } : null;
}

// ─── Campos ───────────────────────────────────────────────────────────────────

export function validateFieldDefs(fields: unknown, collections: readonly string[] = []): { ok: true; fields: FieldDef[] } | { ok: false; error: string } {
  if (!Array.isArray(fields)) return { ok: false, error: "Los campos no son válidos" };
  if (fields.length > LIMITS.fields) return { ok: false, error: `Una colección admite como máximo ${LIMITS.fields} campos` };
  const out: FieldDef[] = [];
  const keys = new Set<string>();
  const roles = new Set<string>();
  for (const raw of fields as Array<Partial<FieldDef>>) {
    const label = String(raw.label ?? "").trim().slice(0, 80);
    let key = String(raw.key ?? "").trim();
    if (!key) key = slugify(label, 40).replace(/-/g, "_");
    if (!label) return { ok: false, error: "Todos los campos necesitan un nombre" };
    if (!KEY_RE.test(key)) return { ok: false, error: `La clave «${key}» no es válida: empieza por una letra y usa minúsculas, números y guion bajo` };
    if (["titulo", "title", "slug", "categoria", "category", "url"].includes(key)) return { ok: false, error: `La clave «${key}» está reservada` };
    if (keys.has(key)) return { ok: false, error: `Hay dos campos con la clave «${key}»` };
    keys.add(key);
    const type = raw.type as FieldType;
    if (!FIELD_TYPES.includes(type)) return { ok: false, error: `El tipo del campo «${label}» no es válido` };
    const f: FieldDef = { key, label, type, required: !!raw.required };
    if (raw.help) f.help = String(raw.help).slice(0, 200);
    if (type === "select") {
      const options = Array.from(new Set((raw.options ?? []).map((o) => String(o).trim().slice(0, LIMITS.optionLen)).filter(Boolean)));
      if (!options.length) return { ok: false, error: `El campo «${label}» necesita al menos una opción` };
      if (options.length > LIMITS.options) return { ok: false, error: `El campo «${label}» admite como máximo ${LIMITS.options} opciones` };
      f.options = options;
    }
    if (type === "relation") {
      const rel = String(raw.relation ?? "");
      if (!rel) return { ok: false, error: `El campo «${label}» necesita una colección a la que apuntar` };
      if (collections.length && !collections.includes(rel)) return { ok: false, error: `La colección «${rel}» del campo «${label}» no existe` };
      f.relation = rel;
    }
    if (raw.role) {
      if (!FIELD_ROLES.includes(raw.role)) return { ok: false, error: `La función del campo «${label}» no es válida` };
      const compatible: Record<FieldRole, FieldType[]> = { summary: ["text", "rich"], image: ["image"], price: ["price", "number"], date: ["date"] };
      if (!compatible[raw.role].includes(type)) return { ok: false, error: `El campo «${label}» no puede usarse para esa función` };
      if (roles.has(raw.role)) return { ok: false, error: "Solo un campo puede tener cada función (resumen, imagen, precio, fecha)" };
      roles.add(raw.role);
      f.role = raw.role;
    }
    out.push(f);
  }
  return { ok: true, fields: out };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Solo https o rutas propias; nunca `javascript:`, `data:` ni `//host`. */
export function safeUrl(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 2000) return "";
  if (/^\/(?![\/\\])/.test(s)) return s;
  if (/^https:\/\/[^\s<>"']+$/i.test(s)) return s;
  return "";
}
export function safeLink(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (/^(mailto:[^\s<>"']+|tel:[+0-9 ()-]{3,30})$/i.test(s)) return s;
  return safeUrl(s);
}

const isEmpty = (t: FieldType, v: unknown): boolean => {
  if (v == null || v === "") return true;
  switch (t) {
    case "image": return !(isObj(v) && v.url);
    case "link": return !(isObj(v) && v.url);
    case "price": return typeof v === "string" ? !v.trim() : !(isObj(v) && v.ref);
    case "gallery": case "features": case "faq": return !Array.isArray(v) || v.length === 0;
    case "boolean": return false;
    default: return false;
  }
};

export const PRICE_REF_RE = /^(product|plan):[A-Za-z0-9_-]{1,64}$/;

/**
 * Normaliza el valor de UN campo. Devuelve el valor limpio o un mensaje para la persona. `sanitizeRich` lo pone el
 * servidor (lista blanca de HTML); sin él, el texto con formato se guarda sin etiquetas.
 */
export function normalizeValue(f: FieldDef, raw: unknown, sanitizeRich: (html: string) => string = stripTags): { ok: true; value: FieldValue } | { ok: false; error: string } {
  const bad = (m: string) => ({ ok: false as const, error: `${f.label}: ${m}` });
  if (isEmpty(f.type, raw)) return f.required ? bad("es obligatorio") : { ok: true, value: f.type === "boolean" ? false : null };
  switch (f.type) {
    case "text": {
      if (typeof raw !== "string") return bad("debe ser texto");
      if (raw.length > LIMITS.text) return bad(`máximo ${LIMITS.text} caracteres`);
      const v = raw.trim();
      return v ? { ok: true, value: v } : f.required ? bad("es obligatorio") : { ok: true, value: null };
    }
    case "rich": {
      if (typeof raw !== "string") return bad("debe ser texto");
      if (raw.length > LIMITS.rich) return bad("el texto es demasiado largo");
      const v = sanitizeRich(raw).trim();
      return v ? { ok: true, value: v } : f.required ? bad("es obligatorio") : { ok: true, value: null };
    }
    case "image": {
      if (!isObj(raw)) return bad("imagen no válida");
      const url = safeUrl(raw.url);
      if (!url) return bad("la dirección de la imagen no es válida");
      return { ok: true, value: { url, alt: str(raw.alt, 300) } };
    }
    case "gallery": {
      if (!Array.isArray(raw)) return bad("galería no válida");
      if (raw.length > LIMITS.gallery) return bad(`máximo ${LIMITS.gallery} imágenes`);
      const imgs: ImageValue[] = [];
      for (const it of raw) {
        const url = isObj(it) ? safeUrl(it.url) : "";
        if (!url) return bad("una imagen tiene una dirección no válida");
        imgs.push({ url, alt: str((it as Record<string, unknown>).alt, 300) });
      }
      return imgs.length ? { ok: true, value: imgs } : f.required ? bad("es obligatorio") : { ok: true, value: null };
    }
    case "number": {
      const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.replace(",", ".")) : NaN;
      if (!Number.isFinite(n) || Math.abs(n) > LIMITS.number) return bad("debe ser un número");
      return { ok: true, value: n };
    }
    case "price": {
      // Una referencia al catálogo propio; el importe se resuelve en el servidor al publicar la ficha
      const ref = isObj(raw) ? str(raw.ref, 80) : typeof raw === "string" ? raw.trim() : "";
      if (!PRICE_REF_RE.test(ref)) return bad("elige un producto o plan de tu catálogo");
      return { ok: true, value: { ref } };
    }
    case "link": {
      if (!isObj(raw)) return bad("enlace no válido");
      const url = safeLink(raw.url);
      if (!url) return bad("la dirección del enlace no es válida (usa https://, una ruta de tu web, mailto: o tel:)");
      return { ok: true, value: { url, label: str(raw.label, 80) } };
    }
    case "features": {
      if (!Array.isArray(raw)) return bad("lista no válida");
      const items = raw.map((x) => str(x, LIMITS.featureLen)).filter(Boolean).slice(0, LIMITS.features);
      return items.length ? { ok: true, value: items } : f.required ? bad("es obligatorio") : { ok: true, value: null };
    }
    case "faq": {
      if (!Array.isArray(raw)) return bad("preguntas no válidas");
      const items: FaqValue[] = raw.filter(isObj).map((x) => ({ q: str(x.q, LIMITS.faqQ), a: str(x.a, LIMITS.faqA) })).filter((x) => x.q && x.a).slice(0, LIMITS.faq);
      return items.length ? { ok: true, value: items } : f.required ? bad("es obligatorio") : { ok: true, value: null };
    }
    case "date": {
      const s = typeof raw === "string" ? raw.trim() : "";
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
      if (!m || !d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return bad("fecha no válida (AAAA-MM-DD)");
      return { ok: true, value: s };
    }
    case "select": {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!(f.options ?? []).includes(s)) return bad("elige una de las opciones");
      return { ok: true, value: s };
    }
    case "boolean":
      return { ok: true, value: raw === true || raw === "true" || raw === 1 || raw === "1" || raw === "sí" || raw === "si" };
    case "relation": {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!SLUG_RE.test(s)) return bad("elige una ficha");
      return { ok: true, value: s };
    }
  }
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export interface EntryInputRaw {
  title?: unknown;
  category?: unknown;
  data?: unknown;
  seoTitle?: unknown;
  seoDescription?: unknown;
  socialImage?: unknown;
  noindex?: unknown;
}

/** Valida el contenido completo de una ficha contra la definición de su colección (todos los errores a la vez). */
export function validateEntry(def: Pick<CollectionDef, "fields" | "categories">, raw: EntryInputRaw, sanitizeRich?: (html: string) => string): { ok: true; content: EntryContent } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const title = str(raw.title, LIMITS.title);
  if (!title) errors.push("El título es obligatorio");
  const category = str(raw.category, 80);
  if (category && def.categories.length && !def.categories.includes(category)) errors.push("La categoría no existe en esta colección");
  const input = isObj(raw.data) ? raw.data : {};
  const data: EntryData = {};
  const known = new Set(def.fields.map((f) => f.key));
  for (const k of Object.keys(input)) if (!known.has(k)) errors.push(`El campo «${k}» no existe en esta colección`);
  for (const f of def.fields) {
    const r = normalizeValue(f, input[f.key], sanitizeRich);
    if (!r.ok) errors.push(r.error);
    else if (r.value !== null) data[f.key] = r.value;
  }
  const seoTitle = str(raw.seoTitle, LIMITS.seoTitle + 40);
  const seoDescription = str(raw.seoDescription, LIMITS.seoDescription + 60);
  const social = raw.socialImage ? safeUrl(raw.socialImage) : "";
  if (raw.socialImage && !social) errors.push("La imagen para redes no tiene una dirección válida");
  if (errors.length) return { ok: false, errors };
  return { ok: true, content: { title, category, data, seoTitle, seoDescription, socialImage: social, noindex: raw.noindex === true } };
}

// ─── Ordenación y listado ─────────────────────────────────────────────────────

export interface ListRow { slug: string; title: string; category: string; sortOrder: number; publishedAt: number; data: EntryData }

export function sortRows<T extends ListRow>(rows: T[], mode: SortMode, dateKey?: string): T[] {
  const cmpTitle = (a: T, b: T) => a.title.localeCompare(b.title, "es", { sensitivity: "base" });
  const dateOf = (r: T) => (dateKey && typeof r.data[dateKey] === "string" ? String(r.data[dateKey]) : "");
  const out = rows.slice();
  switch (mode) {
    case "title": return out.sort(cmpTitle);
    case "title_desc": return out.sort((a, b) => cmpTitle(b, a));
    case "newest": return out.sort((a, b) => b.publishedAt - a.publishedAt || cmpTitle(a, b));
    case "oldest": return out.sort((a, b) => a.publishedAt - b.publishedAt || cmpTitle(a, b));
    case "date_asc": return out.sort((a, b) => (dateOf(a) || "9999").localeCompare(dateOf(b) || "9999") || cmpTitle(a, b));
    case "date_desc": return out.sort((a, b) => (dateOf(b) || "").localeCompare(dateOf(a) || "") || cmpTitle(a, b));
    default: return out.sort((a, b) => a.sortOrder - b.sortOrder || cmpTitle(a, b));
  }
}

export interface ListingOptions {
  /** Campo `select` que alimenta el filtro «tipo»; vacío = la categoría. */
  typeField?: string;
  /** Campo `select` que alimenta el filtro «modalidad». */
  modeField?: string;
  groupByCategory?: boolean;
  sort?: SortMode | "";
  maxItems?: number;
  buttonLabel?: string;
}

const plainText = (v: unknown): string => (typeof v === "string" ? stripTags(v) : "");

/** Entradas publicadas → elementos de la «lista filtrable» existente (el listado reutiliza ese filtro, no crea otro). */
export function listingItems(def: Pick<CollectionDef, "prefix" | "fields" | "sort">, rows: ListRow[], o: ListingOptions = {}): FilterListItem[] {
  const summaryKey = def.fields.find((f) => f.role === "summary")?.key;
  const dateKey = def.fields.find((f) => f.role === "date")?.key;
  const sorted = sortRows(rows, (o.sort || def.sort) as SortMode, dateKey).slice(0, Math.max(1, Math.min(o.maxItems ?? 120, 120)));
  const sel = (k: string | undefined, r: ListRow): string => (k && typeof r.data[k] === "string" ? String(r.data[k]) : "");
  return sorted.map((r) => ({
    group: o.groupByCategory ? r.category : "",
    title: r.title,
    text: summaryKey ? plainText(r.data[summaryKey]).slice(0, 300) : "",
    linkUrl: entryPath(def.prefix, r.slug),
    linkLabel: o.buttonLabel || "",
    type: o.typeField ? sel(o.typeField, r) : r.category,
    mode: sel(o.modeField, r),
    tags: "",
  }));
}

// ─── Enlaces a campo en la plantilla ──────────────────────────────────────────

export interface ResolvedPrice { amountCents: number; currency: string; includesTax?: boolean }
export interface RenderCtx {
  def: Pick<CollectionDef, "fields" | "prefix">;
  title: string;
  category: string;
  slug: string;
  url: string;
  data: EntryData;
  /** Precios ya resueltos por el servidor (clave del campo → importe). El navegador nunca aporta un importe. */
  prices?: Record<string, ResolvedPrice | null>;
  /** Fichas relacionadas ya resueltas (clave del campo → título y dirección). */
  relations?: Record<string, { title: string; url: string } | null>;
  locale?: string;
}

const TOKEN_RE = /\{\{\s*campo\.([a-z][a-z0-9_]*|titulo|categoria|url|slug)(?:\.(url|alt|label|texto))?\s*\}\}/g;
export const hasFieldTokens = (s: unknown): boolean => typeof s === "string" && /\{\{\s*campo\./.test(s);
export const tokenFor = (key: string, part?: string): string => `{{campo.${key}${part ? `.${part}` : ""}}}`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function formatPrice(p: ResolvedPrice, locale = "es"): string {
  try {
    return new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: p.currency }).format(p.amountCents / 100);
  } catch {
    return `${(p.amountCents / 100).toFixed(2)} ${p.currency}`;
  }
}

function formatDate(v: string, locale = "es"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return v;
  return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "es-ES", { dateStyle: "long", timeZone: "UTC" }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

/** Texto plano de un valor (para títulos, botones, atributos). */
export function plainValue(ctx: RenderCtx, key: string, part?: string): string {
  if (key === "titulo") return ctx.title;
  if (key === "categoria") return ctx.category;
  if (key === "url") return ctx.url;
  if (key === "slug") return ctx.slug;
  const f = ctx.def.fields.find((x) => x.key === key);
  if (!f) return "";
  const v = ctx.data[key];
  if (v == null || v === "") return f.type === "boolean" ? (ctx.locale === "de" ? "Nein" : "No") : "";
  switch (f.type) {
    case "text": case "select": case "relation": return f.type === "relation" ? ctx.relations?.[key]?.title ?? "" : String(v);
    case "rich": return stripTags(String(v));
    case "number": return new Intl.NumberFormat(ctx.locale === "de" ? "de-DE" : "es-ES").format(Number(v));
    case "date": return formatDate(String(v), ctx.locale);
    case "boolean": return v === true ? (ctx.locale === "de" ? "Ja" : "Sí") : (ctx.locale === "de" ? "Nein" : "No");
    case "image": return part === "alt" ? (v as ImageValue).alt : (v as ImageValue).url;
    case "link": return part === "label" ? (v as LinkValue).label || (v as LinkValue).url : (v as LinkValue).url;
    case "price": { const p = ctx.prices?.[key]; return p ? formatPrice(p, ctx.locale) : ""; }
    case "gallery": return (v as ImageValue[])[0]?.url ?? "";
    case "features": return (v as string[]).join(", ");
    case "faq": return (v as FaqValue[]).map((x) => x.q).join(" · ");
  }
  return "";
}

/** HTML (ya escapado) de un valor para los textos con formato. */
export function htmlValue(ctx: RenderCtx, key: string, part?: string): string {
  const f = ctx.def.fields.find((x) => x.key === key);
  const v = ctx.data[key];
  if (!f || v == null) return esc(plainValue(ctx, key, part));
  switch (f.type) {
    case "rich": return String(v);
    case "gallery": return `<div class="studio-collection-gallery">${(v as ImageValue[]).map((g) => `<img src="${esc(g.url)}" alt="${esc(g.alt)}" loading="lazy" />`).join("")}</div>`;
    case "features": return `<ul>${(v as string[]).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
    case "faq": return `<dl>${(v as FaqValue[]).map((x) => `<dt>${esc(x.q)}</dt><dd>${esc(x.a)}</dd>`).join("")}</dl>`;
    case "image": return part ? esc(plainValue(ctx, key, part)) : `<img src="${esc((v as ImageValue).url)}" alt="${esc((v as ImageValue).alt)}" loading="lazy" />`;
    case "link": return part ? esc(plainValue(ctx, key, part)) : `<a href="${esc((v as LinkValue).url)}">${esc((v as LinkValue).label || (v as LinkValue).url)}</a>`;
    case "relation": { const r = ctx.relations?.[key]; return r ? `<a href="${esc(r.url)}">${esc(r.title)}</a>` : ""; }
    default: return esc(plainValue(ctx, key, part));
  }
}

const URL_KEYS = new Set(["url", "linkUrl", "buttonUrl", "imageUrl", "mobileImageUrl", "src", "href", "videoUrl", "button2Url", "secondaryUrl", "iconUrl", "backImageUrl", "backButtonUrl"]);

function resolveString(s: string, ctx: RenderCtx, key: string): string {
  if (!hasFieldTokens(s)) return s;
  if (key === "html") return s.replace(TOKEN_RE, (_a, k: string, part?: string) => htmlValue(ctx, k, part));
  const isUrl = URL_KEYS.has(key);
  return s.replace(TOKEN_RE, (_a, k: string, part?: string) => {
    const t = plainValue(ctx, k, part);
    // Una dirección enlazada solo se acepta si es segura; si no, queda vacía (el bloque no muestra un enlace roto)
    return isUrl ? safeLink(t) : t;
  });
}

/** Un bloque cuyo texto enlaza un campo vacío (o un campo ausente de esta ficha) se oculta, salvo que sea estructural. */
function blockLinksEmptyField(b: PageBlock, ctx: RenderCtx): boolean {
  const d = b.data as Record<string, unknown>;
  const mainKeys = ["html", "title", "text", "url", "imageUrl", "buttonUrl"];
  if (!mainKeys.some((k) => typeof d[k] === "string" && hasFieldTokens(d[k]))) return false;
  // Solo se oculta si TODOS sus textos enlazados quedan vacíos (una imagen o un enlace con contenido cuentan como no vacíos)
  const resolved = mainKeys.flatMap((k) => (typeof d[k] === "string" && hasFieldTokens(d[k]) ? [resolveString(d[k] as string, ctx, k)] : []));
  return resolved.every((s) => !(/<(img|a|ul|dl)\b/i.test(s) || s.replace(/<[^>]*>/g, "").trim()));
}

/** Aplica los enlaces a campo a una lista de bloques (también dentro de secciones y ventanas). Función pura. */
export function bindEntryToBlocks(blocks: PageBlock[], ctx: RenderCtx): PageBlock[] {
  const out: PageBlock[] = [];
  for (const b of blocks) {
    if (b.type === "section" || b.type === "modal") {
      const cols = (b.data as { columns: Array<{ blocks: PageBlock[] }> }).columns.map((c) => ({ blocks: bindEntryToBlocks(c.blocks, ctx) }));
      out.push({ ...b, data: { ...b.data, columns: cols } } as PageBlock);
      continue;
    }
    if (blockLinksEmptyField(b, ctx) && (b.type === "text" || b.type === "image" || b.type === "heading" || b.type === "button" || b.type === "cta")) continue;
    out.push({ ...b, data: bindValue(b.data, ctx, "") as PageBlock["data"] } as PageBlock);
  }
  return out;
}

function bindValue(v: unknown, ctx: RenderCtx, key: string): unknown {
  if (typeof v === "string") return resolveString(v, ctx, key);
  if (Array.isArray(v)) return v.map((x) => bindValue(x, ctx, key));
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bindValue(x, ctx, k)]));
  return v;
}

/** Claves de campo que usa una lista de bloques (para avisar de enlaces rotos y de campos sin usar). */
export function usedFieldKeys(blocks: PageBlock[]): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") { for (const m of Array.from(v.matchAll(TOKEN_RE))) found.add(m[1]); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) Object.values(v).forEach(walk);
  };
  walk(blocks.map((b) => b.data));
  return Array.from(found);
}

/** Enlaces de la plantilla que apuntan a un campo que ya no existe. */
export function brokenFieldLinks(blocks: PageBlock[], fields: Pick<FieldDef, "key">[]): string[] {
  const ok = new Set(["titulo", "categoria", "url", "slug", ...fields.map((f) => f.key)]);
  return usedFieldKeys(blocks).filter((k) => !ok.has(k));
}

// ─── SEO y datos estructurados ────────────────────────────────────────────────

export interface EntrySeo {
  title: string;
  description: string;
  canonical: string;
  image: string;
  noindex: boolean;
  jsonLd: string | null;
}

export function jsonForScript(o: unknown): string {
  return JSON.stringify(o).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).trimEnd() + "…");

export function buildEntrySeo(args: {
  def: CollectionDef;
  content: EntryContent;
  slug: string;
  origin: string;
  brand: string;
  publishedAt?: number;
  updatedAt?: number;
  prices?: Record<string, ResolvedPrice | null>;
  fallbackImage?: string;
}): EntrySeo {
  const { def, content, slug, origin } = args;
  const base = origin.replace(/\/+$/, "");
  const path = entryPath(def.prefix, slug);
  const canonical = `${base}${path}`;
  const summaryKey = def.fields.find((f) => f.role === "summary")?.key;
  const imageKey = def.fields.find((f) => f.role === "image")?.key;
  const priceKey = def.fields.find((f) => f.role === "price")?.key;
  const dateKey = def.fields.find((f) => f.role === "date")?.key;
  const summary = summaryKey ? stripTags(String(content.data[summaryKey] ?? "")) : "";
  const imgVal = imageKey ? (content.data[imageKey] as ImageValue | undefined) : undefined;
  const absolute = (u: string) => (/^https:\/\//i.test(u) ? u : u ? `${base}${u}` : "");
  const image = absolute(content.socialImage || imgVal?.url || args.fallbackImage || "");
  const title = content.seoTitle || (args.brand ? `${content.title} | ${args.brand}` : content.title);
  const description = clip(content.seoDescription || summary, LIMITS.seoDescription);

  let jsonLd: string | null = null;
  const graph: Array<Record<string, unknown>> = [];
  const price = priceKey ? args.prices?.[priceKey] ?? null : null;
  const dateVal = dateKey ? String(content.data[dateKey] ?? "") : "";
  const common = { "@context": "https://schema.org", name: content.title, url: canonical, ...(description ? { description } : {}), ...(image ? { image } : {}) };
  switch (def.schemaType) {
    case "Product":
      graph.push({ ...common, "@type": "Product", ...(price ? { offers: { "@type": "Offer", price: (price.amountCents / 100).toFixed(2), priceCurrency: price.currency, url: canonical } } : {}) });
      break;
    case "Service":
      graph.push({ ...common, "@type": "Service", ...(args.brand ? { provider: { "@type": "Organization", name: args.brand } } : {}), ...(price ? { offers: { "@type": "Offer", price: (price.amountCents / 100).toFixed(2), priceCurrency: price.currency } } : {}) });
      break;
    case "Course":
      graph.push({ ...common, "@type": "Course", ...(args.brand ? { provider: { "@type": "Organization", name: args.brand } } : {}) });
      break;
    case "Article":
      graph.push({ ...common, "@type": "Article", headline: clip(content.title, 110), ...(args.publishedAt ? { datePublished: new Date(args.publishedAt).toISOString() } : {}), ...(args.updatedAt ? { dateModified: new Date(args.updatedAt).toISOString() } : {}), ...(args.brand ? { publisher: { "@type": "Organization", name: args.brand } } : {}) });
      break;
    case "Event":
      // Un evento sin fecha de inicio no es válido para buscadores: no se emite
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) graph.push({ ...common, "@type": "Event", startDate: dateVal });
      break;
    case "Person":
      graph.push({ ...common, "@type": "Person" });
      break;
    default:
      break;
  }
  // Preguntas frecuentes de la ficha: datos estructurados de FAQ, solo con preguntas reales y visibles
  const faqField = def.fields.find((f) => f.type === "faq");
  const faq = faqField ? (content.data[faqField.key] as FaqValue[] | undefined) : undefined;
  if (def.schemaType !== "none" && faq?.length) {
    graph.push({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) });
  }
  if (graph.length) jsonLd = jsonForScript(graph.length === 1 ? graph[0] : graph);
  return { title, description, canonical, image, noindex: content.noindex, jsonLd };
}

// ─── CSV ──────────────────────────────────────────────────────────────────────

/** CSV mínimo (comillas dobles, `,` o `;` como separador). Sin dependencias. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

export interface CsvPlanRow { line: number; slug: string; raw: EntryInputRaw; errors: string[] }

/**
 * Plan de importación: la primera fila son los encabezados (título, dirección, categoría o la clave/nombre de un campo).
 * Valores de lista: separados por `|`. Imagen: URL. Enlace: `URL|texto`. FAQ: `pregunta::respuesta|pregunta::respuesta`.
 * No escribe nada: devuelve las filas con sus errores para que la persona decida.
 */
export function planCsvImport(def: Pick<CollectionDef, "fields" | "categories">, text: string, sanitizeRich?: (h: string) => string): { rows: CsvPlanRow[]; headerErrors: string[] } {
  const table = parseCsv(text);
  const headerErrors: string[] = [];
  if (table.length < 2) return { rows: [], headerErrors: ["El archivo no tiene filas de datos"] };
  if (table.length - 1 > LIMITS.csvRows) return { rows: [], headerErrors: [`Máximo ${LIMITS.csvRows} filas por importación`] };
  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const header = table[0].map((h) => fold(h));
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const iTitle = col(["titulo", "title", "nombre", "name"]);
  const iSlug = col(["direccion", "slug", "url"]);
  const iCat = col(["categoria", "category"]);
  if (iTitle < 0) headerErrors.push("Falta la columna «título»");
  const byField = def.fields.map((f) => ({ f, i: col([fold(f.key), fold(f.label)]) }));
  const unknown = header.filter((h, i) => h && i !== iTitle && i !== iSlug && i !== iCat && !byField.some((x) => x.i === i));
  if (unknown.length) headerErrors.push(`Columnas que no corresponden a ningún campo (se ignoran): ${unknown.join(", ")}`);
  if (iTitle < 0) return { rows: [], headerErrors };
  const rows: CsvPlanRow[] = [];
  const seen = new Set<string>();
  table.slice(1).forEach((cells, n) => {
    const get = (i: number) => (i >= 0 ? (cells[i] ?? "").trim() : "");
    const title = get(iTitle);
    const slug = get(iSlug) ? slugify(get(iSlug)) : slugify(title);
    const data: Record<string, unknown> = {};
    for (const { f, i } of byField) {
      const v = get(i);
      if (i < 0 || v === "") continue;
      data[f.key] = csvValue(f, v);
    }
    const raw: EntryInputRaw = { title, category: get(iCat), data };
    const errors: string[] = [];
    const sp = entrySlugProblem(slug);
    if (sp) errors.push(sp);
    if (seen.has(slug)) errors.push("Dirección repetida en el archivo");
    seen.add(slug);
    const v = validateEntry(def, raw, sanitizeRich);
    if (!v.ok) errors.push(...v.errors);
    rows.push({ line: n + 2, slug, raw, errors });
  });
  return { rows, headerErrors };
}

function csvValue(f: FieldDef, v: string): unknown {
  switch (f.type) {
    case "image": return { url: v, alt: "" };
    case "gallery": return v.split("|").map((u) => ({ url: u.trim(), alt: "" })).filter((x) => x.url);
    case "link": { const [url, ...label] = v.split("|"); return { url: url.trim(), label: label.join("|").trim() }; }
    case "features": return v.split("|").map((x) => x.trim()).filter(Boolean);
    case "faq": return v.split("|").map((p) => { const [q, ...a] = p.split("::"); return { q: (q ?? "").trim(), a: a.join("::").trim() }; });
    case "price": return { ref: v };
    default: return v;
  }
}

/** Ficha → valores en una fila CSV (para exportar y para la ficha de ejemplo). */
export function entryToCsvRow(def: Pick<CollectionDef, "fields">, e: { slug: string; title: string; category: string; data: EntryData }): string[] {
  const cell = (f: FieldDef): string => {
    const v = e.data[f.key];
    if (v == null) return "";
    switch (f.type) {
      case "image": return (v as ImageValue).url;
      case "gallery": return (v as ImageValue[]).map((x) => x.url).join("|");
      case "link": return `${(v as LinkValue).url}|${(v as LinkValue).label}`;
      case "features": return (v as string[]).join("|");
      case "faq": return (v as FaqValue[]).map((x) => `${x.q}::${x.a}`).join("|");
      case "price": return (v as PriceValue).ref;
      case "boolean": return v ? "sí" : "no";
      default: return String(v);
    }
  };
  return [e.title, e.slug, e.category, ...def.fields.map(cell)];
}

/** Los valores que empiezan por = + - @ se prefijan para que una hoja de cálculo no los ejecute como fórmula. */
export const csvSafeCell = (s: string): string => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map((c) => `"${csvSafeCell(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
}

// ─── Plantilla inicial de la ficha ────────────────────────────────────────────

/**
 * Maqueta automática de una ficha: cabecera con el título (y la imagen y el resumen si la colección los tiene) y un bloque por
 * campo, ya enlazados. Es solo el punto de partida: la persona rediseña la plantilla en el editor de bloques y lo que cambie
 * aquí se aplica a TODAS las fichas. Un bloque cuyo campo está vacío en una ficha no se muestra.
 */
export function defaultTemplateBlocks(def: Pick<CollectionDef, "fields">): PageBlock[] {
  const imageKey = def.fields.find((f) => f.role === "image")?.key;
  const summaryKey = def.fields.find((f) => f.role === "summary")?.key;
  const blocks: PageBlock[] = [
    createBlock("hero", {
      title: tokenFor("titulo"),
      subtitle: summaryKey && def.fields.find((f) => f.key === summaryKey)?.type === "text" ? tokenFor(summaryKey) : "",
      imageUrl: imageKey ? tokenFor(imageKey, "url") : "",
      imageAlt: imageKey ? tokenFor(imageKey, "alt") : "",
      buttonLabel: "",
      buttonUrl: "",
    }),
  ];
  for (const f of def.fields) {
    if (f.key === imageKey || (f.key === summaryKey && f.type === "text")) continue;
    switch (f.type) {
      case "image":
        blocks.push(createBlock("image", { url: tokenFor(f.key, "url"), alt: tokenFor(f.key, "alt"), caption: "" }));
        break;
      case "link":
        blocks.push(createBlock("button", { label: tokenFor(f.key, "label"), url: tokenFor(f.key, "url") }));
        break;
      case "rich": case "gallery": case "features": case "faq":
        blocks.push(createBlock("text", { title: f.label, html: tokenFor(f.key), align: "left" }));
        break;
      default:
        blocks.push(createBlock("text", { title: f.label, html: `<p>${tokenFor(f.key)}</p>`, align: "left" }));
    }
  }
  return blocks;
}
