/**
 * Opiniones de clientes del sitio (módulo «Opiniones de clientes» del Studio): las opiniones APROBADAS en el idioma de la página
 * y, si se quiere, un formulario para dejar una nueva. Nada se publica sin aprobación: cada opinión nueva queda pendiente en
 * Reseñas. Antispam: campo trampa invisible y tiempo mínimo de relleno (el servidor además limita las peticiones por IP).
 * En el editor y en la vista previa no se envía nada. No se muestra el correo ni ninguna valoración inventada (0 = sin estrellas).
 */
import { useId, useRef, useState } from "react";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Carousel } from "@/components/site/Carousel";
import { SmartLink } from "@/components/site/SmartLink";
import { trpc } from "@/lib/trpc";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useLegalHref } from "@/hooks/useLegalHref";
import { cn } from "@/lib/utils";
import type { BlockDataMap } from "@shared/pageBlocks";

type Data = BlockDataMap["site_reviews"];
const LOCALES = ["de", "es", "en"] as const;
type L = (typeof LOCALES)[number];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Idioma de la opinión: el de la página si es uno de los admitidos; si no, español. */
function reviewLocale(locale: string | null | undefined): L {
  return (LOCALES as readonly string[]).includes(locale ?? "") ? (locale as L) : "es";
}

function Stars({ value, label }: { value: number; label: string }) {
  if (value < 1) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-primary" role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn("h-4 w-4", n <= value ? "fill-current" : "opacity-25")} aria-hidden />
      ))}
    </span>
  );
}

function dateLabel(d: string | null, locale: L): string {
  if (!d) return "";
  const t = new Date(`${d}T12:00:00`);
  return Number.isNaN(t.getTime()) ? "" : new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(t);
}

type Review = { id: number; authorName: string; title: string | null; body: string; rating: number; date: string | null; reply: string | null };

const TEXTS: Record<L, { more: string; readMore: string; readLess: string }> = {
  de: { more: "Mehr anzeigen", readMore: "Weiterlesen", readLess: "Weniger anzeigen" },
  es: { more: "Mostrar más", readMore: "Leer más", readLess: "Leer menos" },
  en: { more: "Show more", readMore: "Read more", readLess: "Show less" },
};
/** Un testimonio largo se recorta y se despliega entero con «Leer más» (sin cambiar ni resumir su texto). */
const LONG_BODY = 380;

