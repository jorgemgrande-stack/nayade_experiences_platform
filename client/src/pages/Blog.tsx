/**
 * /blog — listado paginado de las entradas PUBLICADAS de la empresa (capacidad `cms-blog`).
 * Parámetros: ?pagina=N y ?categoria=Nombre. Sin la capacidad contratada no se sirve.
 */
import { Link, useParams, useSearch } from "wouter";
import { trpc } from "@/lib/trpc";
import PublicLayout from "@/components/PublicLayout";
import NotFound from "@/pages/NotFound";
import { TenantPage, useTenantTheme } from "@/components/TenantTheme";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { fillUiText, siteUiText } from "@shared/siteUiText";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

export function formatPostDate(ms: number | null | undefined, locale = "es"): string {
  if (!ms) return "";
  try {
    return new Intl.DateTimeFormat(locale === "es" ? "es-ES" : locale, { day: "numeric", month: "long", year: "numeric" }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric" }).format(new Date(ms));
  }
}

/** Dirección del blog en un idioma: «/blog» en el principal, «/de/blog» en un idioma adicional. */
export function blogBase(locale?: string): string {
  return locale ? `/${locale}/blog` : "/blog";
}

function blogHref(page: number, category: string | null, base = "/blog") {
  const qs = new URLSearchParams();
  if (category) qs.set("categoria", category);
  if (page > 1) qs.set("pagina", String(page));
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

export default function Blog() {
  // `locale` solo existe en la ruta de un idioma adicional (la valida LocaleBlogGate antes de llegar aquí)
  const { locale: routeLocale } = useParams<{ locale?: string }>();
  const site = useSiteLocale();
  const t = siteUiText(routeLocale ?? site.locale);
  const lang = routeLocale ?? site.locale;
  const base = blogBase(routeLocale);
  const localeArg = routeLocale ? { locale: routeLocale } : {};
  const params = new URLSearchParams(useSearch());
  const page = Math.max(1, Number.parseInt(params.get("pagina") ?? "1", 10) || 1);
  const category = params.get("categoria")?.trim() || null;
  const { theme } = useTenantTheme();
  const q = trpc.blog.publicList.useQuery({ page, category, ...localeArg }, { retry: false });
  const brand = theme?.brandName ?? "";

  useDocumentMeta({
    title: brand ? `${t.blogTitle} | ${brand}` : t.blogTitle,
    description: brand ? fillUiText(t.blogNewsOf, { brand }) : t.blogNews,
    canonical: `${window.location.origin}${blogHref(page, category, base)}`,
  });

  if (q.error) {
    // Sin el blog contratado: lo de siempre en esa ruta (página propia «blog» de la empresa o 404)
    if (q.error.data?.code === "FORBIDDEN" && theme?.neutralSite) return <TenantPage slug="blog" />;
    if (q.error.data?.code === "FORBIDDEN") return <NotFound />;
  }

  const d = q.data;
  return (
    <PublicLayout>
      <div className="container py-12 md:py-16" lang={lang}>
        <header className="max-w-3xl mb-10">
          <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground">{t.blogTitle}</h1>
          <p className="mt-3 text-muted-foreground">
            {category ? fillUiText(t.blogCategoryOf, { category }) : brand ? fillUiText(t.blogNewsOf, { brand }) : t.blogNews}
          </p>
        </header>

        {d && d.categories.length > 0 && (
          <nav aria-label={t.blogCategories} className="mb-8">
            <ul className="flex flex-wrap gap-2">
              <li>
                <Link
                  href={base}
                  aria-current={!category ? "page" : undefined}
                  className={`inline-block rounded-full border px-4 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${!category ? "bg-primary text-primary-foreground border-primary" : "border-border text-foreground hover:bg-muted"}`}
                >
                  {t.blogAll}
                </Link>
              </li>
              {d.categories.map((c) => (
                <li key={c}>
                  <Link
                    href={blogHref(1, c, base)}
                    aria-current={category === c ? "page" : undefined}
                    className={`inline-block rounded-full border px-4 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${category === c ? "bg-primary text-primary-foreground border-primary" : "border-border text-foreground hover:bg-muted"}`}
                  >
                    {c}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {q.isLoading ? (
          <div role="status" className="py-16 text-center text-muted-foreground">{t.blogLoading}</div>
        ) : q.error ? (
          <div role="alert" className="py-16 text-center text-muted-foreground">{t.blogLoadError}</div>
        ) : !d || d.items.length === 0 ? (
          <div className="py-16 text-center border border-dashed border-border rounded-2xl">
            <p className="text-lg font-medium text-foreground">{t.blogEmpty}</p>
            {category && (
              <p className="mt-2 text-sm">
                <Link href={base} className="text-primary underline underline-offset-4">{t.blogSeeAll}</Link>
              </p>
            )}
          </div>
        ) : (
          <>
            <ul className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
              {d.items.map((p) => (
                <li key={p.slug}>
                  <article className="group h-full flex flex-col rounded-2xl border border-border bg-card overflow-hidden shadow-sm focus-within:ring-2 focus-within:ring-ring">
                    {p.featuredImageUrl && (
                      <img src={p.featuredImageUrl} alt={p.featuredImageAlt ?? ""} loading="lazy" className="w-full aspect-[16/9] object-cover" />
                    )}
                    <div className="flex flex-col flex-1 p-5">
                      {p.category && <p className="text-xs font-semibold uppercase tracking-wide text-primary">{p.category}</p>}
                      <h2 className="mt-1 text-xl font-heading font-bold text-foreground">
                        <Link href={`${base}/${p.slug}`} className="hover:underline underline-offset-4 focus-visible:outline-none">
                          {p.title}
                        </Link>
                      </h2>
                      {p.excerpt && <p className="mt-2 text-sm text-muted-foreground line-clamp-3">{p.excerpt}</p>}
                      <p className="mt-auto pt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <CalendarDays size={14} aria-hidden="true" />
                        <time dateTime={p.publishedAt ? new Date(p.publishedAt).toISOString() : undefined}>{formatPostDate(p.publishedAt, lang)}</time>
                        {p.authorName && <span>· {p.authorName}</span>}
                      </p>
                    </div>
                  </article>
                </li>
              ))}
            </ul>

            {d.pages > 1 && (
              <nav aria-label={t.blogPagination} className="mt-12 flex items-center justify-center gap-2">
                {d.page > 1 ? (
                  <Link href={blogHref(d.page - 1, category, base)} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <ChevronLeft size={16} aria-hidden="true" />{t.blogPrev}
                  </Link>
                ) : null}
                <span className="px-3 py-2 text-sm text-muted-foreground" aria-current="page">
                  {fillUiText(t.blogPage, { page: d.page, pages: d.pages })}
                </span>
                {d.page < d.pages ? (
                  <Link href={blogHref(d.page + 1, category, base)} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {t.blogNext}<ChevronRight size={16} aria-hidden="true" />
                  </Link>
                ) : null}
              </nav>
            )}
          </>
        )}
      </div>
    </PublicLayout>
  );
}
