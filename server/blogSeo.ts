/**
 * SEO del blog en el HTML inicial (multiempresa): título, descripción, imagen Open Graph y texto de
 * respaldo de `/blog` y `/blog/:slug`. El canonical lo calcula `buildTenantMeta` con el host de la
 * empresa. Solo entradas publicadas: un borrador o una programada no aportan nada (se sirve el SEO
 * genérico de la empresa). Valores devueltos ya escapados para HTML.
 */
import { escapeHtml, safeUrl } from "./_core/tenantSeo";
import { BLOG_SLUG_RE } from "../shared/blog";

export type BlogRoute = { kind: "list" } | { kind: "post"; slug: string };

export function blogRouteOf(pathname: string): BlogRoute | null {
  const p = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  if (p === "/blog") return { kind: "list" };
  const m = /^\/blog\/([^/]+)$/.exec(p);
  if (m && m[1].length <= 160 && BLOG_SLUG_RE.test(m[1])) return { kind: "post", slug: m[1] };
  return null;
}

export interface BlogSeoPost {
  title: string;
  excerpt: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  featuredImageUrl: string | null;
  /** Para los datos estructurados (opcionales: sin ellos no se emite Article). */
  slug?: string;
  authorName?: string | null;
  publishedAt?: number | null;
  updatedAt?: Date | string | null;
}

export interface BlogSeoOverride {
  title: string;
  description: string;
  h1: string;
  body: string;
  image?: string;
  /** Datos estructurados Article (JSON ya serializado y a salvo para incrustar en <script>). Solo en una entrada. */
  jsonLd?: string;
}

/** Serializa para un <script type="application/ld+json">: nada que cierre la etiqueta o rompa el análisis. */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

const isoOf = (v: number | Date | string | null | undefined): string | undefined => {
  if (v === null || v === undefined || v === "") return undefined;
  const d = new Date(v as number | string);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};

/** Article de schema.org de una entrada publicada. Sin autor ni fechas inventados: lo que no hay no se emite. */
export function articleJsonLd(
  post: BlogSeoPost & { title: string },
  o: { url: string; brand: string; locale?: string | null; description: string; image?: string },
): string {
  const published = isoOf(post.publishedAt);
  const modified = isoOf(post.updatedAt);
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: clip(post.title.trim(), 110),
    description: o.description,
    inLanguage: (o.locale ?? "").toLowerCase().split("-")[0] || undefined,
    mainEntityOfPage: { "@type": "WebPage", "@id": o.url },
    url: o.url,
    image: o.image || undefined,
    datePublished: published,
    dateModified: modified ?? published,
    author: post.authorName?.trim() ? { "@type": "Person", name: post.authorName.trim() } : o.brand ? { "@type": "Organization", name: o.brand } : undefined,
    publisher: o.brand ? { "@type": "Organization", name: o.brand } : undefined,
  };
  return safeJsonLd(data);
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Descripción del listado en el idioma de la URL (las demás cadenas del listado son el nombre de la empresa y «Blog»). */
export function blogListDescription(locale: string | null | undefined, brand: string): string {
  const l = (locale ?? "es").toLowerCase().split("-")[0];
  if (l === "de") return brand ? `Neuigkeiten und Artikel von ${brand}.` : "Neuigkeiten und Artikel.";
  if (l === "en") return brand ? `News and articles from ${brand}.` : "News and articles.";
  return brand ? `Noticias y artículos de ${brand}.` : "Noticias y artículos.";
}

export interface BlogSeoOpts {
  /** URL pública canónica de la entrada (sin escapar): con ella se emiten los datos estructurados Article. */
  url?: string | null;
  /** Idioma de la URL (por defecto, el principal). */
  locale?: string | null;
  /** Textos traducidos de la entrada: sustituyen a los del principal sin mezclar idiomas. */
  meta?: { title: string; excerpt: string | null; metaTitle: string | null; metaDescription: string | null } | null;
}

export async function blogMetaOverride(
  pathname: string,
  brandName: string,
  deps: { licensed: () => Promise<boolean>; getPost: (slug: string) => Promise<BlogSeoPost | null> },
  opts: BlogSeoOpts = {},
): Promise<BlogSeoOverride | null> {
  const route = blogRouteOf(pathname);
  if (!route) return null;
  if (!(await deps.licensed())) return null;
  const brand = brandName.trim();
  const withBrand = (t: string) => (brand ? `${t} | ${brand}` : t);
  if (route.kind === "list") {
    const title = withBrand("Blog");
    const description = blogListDescription(opts.locale, brand);
    return { title: escapeHtml(title), description: escapeHtml(description), h1: "Blog", body: escapeHtml(description) };
  }
  const base = await deps.getPost(route.slug);
  if (!base) return null;
  const post: BlogSeoPost = opts.meta ? { ...base, title: opts.meta.title, excerpt: opts.meta.excerpt, metaTitle: opts.meta.metaTitle, metaDescription: opts.meta.metaDescription } : base;
  const title = clip(withBrand((post.metaTitle || post.title).trim()), 160);
  const description = clip((post.metaDescription || post.excerpt || post.title).trim(), 300);
  const image = safeUrl(post.featuredImageUrl ?? undefined);
  const jsonLd = opts.url ? articleJsonLd(post, { url: opts.url, brand, locale: opts.locale, description, image: image ?? undefined }) : undefined;
  return {
    title: escapeHtml(title),
    description: escapeHtml(description),
    jsonLd,
    h1: escapeHtml(post.title),
    body: escapeHtml(clip((post.excerpt ?? "").trim(), 300)),
    image: image ? escapeHtml(image) : undefined,
  };
}

/** Con las dependencias reales: licencia `cms-blog` de la empresa en curso y entrada publicada. */
export async function blogMetaForRequest(pathname: string, brandName: string, opts: BlogSeoOpts = {}): Promise<BlogSeoOverride | null> {
  const { getCapabilityAccess } = await import("./_core/capabilities/access");
  const { getPublishedPost } = await import("./blogDb");
  return blogMetaOverride(pathname, brandName, {
    licensed: async () => (await getCapabilityAccess().check("cms-blog", { write: false })).allowed,
    getPost: (slug) => getPublishedPost(slug, Date.now()),
  }, opts);
}
