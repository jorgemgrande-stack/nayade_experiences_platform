/**
 * Fechas de un bono de sesiones recurrentes (p. ej. MORNING IMPULSE: 4 lunes), calculadas por el servidor con el MISMO
 * cálculo que la concesión al pagar (`recurringSessions.preview`). Se enseñan antes de pagar en la ficha (`box`), en el
 * carrito y en el checkout (`line`). Con calendario publicado, quien compra elige la primera sesión (`start`).
 */
import { useEffect, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { productPath } from "@shared/storefront";
import { Button } from "@/components/ui/button";
import RecurringStartPicker from "@/components/site/RecurringStartPicker";
import { fillUiText, siteUiText } from "@shared/siteUiText";
import { formatSlot, recurringLang, sameStartTime, type SessionSlot } from "@shared/recurringSessions";
import { weekdayName } from "@shared/recurringUpcoming";

const TAG: Record<string, string> = { de: "de-DE", es: "es-ES", en: "en-GB", fr: "fr-FR" };

export function useRecurringPreview(productId: number | undefined, variantId: number | null | undefined, enabled = true, choice: { start?: number | null; people?: number } = {}) {
  return trpc.recurringSessions.preview.useQuery(
    { productId: productId ?? 0, variantId: variantId ?? null, start: choice.start ?? null, people: Math.min(100, Math.max(1, choice.people ?? 1)) },
    { enabled: enabled && !!productId, staleTime: 30_000, retry: false, placeholderData: keepPreviousData },
  );
}

type Preview = NonNullable<ReturnType<typeof useRecurringPreview>["data"]>;

/** Día de la semana de los inicios («lunes», «Montag») según el primero publicado, en el idioma de la página. */
function startWeekday(d: Preview, locale: string): string {
  const ms = d.starts[0] ?? d.upcoming[0]?.startsAt;
  if (!ms) return "";
  const iso = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, weekday: "short" }).format(new Date(ms))] ?? 1;
  const name = weekdayName(iso, locale);
  return locale.startsWith("de") ? name : name.toLowerCase();
}

function SessionList({ slots, timezone, locale }: { slots: SessionSlot[]; timezone: string; locale: string }) {
  const lang = recurringLang(locale);
  return (
    <ol className="mt-2 space-y-1 text-foreground">
      {slots.map((s) => (
        <li key={s.n}>{s.n}. {formatSlot(s, timezone, lang)}</li>
      ))}
    </ol>
  );
}

/** Bloque de la ficha: botón de elegir el inicio y, ya elegido, «Tus N sesiones». */
export function RecurringStartBox({ data: d, start, people, locale, onPick, loading }: { data: Preview; start: number | null; people: number; locale: string; onPick: (startsAt: number) => void; loading?: boolean }) {
  const t = siteUiText(locale);
  const [open, setOpen] = useState(false);
  const n = String(d.sessionsCount);
  const pickTitle = fillUiText(t.recurringPickStart, { weekday: startWeekday(d, locale) });
  return (
    <div className="space-y-3" data-testid="bono-inicio">
      <Button type="button" variant={d.slots.length ? "outline" : "secondary"} onClick={() => setOpen(true)} disabled={!d.starts.length} className="w-full h-12 text-base font-semibold" data-testid="elegir-inicio">
        <CalendarDays className="mr-2 h-4 w-4" aria-hidden="true" />{d.slots.length ? t.recurringChangeStart : pickTitle}
      </Button>
      {!d.starts.length && <p className="text-sm text-muted-foreground" role="status">{fillUiText(t.recurringNoStarts, { n, people: String(people) })}</p>}
      {!!start && !d.slots.length && !loading && !!d.starts.length && <p className="text-sm text-destructive" role="alert" data-testid="inicio-no-disponible">{t.recurringStartGone}</p>}
      {!!d.slots.length && (
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm" data-testid="bono-fechas">
          <p className="font-semibold text-foreground flex items-center gap-2"><CalendarDays className="w-4 h-4 text-primary" aria-hidden="true" />{fillUiText(t.recurringYourSessions, { n: String(d.slots.length) })}</p>
          <SessionList slots={d.slots} timezone={d.timezone} locale={locale} />
          <p className="mt-2 text-xs text-muted-foreground">{t.recurringChosenHelp}</p>
        </div>
      )}
      <RecurringStartPicker open={open} onOpenChange={setOpen} title={pickTitle} starts={d.starts} timezone={d.timezone} selected={d.slots.length ? start : null} sessionsCount={d.sessionsCount} locale={locale} t={t} onPick={onPick} />
    </div>
  );
}

