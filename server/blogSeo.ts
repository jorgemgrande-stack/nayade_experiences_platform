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
}

export interface BlogSeoOverride {
  title: string;
  description: string;
  h1: string;
  body: string;
  image?: string;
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
  return {
    title: escapeHtml(title),
    description: escapeHtml(description),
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
