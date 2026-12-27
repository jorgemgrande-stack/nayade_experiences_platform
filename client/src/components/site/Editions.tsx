/**
 * Convocatorias en la web pública (E-4): lista de próximas fechas de los productos REALES de la tienda (nada se copia),
 * con su estado (plazas abiertas, por solicitud, fechas por confirmar, lista de espera, completa, cerrada) y el botón
 * de solicitud, que abre el formulario (entra en el CRM; no hay compra ni cobro). Lo usan la ficha de producto y el
 * bloque Studio «Próximas fechas», que además puede pintarse como fichas editoriales con la fotografía del producto.
 */
import { useState } from "react";
import { retryKeepFocus } from "@/lib/retryKeepFocus";
import { CalendarDays, Clock, Layers, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ProductRequestDialog, type ProductRequestTarget } from "@/components/site/ProductRequestForm";
import { SmartLink } from "@/components/site/SmartLink";
import { canRequestSeat, type EditionDatePrecision, type PublicEditionState } from "@shared/editions";
import { editionBadgeKind, editionBadgeText, editionCtaText, editionDateLine, stripCategory, type EditionBadgeKind } from "@shared/editionCard";
import { formatEuros, productPath } from "@shared/storefront";
import type { PublicEditionSession } from "@shared/editionSessions";
import { editionSubtitle, eventDurationText, sessionsSummary, startsAtHasTime } from "@shared/editionSummary";
import { productCardExcerpt } from "@shared/productCardExcerpt";
import { cardGridClasses } from "@shared/cardGrid";
import { editionModeText, fillUiText, siteUiText, type SiteUiText } from "@shared/siteUiText";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { endTimeOf, groupRecurringUpcoming, weekdayName, type PublicRecurringOffer } from "@shared/recurringUpcoming";
import { formatEditionDates } from "@shared/editions";

/** Ofertas de bono (sin Zoom): sus convocatorias semanales se agrupan en una tarjeta. Sin tablas o sin ofertas: lista vacía. */
function useRecurringOffers() {
  const q = trpc.recurringSessions.offersPublic.useQuery(undefined, { staleTime: 300_000, retry: false });
  return (q.data ?? []) as PublicRecurringOffer[];
}

/**
 * Tarjeta ÚNICA de un producto con bono de sesiones (p. ej. MORNING IMPULSE): próxima sesión, horario semanal, bono y
 * botón a la ficha. Sin botón de solicitud por fecha: las sesiones no se compran sueltas.
 */