export default function RecurringSessionDates({ productId, variantId, locale, mode = "box", start, people, productSlug, onLoaded }: { productId: number | undefined; variantId?: number | null; locale: string; mode?: "box" | "line"; start?: number | null; people?: number; productSlug?: string; onLoaded?: (p: { productId: number; variantId: number | null; firstStartsAt: number }) => void }) {
  const t = siteUiText(locale);
  const site = useSiteLocale();
  const productHref = productSlug ? `${site.prefix ? `/${site.prefix}` : ""}${productPath(productSlug)}` : undefined;
  const q = useRecurringPreview(productId, variantId, true, { start, people });
  const d = q.data;
  // Con inicio elegido, las fechas viajan en la propia línea; la comprobación de «fechas vistas» es solo para las calculadas
  const first = d && !d.chooseStart ? d.slots[0]?.startsAt : undefined;
  useEffect(() => {
    if (onLoaded && productId && first) onLoaded({ productId, variantId: variantId ?? null, firstStartsAt: first });
  }, [onLoaded, productId, variantId, first]);
  if (!d) return null;
  // En la ficha sin compra (por solicitud) no hay nada que elegir: el calendario va en «Próximas sesiones»
  if (d.chooseStart && mode === "box") return null;
  if (!d.slots.length) {
    if (!d.chooseStart || q.isPlaceholderData) return null;
    return (
      <span className="flex items-start gap-1 text-destructive" role="alert" data-testid="inicio-no-disponible">
        <CalendarDays className="w-3 h-3 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{t.recurringStartGone} {productHref && <a className="underline" href={productHref}>{t.recurringChooseOnProduct}</a>}</span>
      </span>
    );
  }
  const lang = recurringLang(locale);
  const n = String(d.slots.length);
  if (mode === "line") {
    // Cada sesión conserva su hora: si una convocatoria se movió (p. ej. 08:00 el 21/12 y 07:30 el resto), la línea no puede
    // mostrar la hora de la primera para todas. Con la misma hora en todas, se mantiene «fechas · hora (zona)».
    const sameTime = sameStartTime(d.slots);
    const dates = d.slots.map((s) => new Intl.DateTimeFormat(TAG[lang] ?? "es-ES", { timeZone: d.timezone, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(s.startsAt)) + (sameTime ? "" : ` ${s.startTime}`)).join(" · ");
    return (
      <span className="flex items-start gap-1" data-testid="bono-fechas">
        <CalendarDays className="w-3 h-3 text-primary shrink-0 mt-0.5" aria-hidden="true" />
        <span>{fillUiText(t.recurringDatesShort, { n, dates })}{sameTime ? ` · ${d.slots[0].startTime}` : ""} ({d.timezone})</span>
      </span>
    );
  }
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm" data-testid="bono-fechas">
      <p className="font-semibold text-foreground flex items-center gap-2"><CalendarDays className="w-4 h-4 text-primary" aria-hidden="true" />{fillUiText(t.recurringDatesTitle, { n })}</p>
      <SessionList slots={d.slots} timezone={d.timezone} locale={locale} />
      <p className="mt-2 text-xs text-muted-foreground">{fillUiText(t.recurringDatesHelp, { n })}</p>
    </div>
  );
}
