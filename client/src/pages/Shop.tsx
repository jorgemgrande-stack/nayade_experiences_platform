/**
 * Catálogo de una pyme (`/tienda` y, en una web multidioma, `/<idioma>/tienda`): sus productos y servicios
 * publicados, con buscador y categorías propias. Cada tarjeta lleva a su ficha en el idioma de la página.
 *  - Los que se contratan por solicitud salen con su insignia («Por solicitud», «Bajo petición», «Próximamente»).
 *  - Precio «desde» (la opción más barata, como en la ficha) solo si el producto enseña precio.
 *  - Título: la etiqueta del menú que enlaza aquí («Angebote», «Programas y servicios»…) o «Tienda» en su idioma.
 *  - `?categoria=<slug>` abre el catálogo filtrado (botones de las páginas de la empresa).
 * Nada de otra empresa ni textos sectoriales.
 */
import { useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { ArrowRight, CalendarClock, Clock, ImageIcon, LayoutGrid, Search, Tag } from "lucide-react";
import PublicLayout from "@/components/PublicLayout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { usePublicContact } from "@/hooks/usePublicPhone";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { formatEuros, productPath, SHOP_PATH } from "@shared/storefront";
import { isPurchasable } from "@shared/shopOrders";
import { onlinePayable } from "@shared/purchaseState";
import { useStorefront } from "@/components/StorefrontRoute";
import { offerModeOf, showsPrice } from "@shared/offerMode";
import { offerBadgeText, siteUiText, type SiteUiText } from "@shared/siteUiText";
import { TestSaleBadge, useTestSale } from "@/components/site/TestSale";
import { shopTitleFromMenu } from "@shared/tenantNav";

type Item = {
  id: number;
  slug: string;
  title: string;
  categoryId?: number | null;
  shortDescription?: string | null;
  image1?: string | null;
  coverImageUrl?: string | null;
  duration?: string | null;
  datePending?: boolean;
  basePrice?: string | null;
  isActive?: boolean | null;
  isPublished?: boolean | null;
  offerMode?: string | null;
  fromPrice?: number | null;
  hasOptions?: boolean;
};

function ShopProductCard({ item, href, t, locale, payable, testSale }: {
  item: Item;
  href: string;
  t: SiteUiText;
  locale: string;
  payable: boolean;
  testSale: boolean;
}) {
  const img = item.image1 || item.coverImageUrl;
  const mode = offerModeOf(item);
  const amount = item.fromPrice ?? Number(item.basePrice);
  const price = amount > 0 && showsPrice(item) ? formatEuros(amount) : null;
  const offerBadge = mode === "fixed" ? null : offerBadgeText(t, mode);
  const soldOut = !offerBadge && !isPurchasable(item);
  const soonOnline = !offerBadge && !soldOut && !payable;
  const duration = item.duration?.trim();

  return (
    <li className="min-w-0">
      <Link
        href={href}
        className="group flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-card text-card-foreground shadow-sm transition-shadow hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
      >
        <div className="relative isolate flex min-h-56 flex-col gap-8 overflow-hidden bg-muted p-5 sm:min-h-64 xl:min-h-72 xl:p-6">
          {img ? (
            <img src={img} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105" loading="lazy" decoding="async" />
          ) : (
            <ImageIcon className="absolute left-1/2 top-1/2 -z-10 size-16 -translate-x-1/2 -translate-y-1/2 text-muted-foreground/30" aria-hidden="true" />
          )}
          <div className="flex flex-wrap items-start gap-2">
            {soldOut && <span className="rounded-full bg-foreground px-3 py-1 text-xs font-semibold text-background">{t.soldOut}</span>}
            {soonOnline && <span data-testid="insignia-pronto-online" className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">{t.soonOnline}</span>}
            {offerBadge && <span data-testid="insignia-oferta" className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">{offerBadge}</span>}
            {testSale && <TestSaleBadge locale={locale} className="ml-auto" />}
          </div>
          <div className={cn("mt-auto break-words", img && "-mx-5 -mb-5 bg-gradient-to-t from-black/95 from-0% via-black/80 via-55% to-transparent px-5 pb-5 pt-14 text-white xl:-mx-6 xl:-mb-6 xl:px-6 xl:pb-6")}>
            <h3 className="font-heading text-2xl font-semibold leading-tight xl:text-[1.7rem]">{item.title}</h3>
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-4 p-5 xl:p-6">
          {item.shortDescription && <p className="line-clamp-2 text-sm leading-6 text-muted-foreground">{item.shortDescription}</p>}
          {(duration || item.datePending) && (
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
              {duration && <span className="inline-flex items-start gap-2"><Clock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{duration}</span>}
              {item.datePending && <span className="inline-flex items-start gap-2"><CalendarClock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{t.datePending}</span>}
            </div>
          )}
          <div className={cn("mt-auto flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/60 p-3", !price && "justify-end")}>
            {price && (
              <p className="flex flex-col">
                {item.hasOptions && <span className="text-xs font-medium text-muted-foreground">{t.from}</span>}
                <span className={cn("text-2xl font-semibold leading-tight tabular-nums", soldOut && "text-muted-foreground")}>{price}</span>
              </p>
            )}
            <span className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">
              {t.viewDetails}<ArrowRight className="size-4 shrink-0" aria-hidden="true" />
            </span>
          </div>
        </div>
      </Link>
    </li>
  );
}

/** Productos por página (el máximo que sirve la consulta pública). */
const PAGE = 50;

/** Texto sin acentos ni mayúsculas, para buscar «cafe» y encontrar «Café». */
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function Shop() {
  const { brandName } = usePublicContact();
  const site = useSiteLocale();
  const t = siteUiText(site.locale);
  const localeArg = site.prefix ? { locale: site.prefix } : {};
  const params = new URLSearchParams(useSearch());
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  const [pages, setPages] = useState(1);
  const queries = trpc.useQueries((q) => Array.from({ length: pages }, (_, i) => q.public.getExperiences({ limit: PAGE, offset: i * PAGE, includeSoldOut: true, withFromPrice: true, ...localeArg })));
  const { data: categories = [] } = trpc.public.getCategories.useQuery(site.prefix ? { locale: site.prefix } : undefined);
  const { data: menu } = trpc.public.getMenuItems.useQuery({ zone: "header", ...localeArg }, { staleTime: 5 * 60 * 1000 });
  const shopHref = site.prefix ? `/${site.prefix}${SHOP_PATH}` : SHOP_PATH;
  // Sin pasarela de cobro activa, lo comprable se anuncia «Pronto disponible online» (la ficha y el pago lo repiten)
  const { storefront } = useStorefront();
  const isTestSale = useTestSale();
  const payable = onlinePayable(storefront?.payments);
  const title = shopTitleFromMenu(menu as Array<{ label?: string | null; url?: string | null; isActive?: boolean | null }> | undefined, shopHref) ?? t.shop;
  useDocumentMeta({ title: brandName ? `${title} · ${brandName}` : title });

  const isLoading = queries[0]?.isLoading ?? true;
  const loadingMore = pages > 1 && !!queries[pages - 1]?.isLoading;
  const last = queries[pages - 1]?.data as Item[] | undefined;
  const hasMore = !!last && last.length === PAGE;
  const dataKey = queries.map((q) => q.dataUpdatedAt).join(",");
  const items = useMemo(() => {
    const seen = new Set<number>();
    return queries.flatMap((q) => (q.data ?? []) as Item[]).filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataKey]);
  const used = new Set(items.map((i) => i.categoryId));
  const cats = (categories as Array<{ id: number; name: string; slug?: string }>).filter((c) => used.has(c.id));
  // Categoría de la URL hasta que la persona elige otra
  const fromUrl = cats.find((c) => c.slug && c.slug === params.get("categoria"))?.id ?? null;
  const active = touched ? category : fromUrl;
  const choose = (id: number | null) => { setTouched(true); setCategory(id); };
  const q = fold(search.trim());
  const shown = items.filter((i) => (!q || fold(`${i.title} ${i.shortDescription ?? ""}`).includes(q)) && (!active || i.categoryId === active));
  const shownByCategory = new Map<number | null, Item[]>();
  const categoryIds = new Set(cats.map((c) => c.id));
  for (const item of shown) {
    const id = item.categoryId != null && categoryIds.has(item.categoryId) ? item.categoryId : null;
    const group = shownByCategory.get(id);
    if (group) group.push(item);
    else shownByCategory.set(id, [item]);
  }
  const groups = [
    ...cats.map((c) => ({ id: c.id, label: c.name, items: shownByCategory.get(c.id) ?? [] })),
    { id: null, label: t.shopOtherProducts, items: shownByCategory.get(null) ?? [] },
  ].filter((group) => group.items.length > 0);
  const href = (slug: string) => (site.prefix ? `/${site.prefix}${productPath(slug)}` : productPath(slug));

  return (
    <PublicLayout>
      <section className="container pt-10 pb-6">
        <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground">{title}</h1>
        {items.length > 0 && (
          <div className="mt-6 space-y-3">
            <div className="relative max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <Input aria-label={t.searchShop} placeholder={t.searchPlaceholder} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
            {cats.length > 1 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t.categoriesLabel}>
                <button type="button" aria-pressed={!active} onClick={() => choose(null)} className={cn("inline-flex min-h-10 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", !active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80")}>
                  <LayoutGrid className="size-4" aria-hidden="true" />{t.allCategories}
                </button>
                {cats.map((c) => (
                  <button key={c.id} type="button" aria-pressed={active === c.id} onClick={() => choose(c.id)} className={cn("inline-flex min-h-10 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", active === c.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80")}>
                    <Tag className="size-4" aria-hidden="true" />{c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="container pb-16 text-foreground">
        {isLoading ? (
          <div className="py-16 flex justify-center" role="status" aria-label={t.loading}>
            <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : shown.length === 0 ? (
          <div className="py-16 text-center text-muted-foreground space-y-3">
            <p>{items.length === 0 ? t.noProducts : t.noMatches}</p>
            {items.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => { setSearch(""); choose(null); }}>{t.viewAll}</Button>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-12">
              {groups.map((group) => {
                const headingId = `shop-category-${group.id ?? "other"}`;
                const hasHeading = group.id !== null || groups.length > 1;
                return (
                  <section key={group.id ?? "other"} aria-labelledby={hasHeading ? headingId : undefined}>
                    {hasHeading && (
                      <h2 id={headingId} className="mb-5 flex items-center gap-3 border-b border-border pb-3 font-heading text-2xl font-semibold md:text-3xl">
                        <Tag className="size-5 shrink-0 text-primary" aria-hidden="true" />{group.label}
                      </h2>
                    )}
                    <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:gap-7">
                      {group.items.map((item) => (
                        <ShopProductCard key={item.id} item={item} href={href(item.slug)} t={t} locale={site.locale} payable={payable} testSale={isTestSale(item.id)} />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
            {hasMore && (
              <div className="mt-8 flex justify-center">
                <Button variant="outline" onClick={() => setPages((n) => n + 1)} disabled={loadingMore}>{loadingMore ? t.loadingMore : t.loadMore}</Button>
              </div>
            )}
          </>
        )}
      </section>
    </PublicLayout>
  );
}