function RecurringGroupCard({ e, offer, t, locale, detailHref, preview, className, editorial }: { e: PublicEditionItem; offer: PublicRecurringOffer; t: SiteUiText; locale: string; detailHref: string; preview?: boolean; className?: string; editorial: boolean }) {
  const [broken, setBroken] = useState(false);
  const img = editorial && !broken && e.productImage ? e.productImage : null;
  const modeText = editionModeText(t, e.mode);
  const place = !e.locationNote ? modeText : e.locationNote.toLowerCase().startsWith(modeText.toLowerCase()) ? e.locationNote : `${modeText} · ${e.locationNote}`;
  const next = formatEditionDates(e.startsAt, null, e.timezone, true, locale === "de" ? "de-DE" : locale === "en" ? "en-GB" : "es-ES");
  const weekly = fillUiText(t.recurringWeeklyLine, { weekday: weekdayName(offer.weekday, locale), start: offer.startTime, end: endTimeOf(offer.startTime, offer.durationMinutes), place: place ?? "" });
  const bono = e.price != null ? fillUiText(t.recurringBonoLine, { n: String(offer.sessionsCount), price: formatEuros(e.price) ?? String(e.price) }) : null;
  return (
    <li className={cn(editorial ? "group flex flex-col overflow-hidden rounded-3xl border border-border/50 bg-card text-card-foreground shadow-sm transition-shadow duration-300 hover:shadow-md" : "flex flex-col rounded-2xl border border-border/50 bg-card p-6 text-card-foreground shadow-sm", className)} data-testid="fecha-convocatoria" data-grupo="bono">
      {editorial && (
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
          {img ? <img src={img} alt="" aria-hidden="true" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" onError={() => setBroken(true)} /> : <BrandFallback />}
        </div>
      )}
      <div className={cn("flex flex-1 flex-col", editorial && "p-6")}>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">{e.categoryName || modeText}</p>
        <h3 className={cn("mt-2 break-words font-heading font-semibold leading-tight", editorial ? "text-2xl" : "text-xl")}>{e.productTitle}</h3>
        <p className="mt-4 flex items-start gap-2 text-sm font-semibold text-foreground">
          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span data-testid="fechas-convocatoria">{t.recurringNextSession}: <span className="first-letter:uppercase">{next}</span></span>
        </p>
        <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          <li className="flex items-start gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className="break-words">{weekly}</span></li>
          {bono && <li className="flex items-start gap-2" data-testid="bono-linea"><Layers className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className="break-words">{bono}</span></li>}
        </ul>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-5">
          <div className="min-w-0">{e.price != null && <p className="text-lg font-semibold leading-tight">{formatEuros(e.price)}</p>}</div>
          <Button asChild size="sm" className="shrink-0" data-testid="ver-fechas">
            <SmartLink href={detailHref} preview={preview}>{t.recurringSeeDates}</SmartLink>
          </Button>
        </div>
      </div>
    </li>
  );
}

/**
 * «Próximas sesiones» de un producto con bono: todas las publicadas, por meses, solo para consulta (no se compran sueltas;
 * el bono se elige en el bloque de compra).
 */
function RecurringCalendar({ items, offer, t, locale }: { items: PublicEditionItem[]; offer: PublicRecurringOffer; t: SiteUiText; locale: string }) {
  const intl = locale === "de" ? "de-DE" : locale === "en" ? "en-GB" : "es-ES";
  const months = new Map<string, PublicEditionItem[]>();
  for (const e of items.filter((x) => x.state !== "closed").sort((a, b) => a.startsAt - b.startsAt)) {
    const key = new Intl.DateTimeFormat(intl, { timeZone: e.timezone, month: "long", year: "numeric" }).format(new Date(e.startsAt));
    months.set(key, [...(months.get(key) ?? []), e]);
  }
  const time = (ms: number, timeZone: string) => new Intl.DateTimeFormat(intl, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
  return (
    <div className="rounded-2xl border border-border/50 bg-card p-6 text-card-foreground shadow-sm" data-testid="calendario-bono">
      <p className="text-sm text-muted-foreground">{fillUiText(t.recurringCalendarHelp, { n: String(offer.sessionsCount) })}</p>
      <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from(months.entries()).map(([month, list]) => (
          <div key={month}>
            <h3 className="text-sm font-semibold first-letter:uppercase">{month}</h3>
            <ul className="mt-2 space-y-1">
              {list.map((e) => (
                <li key={e.id} className="flex items-start gap-2 text-sm" data-testid="sesion-publicada">
                  <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="first-letter:uppercase">
                    {new Intl.DateTimeFormat(intl, { timeZone: e.timezone, weekday: "short", day: "numeric", month: "short" }).format(new Date(e.startsAt))}, {time(e.startsAt, e.timezone)}{e.endsAt ? `–${time(e.endsAt, e.timezone)}` : ""}
                    {e.state !== "open" && <span className="ml-1 text-muted-foreground">· {t.recurringSessionFull}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface PublicEditionItem {
  id: number;
  experienceId: number;
  productTitle: string;
  productSlug: string;
  productImage?: string | null;
  label: string;
  startsAt: number;
  endsAt: number | null;
  timezone: string;
  scheduleNote: string;
  mode: "online" | "presencial" | "hibrido";
  locationNote: string;
  state: PublicEditionState;
  seatsLeft: number | null;
  price: number | null;
  /** Sesiones del paquete (vacío = convocatoria sin sesiones). Nunca traen notas internas. */
  sessions?: PublicEditionSession[];
  /** Categoría del producto (antetítulo de la tarjeta), traducida al idioma de la página si hay traducción validada */
  categoryId?: number | null;
  categoryName?: string | null;
  /** Cómo se presentan las fechas (ausente en respuestas anteriores = confirmadas) */
  datePrecision?: EditionDatePrecision;
  /** Modo comercial y botón del producto (deciden la insignia y el texto del botón) */
  offerMode?: string | null;
  requestCtaLabel?: string | null;
  /** Resumen del producto para las fichas editoriales (en el idioma de la página; null si no hay traducción) */
  productShortDescription?: string | null;
  productDescription?: string | null;
}

/** Presentación de la lista: tarjetas sencillas (ficha de producto, bloque clásico) o fichas editoriales con fotografía. */
export type EditionsLayout = "classic" | "editorial";

const BADGE_STYLE: Record<EditionBadgeKind, string> = {
  open: "bg-primary/10 text-primary",
  by_request: "bg-primary/10 text-primary",
  dates_tbc: "border border-border bg-muted text-muted-foreground",
  coming_soon: "border border-border bg-muted text-muted-foreground",
  waitlist: "bg-secondary text-secondary-foreground",
  full: "bg-secondary text-secondary-foreground",
  closed: "bg-muted text-muted-foreground",
};

/** Lo que una tarjeta enseña de una convocatoria, calculado una vez (sin inventar nada: todo sale de los datos). */
function useCardFacts(e: PublicEditionItem, t: SiteUiText, locale: string, showProduct: boolean) {
  const sessions = e.sessions ?? [];
  const precision: EditionDatePrecision = e.datePrecision ?? "exact";
  const seats = e.state === "open" && e.seatsLeft != null ? (e.seatsLeft === 1 ? t.oneSeatLeft : fillUiText(t.seatsLeft, { n: e.seatsLeft })) : null;
  // En la propia ficha del producto (showProduct=false) el título es la convocatoria y no hay enlace «ver detalles»
  const subtitleRaw = editionSubtitle(e.label, e.productTitle);
  const title = showProduct ? e.productTitle : subtitleRaw ?? e.productTitle;
  const subtitle = showProduct ? subtitleRaw : null;
  const summary = sessions.length ? sessionsSummary(sessions, { locale, t }) : null;
  const summaryLine = summary ? [summary.count, summary.weekday, summary.time, summary.duration].filter((x): x is string => !!x).join(" · ") : null;
  // La duración en días solo tiene sentido con fechas confirmadas y sin sesiones
  const duration = sessions.length || precision !== "exact" ? null : eventDurationText(e.startsAt, e.endsAt, e.timezone, t);
  // Con sesiones la hora va en el resumen; sin ellas, solo si el inicio tiene hora real (a medianoche no se pinta «00:00 h»)
  const dates = editionDateLine(t, { startsAt: e.startsAt, endsAt: e.endsAt, timezone: e.timezone, datePrecision: precision }, { locale, withTime: !sessions.length && precision === "exact" && startsAtHasTime(e.startsAt, e.timezone) });
  const badge = editionBadgeKind({ state: e.state, datePrecision: precision, offerMode: e.offerMode, seatsLeft: e.seatsLeft });
  const cta = editionCtaText(t, { state: e.state, offerMode: e.offerMode, requestCtaLabel: e.requestCtaLabel });
  // «Online · Online (Zoom)» no: si el lugar ya empieza por la modalidad, basta el lugar
  const modeText = editionModeText(t, e.mode);
  const place = !e.locationNote ? modeText : e.locationNote.toLowerCase().startsWith(modeText.toLowerCase()) ? e.locationNote : `${modeText} · ${e.locationNote}`;
  return { sessions, seats, title, subtitle, summaryLine, duration, dates, badge, cta, place };
}

type CardProps = { e: PublicEditionItem; onRequest: (e: PublicEditionItem, cta: string) => void; t: SiteUiText; locale: string; detailHref: string; showProduct: boolean; preview?: boolean; className?: string };

/**
 * Tarjeta sencilla (ficha de producto y bloque clásico): categoría (o modalidad) como antetítulo, el producto como
 * título, la etiqueta de la convocatoria sin sus fechas como subtítulo, UNA línea de fechas, UNA línea de resumen de
 * sesiones (nunca una hora inventada), lugar y plazas, y un pie con precio, botón de solicitud y enlace a la ficha.
 * La nota de horario solo se pinta cuando no hay sesiones (con sesiones repetiría las fechas).
 */
function EditionCard({ e, onRequest, t, locale, detailHref, showProduct, preview, className }: CardProps) {
  const f = useCardFacts(e, t, locale, showProduct);
  return (
    <li className={cn("flex flex-col rounded-2xl border border-border/50 bg-card p-6 text-card-foreground shadow-sm", className)} data-testid="fecha-convocatoria">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">{e.categoryName || editionModeText(t, e.mode)}</p>
          <h3 className="mt-1 break-words font-heading text-xl font-semibold leading-snug">{f.title}</h3>
          {f.subtitle && <p className="mt-0.5 break-words text-sm font-medium text-foreground/80">{f.subtitle}</p>}
        </div>
        <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", BADGE_STYLE[f.badge])} data-testid="estado-convocatoria" data-kind={f.badge}>{editionBadgeText(t, f.badge)}</span>
      </div>
      <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
        <li className="flex items-start gap-2"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className={cn("first-letter:uppercase", f.dates.tentative && "italic")} data-testid="fechas-convocatoria">{f.dates.text}</span></li>
        {f.summaryLine && (
          <li className="flex items-start gap-2" data-testid="sesiones-convocatoria">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="break-words">{f.summaryLine}</span>
          </li>
        )}
        {f.duration && <li className="flex items-start gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{f.duration}</span></li>}
        {!f.sessions.length && e.scheduleNote && <li className="flex items-start gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className="line-clamp-3 whitespace-pre-line break-words">{e.scheduleNote}</span></li>}
        <li className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{f.place}</span></li>
        {f.seats && <li className="flex items-start gap-2"><Users className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{f.seats}</span></li>}
      </ul>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border/60 pt-4">
        <div className="min-w-0">
          {e.price != null && <p className="text-lg font-semibold leading-tight">{formatEuros(e.price)}</p>}
          {showProduct && (
            <SmartLink href={detailHref} preview={preview} className="text-sm text-primary underline-offset-4 hover:underline">
              {t.viewDetails}
            </SmartLink>
          )}
        </div>
        <Button size="sm" className="shrink-0" disabled={!canRequestSeat(e.state)} variant={e.state === "open" ? "default" : "outline"} onClick={() => onRequest(e, f.cta)} data-testid="solicitar-plaza">
          {f.cta}
        </Button>
      </div>
    </li>
  );
}

/** Fondo corporativo elegante cuando el producto no tiene fotografía (o no carga): degradado con los colores de la marca. */
function BrandFallback() {
  return (
    <div className="absolute inset-0 bg-gradient-to-br from-primary/30 via-secondary to-primary/70" aria-hidden="true">
      <div className="absolute -right-10 -top-10 h-44 w-44 rounded-full border border-primary-foreground/20" />
      <div className="absolute -bottom-14 -left-6 h-56 w-56 rounded-full border border-primary-foreground/15" />
    </div>
  );
}

/**
 * Ficha editorial (bloque «Próximas fechas» con presentación «Fichas con fotografía y resumen»): fotografía del
 * producto en proporción 4:3 (o fondo corporativo), categoría e insignia, título serif protagonista, fechas destacadas
 * según su precisión, duración o sesiones, modalidad y lugar, un resumen breve del producto y el pie con el enlace a la
 * ficha y el botón que corresponde al modo comercial del producto. La altura la marca la fila; el botón va al pie.
 */
function EditorialCard({ e, onRequest, t, locale, detailHref, showProduct, preview, className }: CardProps) {
  const f = useCardFacts(e, t, locale, showProduct);
  const [broken, setBroken] = useState(false);
  const img = !broken && e.productImage ? e.productImage : null;
  const excerpt = productCardExcerpt(e.productShortDescription, e.productDescription);
  // La línea previa del resumen no repite la categoría (ya es el antetítulo): «Quantum Healer Training · nivel 2.» → «Nivel 2»
  const kicker = stripCategory(excerpt.kicker, e.categoryName);
  // La nota de horario solo cuando no hay resumen (con resumen suele repetirlo); las fechas tentativas ya lo dicen en su línea
  const note = !f.sessions.length && !excerpt.body && e.scheduleNote ? e.scheduleNote : null;
  return (
    <li className={cn("group flex flex-col overflow-hidden rounded-3xl border border-border/50 bg-card text-card-foreground shadow-sm transition-shadow duration-300 hover:shadow-md", className)} data-testid="fecha-convocatoria" data-layout="editorial">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-muted">
        {img ? (
          <img src={img} alt="" aria-hidden="true" loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" onError={() => setBroken(true)} />
        ) : (
          <BrandFallback />
        )}
      </div>
      <div className="flex flex-1 flex-col p-6">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-xs font-semibold uppercase tracking-widest text-primary">{e.categoryName || editionModeText(t, e.mode)}</p>
          <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", BADGE_STYLE[f.badge])} data-testid="estado-convocatoria" data-kind={f.badge}>{editionBadgeText(t, f.badge)}</span>
        </div>
        <h3 className="mt-2 break-words font-heading text-2xl font-semibold leading-tight">{f.title}</h3>
        {f.subtitle && <p className="mt-1 break-words text-sm font-medium text-foreground/75">{f.subtitle}</p>}
        <p className={cn("mt-4 flex items-start gap-2 text-sm font-semibold text-foreground", f.dates.tentative && "font-medium italic text-foreground/85")}>
          <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="first-letter:uppercase" data-testid="fechas-convocatoria">{f.dates.text}</span>
        </p>
        <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          {f.summaryLine && <li className="flex items-start gap-2" data-testid="sesiones-convocatoria"><Layers className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className="break-words">{f.summaryLine}</span></li>}
          {f.duration && <li className="flex items-start gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{f.duration}</span></li>}
          <li className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className="break-words">{f.place}</span></li>
          {f.seats && <li className="flex items-start gap-2"><Users className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{f.seats}</span></li>}
        </ul>
        {(kicker || excerpt.body) && (
          <div className="mt-4 border-t border-border/60 pt-4" data-testid="resumen-convocatoria">
            {kicker && <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{kicker}</p>}
            {excerpt.body && <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{excerpt.body}</p>}
          </div>
        )}
        {note && <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-muted-foreground">{note}</p>}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-5">
          <div className="min-w-0">
            {e.price != null && <p className="text-lg font-semibold leading-tight">{formatEuros(e.price)}</p>}
            {showProduct && (
              <SmartLink href={detailHref} preview={preview} className="text-sm text-primary underline-offset-4 hover:underline">
                {t.viewDetails}
              </SmartLink>
            )}
          </div>
          <Button size="sm" className="shrink-0" disabled={!canRequestSeat(e.state)} variant={e.state === "open" ? "default" : "outline"} onClick={() => onRequest(e, f.cta)} data-testid="solicitar-plaza">
            {f.cta}
          </Button>
        </div>
      </div>
    </li>
  );
}

/** Próximas fechas visibles. `emptyText` vacío y sin fechas = no pinta nada (salvo en el editor, que lo explica). */
export function EditionsList({
  experienceId,
  productSlug,
  categorySlug,
  limit = 6,
  showProduct = true,
  emptyText = "",
  editing = false,
  preview,
  columns = 3,
  layout = "classic",
}: {
  experienceId?: number;
  productSlug?: string;
  categorySlug?: string;
  limit?: number;
  showProduct?: boolean;
  emptyText?: string;
  editing?: boolean;
  preview?: boolean;
  columns?: 2 | 3;
  layout?: EditionsLayout;
}) {
  // Textos fijos y convocatorias en el idioma de la página (solo traducciones validadas; sin idioma adicional, como siempre)
  const site = useSiteLocale();
  const t = siteUiText(site.locale);
  const q = trpc.public.getExperiences.useQuery({ limit, offset: 0, editions: { experienceId, productSlug: productSlug || undefined, categorySlug: categorySlug || undefined, ...(site.prefix ? { locale: site.prefix } : {}) } }, { staleTime: 60_000, retry: false });
  const [target, setTarget] = useState<{ t: ProductRequestTarget; open: boolean }>({ t: { productId: 0, productTitle: "" }, open: false });
  const offers = useRecurringOffers();
  const items = (q.data ?? []) as unknown as PublicEditionItem[];
  // Bonos de sesiones (MORNING IMPULSE): sus convocatorias semanales en UNA tarjeta
  const entries = groupRecurringUpcoming(items, offers);
  if (q.isLoading) return <div className="h-40 animate-pulse rounded-2xl bg-muted" aria-hidden="true" />;
  if (q.isError && !q.data) {
    return (
      <div role="alert" data-testid="bloque-error" className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-8 text-center text-sm text-muted-foreground">
        <p>{t.blockLoadError}</p>
        <Button type="button" variant="outline" size="sm" onClick={(e) => retryKeepFocus(e.currentTarget, () => q.refetch())}>{t.blockRetry}</Button>
      </div>
    );
  }
  if (!items.length) {
    if (emptyText) return <p className="rounded-2xl border border-dashed border-border bg-muted/40 px-6 py-8 text-center text-muted-foreground">{emptyText}</p>;
    return editing ? <p className="rounded-2xl border-2 border-dashed border-border bg-muted/50 px-6 py-10 text-center text-sm text-muted-foreground">Aquí aparecerán las próximas convocatorias de tus productos. Ahora mismo no hay ninguna abierta o con fecha futura.</p> : null;
  }
  // Rejilla dinámica: una convocatoria centrada, dos en un contenedor acotado, tres a todo el ancho y la última fila
  // (p. ej. dos de cinco) centrada (ver shared/cardGrid)
  const grid = cardGridClasses(entries.length, columns === 3 ? 3 : 2);
  const Card = layout === "editorial" ? EditorialCard : EditionCard;
  return (
    <>
      <ul className={grid.wrap}>
        {entries.map((entry) => entry.kind === "group" ? (
          <RecurringGroupCard
            key={`bono-${entry.e.experienceId}`}
            e={entry.e}
            offer={entry.offer}
            className={grid.item}
            t={t}
            locale={site.locale}
            preview={preview}
            editorial={layout === "editorial"}
            detailHref={site.prefix ? `/${site.prefix}${productPath(entry.e.productSlug)}` : productPath(entry.e.productSlug)}
          />
        ) : (
          <Card
            key={entry.e.id}
            e={entry.e}
            className={grid.item}
            showProduct={showProduct}
            t={t}
            locale={site.locale}
            preview={preview}
            detailHref={site.prefix ? `/${site.prefix}${productPath(entry.e.productSlug)}` : productPath(entry.e.productSlug)}
            onRequest={(x, cta) => setTarget({ t: { productId: x.experienceId, productTitle: x.productTitle, editionId: x.id, editionLabel: x.label, withSeats: true, submitLabel: cta }, open: true })}
          />
        ))}
      </ul>
      <ProductRequestDialog target={target.t} open={target.open} onOpenChange={(o) => setTarget((s) => ({ ...s, open: o }))} preview={preview} />
    </>
  );
}

/** Sección «Próximas fechas» de la ficha de un producto (no pinta nada si el producto no tiene convocatorias visibles). */
export function ProductEditionsSection({ productId }: { productId: number }) {
  const site = useSiteLocale();
  const t = siteUiText(site.locale);
  const offers = useRecurringOffers();
  const offer = offers.find((o) => o.productId === productId) ?? null;
  // Con bono: calendario completo consultable (hasta 50 fechas); sin él: las 12 próximas convocatorias de siempre
  const q = trpc.public.getExperiences.useQuery({ limit: offer ? 50 : 12, offset: 0, editions: { experienceId: productId, ...(site.prefix ? { locale: site.prefix } : {}) } }, { staleTime: 60_000, retry: false });
  if (!q.data || (q.data as unknown[]).length === 0) return null;
  if (offer) {
    return (
      <section className="mt-12" aria-labelledby="calendario-sesiones" data-testid="seccion-fechas">
        <h2 id="calendario-sesiones" className="mb-4 text-xl font-heading font-semibold text-foreground">{t.recurringCalendarTitle}</h2>
        <RecurringCalendar items={q.data as unknown as PublicEditionItem[]} offer={offer} t={t} locale={site.locale} />
      </section>
    );
  }
  return (
    <section className="mt-12" aria-labelledby="proximas-fechas" data-testid="seccion-fechas">
      <h2 id="proximas-fechas" className="mb-4 text-xl font-heading font-semibold text-foreground">{t.upcomingDates}</h2>
      <EditionsList experienceId={productId} limit={12} showProduct={false} columns={2} />
    </section>
  );
}
