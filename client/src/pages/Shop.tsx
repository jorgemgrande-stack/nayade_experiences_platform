/**
 * Catálogo de una pyme (`/tienda` y, en una web multidioma, `/<idioma>/tienda`): sus productos y servicios
 * publicados, con buscador y categorías propias. Cada tarjeta lleva a su ficha en el idioma de la página.
 *  - Los que se contratan por solicitud salen con su insignia («Por solicitud», «Bajo petición», «Próximamente»).
 *  - Precio «desde» (la opción más barata, como en la ficha) solo si el producto enseña precio.
 *  - Título: la etiqueta del menú que enlaza aquí («Angebote», «Programas y servicios»…) o «Tienda» en su idioma.
 *  - `?categoria=<slug>` abre el catálogo filtrado (botones de las páginas de la empresa).
 * Nada de otra empresa ni textos sectoriales.
 */
import { useEffect, useMemo, useState } from "react";
import { Link, useSearch } from "wouter";
import { ArrowRight, CalendarClock, Clock, ImageIcon, LayoutGrid, MapPin, Search, Tag, Users } from "lucide-react";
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
import { offerModeOf, requestCtaLabel, showsPrice } from "@shared/offerMode";
import { editionModeText, fillUiText, offerBadgeText, siteUiText, type SiteUiText } from "@shared/siteUiText";
import { productCardExcerpt } from "@shared/productCardExcerpt";
import { formatEditionDates } from "@shared/editions";
import { TestSaleBadge, useTestSale } from "@/components/site/TestSale";
import { shopTitleFromMenu } from "@shared/tenantNav";

export type ShopCardItem = Item;
type Item = {
  id: number;
  slug: string;
  title: string;
  categoryId?: number | null;
  shortDescription?: string | null;
  description?: string | null;
  requestCtaLabel?: string | null;
  image1?: string | null;
  coverImageUrl?: string | null;
  duration?: string | null;
  durationDays?: number | null;
  maxPersons?: number | null;
  serviceDateMode?: string | null;
  datePending?: boolean;
  nextEdition?: { startsAt: number; endsAt: number | null; timezone: string; datePrecision: string; mode: "online" | "presencial" | "hibrido"; locationNote: string; seatsLeft: number | null } | null;
  basePrice?: string | null;
  isActive?: boolean | null;
  isPublished?: boolean | null;
  offerMode?: string | null;
  fromPrice?: number | null;
  hasOptions?: boolean;
};

/**
 * Tarjeta de oferta: foto de proporción fija (1,63:1) con el título encima, resumen comercial, datos que constan
 * y franja de precio alineada abajo. Nada se inventa: sin dato, no hay icono.
 */
