/**
 * «Elige tu lunes de inicio»: calendario por meses en el que solo se pueden pulsar los días desde los que hay un bono completo
 * (las semanas seguidas, abiertas y con plaza para todos). Los inicios los decide el servidor (`recurringSessions.preview`).
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fillUiText, type SiteUiText } from "@shared/siteUiText";

const TAG: Record<string, string> = { de: "de-DE", es: "es-ES", en: "en-GB", fr: "fr-FR" };

/** «YYYY-MM-DD» del instante en la zona de la oferta (nunca la del navegador). */
export const localDay = (ms: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/** Semanas (lunes a domingo) de un mes «YYYY-MM»; null = hueco. */
export function monthGrid(month: string): Array<string | null> {
  const [y, m] = month.split("-").map(Number);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};

export default function RecurringStartPicker({ open, onOpenChange, title, starts, timezone, selected, sessionsCount, locale, t, onPick }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; starts: number[]; timezone: string; selected: number | null; sessionsCount: number; locale: string; t: SiteUiText; onPick: (startsAt: number) => void;
}) {
  const tag = TAG[locale.slice(0, 2)] ?? "es-ES";
  // El diálogo se pinta fuera de la página: sigue el tema de la WEB (claro u oscuro), no el del panel
  const { adminTheme, publicTheme } = useTheme();
  const light = adminTheme === "dark" && publicTheme === "light" ? "force-light bg-background text-foreground " : "";
  const byDay = useMemo(() => new Map(starts.map((s) => [localDay(s, timezone), s])), [starts, timezone]);
  const months = useMemo(() => Array.from(new Set(starts.map((s) => localDay(s, timezone).slice(0, 7)))).sort(), [starts, timezone]);
  const [shown, setShown] = useState<string | null>(null);
  const first = months[0];
  const last = months[months.length - 1];
  const month = shown ?? (selected ? localDay(selected, timezone).slice(0, 7) : first);
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + i))));
  const chosenDay = selected ? localDay(selected, timezone) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${light}max-w-sm`} data-testid="selector-inicio">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{fillUiText(t.recurringPickerHelp, { n: String(sessionsCount) })}</DialogDescription>
        </DialogHeader>
        {month && (
          <div>
            <div className="flex items-center justify-between">
              <button type="button" className="rounded-full p-2 hover:bg-muted disabled:opacity-30" disabled={month <= first} onClick={() => setShown(shiftMonth(month, -1))} aria-label={t.recurringPrevMonth} data-testid="mes-anterior">
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <p className="font-semibold first-letter:uppercase" aria-live="polite" data-testid="mes-visible">{new Intl.DateTimeFormat(tag, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`))}</p>
              <button type="button" className="rounded-full p-2 hover:bg-muted disabled:opacity-30" disabled={month >= last} onClick={() => setShown(shiftMonth(month, 1))} aria-label={t.recurringNextMonth} data-testid="mes-siguiente">
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-2 grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground" aria-hidden="true">
              {weekdays.map((w) => <span key={w}>{w}</span>)}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {monthGrid(month).map((day, i) => {
                if (!day) return <span key={`h${i}`} />;
                const startsAt = byDay.get(day);
                const label = new Intl.DateTimeFormat(tag, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={!startsAt}
                    aria-label={label}
                    aria-pressed={chosenDay === day}
                    data-dia={day}
                    onClick={() => { if (startsAt) { onPick(startsAt); onOpenChange(false); } }}
                    className={`aspect-square rounded-lg text-sm tabular-nums ${chosenDay === day ? "bg-primary font-semibold text-primary-foreground" : startsAt ? "border border-primary/50 font-semibold text-foreground hover:bg-primary/10" : "text-muted-foreground/40"}`}
                  >
                    {Number(day.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
