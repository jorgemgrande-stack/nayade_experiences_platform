/**
 * Fechas de un bono de sesiones recurrentes (p. ej. MORNING IMPULSE: 4 lunes), calculadas por el servidor con el MISMO
 * cálculo que la concesión al pagar (`recurringSessions.preview`). Se enseñan antes de pagar en la ficha (`box`), en el
 * carrito y en el checkout (`line`). Sin oferta activa no pinta nada.
 */
import { useEffect } from "react";
import { CalendarDays } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { fillUiText, siteUiText } from "@shared/siteUiText";
import { formatSlot, recurringLang } from "@shared/recurringSessions";

const TAG: Record<string, string> = { de: "de-DE", es: "es-ES", en: "en-GB", fr: "fr-FR" };

export function useRecurringPreview(productId: number | undefined, variantId: number | null | undefined, enabled = true) {
  return trpc.recurringSessions.preview.useQuery({ productId: productId ?? 0, variantId: variantId ?? null }, { enabled: enabled && !!productId, staleTime: 60_000, retry: false });
}

export default function RecurringSessionDates({ productId, variantId, locale, mode = "box", onLoaded }: { productId: number | undefined; variantId?: number | null; locale: string; mode?: "box" | "line"; onLoaded?: (p: { productId: number; variantId: number | null; firstStartsAt: number }) => void }) {
  const t = siteUiText(locale);
  const q = useRecurringPreview(productId, variantId);
  const d = q.data;
  const first = d?.slots[0]?.startsAt;
  useEffect(() => {
    if (onLoaded && productId && first) onLoaded({ productId, variantId: variantId ?? null, firstStartsAt: first });
  }, [onLoaded, productId, variantId, first]);
  if (!d || !d.slots.length) return null;
  const lang = recurringLang(locale);
  const n = String(d.slots.length);
  if (mode === "line") {
    const dates = d.slots.map((s) => new Intl.DateTimeFormat(TAG[lang] ?? "es-ES", { timeZone: d.timezone, weekday: "short", day: "numeric", month: "short" }).format(new Date(s.startsAt))).join(" · ");
    return (
      <span className="flex items-start gap-1" data-testid="bono-fechas">
        <CalendarDays className="w-3 h-3 text-primary shrink-0 mt-0.5" aria-hidden="true" />
        <span>{fillUiText(t.recurringDatesShort, { n, dates })}</span>
      </span>
    );
  }
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 text-sm" data-testid="bono-fechas">
      <p className="font-semibold text-foreground flex items-center gap-2"><CalendarDays className="w-4 h-4 text-primary" aria-hidden="true" />{fillUiText(t.recurringDatesTitle, { n })}</p>
      <ol className="mt-2 space-y-1 text-foreground">
        {d.slots.map((s) => (
          <li key={s.n}>{s.n}. {formatSlot(s, d.timezone, lang)}</li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-muted-foreground">{fillUiText(t.recurringDatesHelp, { n })}</p>
    </div>
  );
}