export function ShopProductCard({ item, href, t, locale, payable, testSale, actionLabel, requestLabel, featured }: {
  item: Item;
  href: string;
  t: SiteUiText;
  locale: string;
  payable: boolean;
  testSale: boolean;
  /** Texto propio de la página que enseña la tarjeta (p. ej. «Ver retiro»); sin él, el de la tienda */
  actionLabel?: string;
  requestLabel?: string;
  /** Único producto de un bloque: ficha ancha con la foto al lado */
  featured?: boolean;
}) {
  const img = item.image1 || item.coverImageUrl;
  const mode = offerModeOf(item);
  const amount = item.fromPrice ?? Number(item.basePrice);
  const price = amount > 0 && showsPrice(item) ? formatEuros(amount) : null;
  const offerBadge = mode === "fixed" ? null : offerBadgeText(t, mode);
  const soldOut = !offerBadge && !isPurchasable(item);
  const soonOnline = !!price && mode === "fixed" && !soldOut && !payable;
  const requestsInfo = mode !== "fixed" || (!soldOut && (!price || soonOnline || item.datePending));
  const request = requestLabel?.trim() || (mode !== "fixed" && item.requestCtaLabel?.trim() ? requestCtaLabel(item) : t.requestInfo);
  const action = requestsInfo ? request : actionLabel?.trim() || t.viewDetails;
  const actionHref = requestsInfo ? `${href}?solicitar=1` : href;
  const priceStatus = offerBadge ?? (soldOut ? t.soldOut : t.shopPriceOnRequest);
  const { kicker, body } = productCardExcerpt(item.shortDescription, item.description);
  const next = item.nextEdition;
  const format = next ? editionModeText(t, next.mode) : null;
  const nextDate = next?.datePrecision === "exact"
    ? fillUiText(t.shopNextDate, { date: formatEditionDates(next.startsAt, next.endsAt, next.timezone, false, locale === "de" ? "de-DE" : locale === "en" ? "en-GB" : "es-ES") })
    : null;
  const availability = nextDate ?? (item.datePending ? t.datePending
    : item.serviceDateMode === "none" && mode === "fixed" && !soldOut && !soonOnline && !!price && !testSale ? t.shopNoFixedDate : null);
  const duration = item.duration?.trim() || (item.durationDays && item.durationDays > 0
    ? item.durationDays === 1 ? t.shopOneDay : fillUiText(t.daysCount, { n: item.durationDays })
    : null);
  const place = next?.locationNote?.trim();
  const people = next?.seatsLeft != null && next.seatsLeft > 0
    ? fillUiText(t.seatsLeft, { n: next.seatsLeft })
    : item.maxPersons && item.maxPersons > 0 ? fillUiText(t.shopMaxParticipants, { n: item.maxPersons }) : null;
  const logistics = [duration, place && place.toLowerCase() !== (format ?? "").toLowerCase() ? place : null].filter(Boolean).join(" · ");
  const facts = [
    { key: "availability", icon: CalendarClock, text: availability },
    { key: "logistics", icon: duration ? Clock : MapPin, text: logistics },
    { key: "people", icon: Users, text: people },
  ].filter((fact) => fact.text);
  const overlay = !!img;

  return (
    <li className={cn("min-w-0", featured && "col-span-full")} data-testid="tarjeta-oferta" data-producto={item.id}>
      <article className={cn("h-full overflow-hidden rounded-3xl border border-border bg-card text-card-foreground shadow-sm transition-shadow hover:shadow-lg", featured ? "flex flex-col lg:grid lg:grid-cols-2 lg:grid-rows-[1fr_auto]" : "flex flex-col")}>
        <Link href={href} className={cn("group relative isolate block aspect-[163/100] w-full shrink-0 overflow-hidden bg-muted focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring", featured && "lg:row-span-2 lg:aspect-auto lg:h-full lg:min-h-[24rem]")} data-zona="foto">
          {img ? (
            <img src={img} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105" loading="lazy" decoding="async" />
          ) : (
            <ImageIcon className="absolute left-1/2 top-1/2 size-16 -translate-x-1/2 -translate-y-1/2 text-muted-foreground/30" aria-hidden="true" />
          )}
          <div className="absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-2 p-4">
            <span className="flex flex-wrap gap-2">
              {soldOut && <span className="rounded-full bg-foreground px-3 py-1 text-xs font-semibold text-background">{t.soldOut}</span>}
              {soonOnline && <span data-testid="insignia-pronto-online" className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">{t.soonOnline}</span>}
              {offerBadge && <span data-testid="insignia-oferta" className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">{offerBadge}</span>}
            </span>
            {testSale && <TestSaleBadge locale={locale} className="ml-auto bg-card text-card-foreground shadow-md" />}
          </div>
          <div className={cn("absolute inset-x-0 bottom-0 break-words px-6 pb-5 pt-16", overlay && "bg-gradient-to-t from-black/90 via-black/65 to-transparent text-white")} data-zona="titulo">
            {format && <p className="mb-1 text-xs font-semibold uppercase tracking-wider opacity-90">{format}</p>}
            <h3 className="line-clamp-3 font-heading text-xl font-semibold leading-tight 2xl:text-[1.75rem]">{item.title}</h3>
          </div>
        </Link>
        <div className="flex flex-1 flex-col gap-3 px-5 py-5 xl:px-6" data-zona="texto">
          {(kicker || body) && (
            <div className="space-y-1.5" data-zona="descripcion">
              {kicker && <p className="text-sm font-medium text-card-foreground">{kicker}</p>}
              {body && <p className="line-clamp-4 break-words leading-6 text-muted-foreground">{body}</p>}
            </div>
          )}
          {facts.length > 0 && (
            <ul className="mt-auto flex flex-wrap gap-2 text-sm text-card-foreground" data-zona="datos">
              {facts.map((f) => (
                <li key={f.key} className="inline-flex min-w-0 items-start gap-2 rounded-lg bg-muted px-2.5 py-1.5"><f.icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 break-words">{f.text}</span></li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex min-h-[5.25rem] flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/60 px-5 py-3 xl:px-6" data-zona="precio">
          {price ? (
            <p className="flex flex-col">
              {item.hasOptions && <span className="text-xs font-medium text-muted-foreground">{t.from}</span>}
              <span className={cn("font-heading text-2xl font-semibold leading-tight tabular-nums xl:text-3xl", soldOut && "text-muted-foreground")}>{price}</span>
            </p>
          ) : <p className="text-sm font-semibold text-card-foreground">{priceStatus}</p>}
          <Link href={actionHref} aria-label={`${action} · ${item.title}`} className="inline-flex min-w-0 items-center gap-2 break-words rounded-full bg-primary px-3.5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring xl:px-5">
            <span className="min-w-0">{action}</span><ArrowRight className="size-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </article>
    </li>
  );
}

/** Casi todo el ancho útil, con márgenes laterales proporcionales. */
const WIDE = "mx-auto w-full max-w-[2200px] px-4 sm:px-6 lg:px-[2.7vw]";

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
  // Todo el catálogo desde la entrada: mientras la última página venga llena, se pide la siguiente
  useEffect(() => {
    if (hasMore && !loadingMore) setPages((n) => n + 1);
  }, [hasMore, loadingMore]);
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
    <PublicLayout loading={isLoading}>
      <section className={cn(WIDE, "pt-6 pb-4")}>
        <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground">{title}</h1>
        {/* Mientras llega el catálogo se reserva el sitio del buscador y de las categorías: al aparecer, el listado no salta (CLS) */}
        {isLoading && (
          <div className="mt-4 space-y-3" aria-hidden="true" data-testid="filtros-reservados">
            <div className="h-9 max-w-md rounded-md bg-muted/60" />
            <div className="h-11" />
          </div>
        )}
        {items.length > 0 && (
          <div className="mt-4 space-y-3">
            <div className="relative max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <Input aria-label={t.searchShop} placeholder={t.searchPlaceholder} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
            {cats.length > 1 && (
              <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&>button]:shrink-0" role="group" aria-label={t.categoriesLabel}>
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

      <section className={cn(WIDE, "pb-16 text-foreground")} data-testid="catalogo" data-total={items.length} data-mostrados={shown.length}>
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
            <div className="space-y-8">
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
                    <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 2xl:gap-7">
                      {group.items.map((item) => (
                        <ShopProductCard key={item.id} item={item} href={href(item.slug)} t={t} locale={site.locale} payable={payable} testSale={isTestSale(item.id)} />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
            {(hasMore || loadingMore) && (
              <p className="mt-8 text-center text-sm text-muted-foreground" role="status">{t.loadingMore}</p>
            )}
          </>
        )}
      </section>
    </PublicLayout>
  );
}