function ReviewCard({ r, locale, data }: { r: Review; locale: L; data: Data }) {
  const [open, setOpen] = useState(false);
  const long = r.body.length > LONG_BODY;
  return (
    <figure className="flex h-full flex-col rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
      <Stars value={r.rating} label={`${r.rating}/5`} />
      {r.title && <p className="mt-2 font-heading text-base font-semibold [overflow-wrap:anywhere]">{r.title}</p>}
      <blockquote className={cn("mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]", long && !open && "line-clamp-[9]")}>{r.body}</blockquote>
      {long && (
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-2 self-start text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {open ? data.readLessLabel || TEXTS[locale].readLess : data.readMoreLabel || TEXTS[locale].readMore}
        </button>
      )}
      <figcaption className="mt-auto pt-4 text-sm font-semibold text-foreground">
        {r.authorName}
        {dateLabel(r.date, locale) && <span className="block text-xs font-normal text-muted-foreground">{dateLabel(r.date, locale)}</span>}
      </figcaption>
      {r.reply && <p className="mt-3 rounded-xl bg-muted/60 px-4 py-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.reply}</p>}
    </figure>
  );
}

export function SiteReviewsView({ data, preview, editing }: { data: Data; preview?: boolean; editing?: boolean }) {
  const { locale: siteLocale } = useSiteLocale();
  const locale = reviewLocale(siteLocale);
  const limit = Number(data.limit) || 6;
  const carousel = data.layout === "carousel";
  const utils = trpc.useUtils();
  const q = trpc.reviews.getSiteReviews.useQuery({ locale, limit }, { staleTime: 60_000, retry: false });
  const [more, setMore] = useState<Review[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const first = (q.data?.reviews ?? []) as Review[];
  const items = [...first, ...more.filter((m) => !first.some((f) => f.id === m.id))];
  const total = q.data?.total ?? 0;
  const showForm = data.showForm !== "off";
  const writeLink = data.writeLabel && data.writeUrl ? { label: data.writeLabel, href: data.writeUrl } : null;
  const viewAll = data.viewAllLabel && data.viewAllUrl ? { label: data.viewAllLabel, href: data.viewAllUrl } : null;
  if (!q.isLoading && !items.length && !showForm && !editing) return null;
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const r = await utils.reviews.getSiteReviews.fetch({ locale, limit: Math.min(limit, 50), offset: items.length });
      setMore((prev) => [...prev, ...(r.reviews as Review[])]);
    } finally {
      setLoadingMore(false);
    }
  };
  const cards = items.map((r) => <ReviewCard key={r.id} r={r} locale={locale} data={data} />);
  return (
    <div>
      {q.isLoading ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3" aria-hidden>
          {/* Reserva el espacio real (tantas tarjetas como el límite, de la altura de una tarjeta): al llegar los datos, lo de debajo no salta (CLS) */}
          {Array.from({ length: Math.min(limit, 12) }, (_, i) => (
            <div key={i} className="h-[21.5rem] animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : items.length ? (
        carousel ? (
          <Carousel perView={{ mobile: 1, tablet: 2, desktop: 3 }} label={data.title || "Opiniones"}>
            {cards}
          </Carousel>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">{cards}</div>
        )
      ) : data.emptyText ? (
        <p className="rounded-2xl border border-dashed border-border px-6 py-8 text-center text-sm text-muted-foreground">{data.emptyText}</p>
      ) : null}
      {!carousel && items.length > 0 && items.length < total && (
        <div className="mt-8 text-center">
          <Button type="button" variant="outline" size="lg" onClick={loadMore} disabled={loadingMore || preview || !!editing}>
            {data.moreLabel || TEXTS[locale].more}
          </Button>
        </div>
      )}
      {(viewAll || writeLink) && (
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          {viewAll && (
            <Button asChild variant="outline" size="lg">
              <SmartLink href={viewAll.href} preview={preview}>{viewAll.label}</SmartLink>
            </Button>
          )}
          {writeLink && (
            <Button asChild size="lg">
              <SmartLink href={writeLink.href} preview={preview}>{writeLink.label}</SmartLink>
            </Button>
          )}
        </div>
      )}
      {showForm && (
        <div id="formulario-opinion" className="scroll-mt-24">
          <SiteReviewForm data={data} locale={locale} preview={preview} editing={editing} />
        </div>
      )}
    </div>
  );
}

function SiteReviewForm({ data, locale, preview, editing }: { data: Data; locale: L; preview?: boolean; editing?: boolean }) {
  const id = useId();
  const privacyHref = useLegalHref("privacidad");
  const shownAt = useRef(Date.now());
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [consent, setConsent] = useState(false);
  const [trap, setTrap] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const send = trpc.reviews.submitSiteReview.useMutation();

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (preview || editing) return setError(locale === "de" ? "Vorschau: Es wird nichts gesendet." : "Vista previa: no se envía nada.");
    if (name.trim().length < 2 || body.trim().length < 10) return setError(data.errorMessage);
    if (email.trim() && !EMAIL_RE.test(email.trim())) return setError(data.errorMessage);
    if (!consent) return setError(data.noConsentMessage);
    try {
      await send.mutateAsync({
        authorName: name.trim(),
        authorEmail: email.trim() || undefined,
        rating,
        body: body.trim(),
        locale,
        consent: true,
        website: trap,
        elapsedMs: Date.now() - shownAt.current,
      });
      setDone(true);
    } catch {
      setError(data.errorMessage);
    }
  };

  if (done) {
    return (
      <p role="status" className="mx-auto mt-10 max-w-2xl rounded-2xl bg-muted/60 px-6 py-5 text-center text-base text-foreground">
        {data.successMessage}
      </p>
    );
  }
  const field = "w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto mt-10 max-w-2xl rounded-2xl border border-border bg-card p-6 text-left shadow-sm sm:p-8">
      {data.formTitle && <h3 className="font-heading text-xl font-semibold text-foreground">{data.formTitle}</h3>}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Web
          <input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} name="website" />
        </label>
      </div>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-n`} className="mb-1 block text-sm font-medium text-foreground">{data.nameLabel}</label>
          <input id={`${id}-n`} className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" required />
        </div>
        <div>
          <label htmlFor={`${id}-e`} className="mb-1 block text-sm font-medium text-foreground">{data.emailLabel}</label>
          <input id={`${id}-e`} type="email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="email" />
        </div>
      </div>
      <fieldset className="mt-4">
        <legend className="mb-1 text-sm font-medium text-foreground">{data.ratingLabel}</legend>
        <div className="flex items-center gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setRating(rating === n ? 0 : n)}
              aria-pressed={rating >= n}
              aria-label={`${n}/5`}
              className="rounded p-1 text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Star className={cn("h-6 w-6", n <= rating ? "fill-current" : "opacity-30")} aria-hidden />
            </button>
          ))}
        </div>
      </fieldset>
      <div className="mt-4">
        <label htmlFor={`${id}-b`} className="mb-1 block text-sm font-medium text-foreground">{data.bodyLabel}</label>
        <textarea id={`${id}-b`} className={cn(field, "min-h-32 resize-y")} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} required />
      </div>
      <div className="mt-4 flex items-start gap-3">
        <input id={`${id}-c`} type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-[hsl(var(--primary))]" />
        <label htmlFor={`${id}-c`} className="text-sm leading-relaxed text-muted-foreground">
          {data.consentText}{" "}
          <a href={privacyHref} className="font-medium text-primary underline underline-offset-4" target="_blank" rel="noopener noreferrer">
            {data.privacyLabel}
          </a>
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <button type="submit" disabled={send.isPending} className="mt-6 h-12 rounded-full bg-primary px-8 text-base font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:opacity-60">
        {data.buttonLabel}
      </button>
    </form>
  );
}
