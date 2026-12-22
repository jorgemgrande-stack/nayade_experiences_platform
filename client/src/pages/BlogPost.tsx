/**
 * /blog/:slug — entrada PUBLICADA del blog de la empresa. Un borrador o una entrada programada no se
 * sirve (el servidor devuelve null → 404).
 */
import { Link, useParams } from "wouter";
import { trpc } from "@/lib/trpc";
import PublicLayout from "@/components/PublicLayout";
import NotFound from "@/pages/NotFound";
import { useTenantTheme } from "@/components/TenantTheme";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { blogBase, formatPostDate } from "./Blog";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { siteUiText } from "@shared/siteUiText";
import { ArrowLeft } from "lucide-react";
import { RICH_TEXT_CLASS } from "@/components/site/richText";

export default function BlogPost() {
  const { slug = "", locale: routeLocale } = useParams<{ slug: string; locale?: string }>();
  const site = useSiteLocale();
  const uiLocale = routeLocale ?? site.locale;
  const t = siteUiText(uiLocale);
  const base = blogBase(routeLocale);
  const localeArg = routeLocale ? { locale: routeLocale } : {};
  const valid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
  const { theme } = useTenantTheme();
  const q = trpc.blog.publicGet.useQuery({ slug, ...localeArg }, { enabled: valid, retry: false });
  const post = q.data;
  const brand = theme?.brandName ?? "";

  useDocumentMeta(
    post
      ? {
          title: ((t) => (brand && !t.toLowerCase().includes(brand.toLowerCase()) ? `${t} | ${brand}` : t))(post.metaTitle || post.title),
          description: post.metaDescription || post.excerpt || post.title,
          image: post.featuredImageUrl && /^https?:\/\//i.test(post.featuredImageUrl) ? post.featuredImageUrl : null,
        }
      : null,
  );

  if (!valid) return <NotFound />;
  if (q.isLoading) {
    return (
      <PublicLayout>
        <div role="status" className="min-h-[60vh] flex items-center justify-center text-muted-foreground">{t.blogEntryLoading}</div>
      </PublicLayout>
    );
  }
  if (q.error && q.error.data?.code !== "FORBIDDEN") {
    return (
      <PublicLayout>
        <div role="alert" className="container py-16 text-center text-muted-foreground">{t.blogEntryError}</div>
      </PublicLayout>
    );
  }
  if (!post) return <NotFound />;

  return (
    <PublicLayout>
      <article className="container py-12 md:py-16 max-w-3xl" lang={(post as { contentLocale?: string }).contentLocale ?? uiLocale}>
        <p className="mb-6">
          <Link href={base} className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
            <ArrowLeft size={16} aria-hidden="true" />{t.blogBack}
          </Link>
        </p>
        <header className="mb-8">
          {post.category && (
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">
              <Link href={`${base}?categoria=${encodeURIComponent(post.category)}`} className="hover:underline underline-offset-4">{post.category}</Link>
            </p>
          )}
          <h1 className="mt-2 text-3xl md:text-4xl font-heading font-bold text-foreground">{post.title}</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            <time dateTime={post.publishedAt ? new Date(post.publishedAt).toISOString() : undefined}>{formatPostDate(post.publishedAt, uiLocale)}</time>
            {post.authorName && <span> · {post.authorName}</span>}
          </p>
          {post.excerpt && <p className="mt-4 text-lg text-muted-foreground">{post.excerpt}</p>}
        </header>
        {post.featuredImageUrl && (
          <img src={post.featuredImageUrl} alt={post.featuredImageAlt ?? ""} className="w-full rounded-2xl object-cover aspect-[16/9] mb-8" />
        )}
        {/* HTML saneado en servidor con lista blanca (server/_core/htmlSanitize.ts) */}
        <div className={`${RICH_TEXT_CLASS} max-w-none`} dangerouslySetInnerHTML={{ __html: post.html }} />
      </article>
    </PublicLayout>
  );
}
