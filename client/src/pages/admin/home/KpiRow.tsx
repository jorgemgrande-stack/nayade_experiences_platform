/**
 * Fila de indicadores del Inicio: icono, cifra grande, etiqueta y periodo. Verde = cobrado, ámbar = pendiente de
 * cobro, azul = volumen que entra. Cada cifra abre el listado filtrado por su misma definición (shared/homeQueues.ts).
 * Distingue 0 real, dato parcial y no disponible; la variación solo con un periodo anterior equivalente.
 */
import { Link } from "wouter";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Hourglass, Inbox, Wallet, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { TONE_BADGE, TONE_TEXT, type Tone } from "@/lib/panelTones";
import { PanelError } from "@/components/admin/PanelStates";
import type { HomePeriod, HomeSummary, Sourced } from "@shared/coreHomeSummary";
import { homeQueueHref } from "@shared/homeQueues";
import { Skeleton, SourceNote } from "./HomeBlocks";

function Kpi({ icon: Icon, tone, label, period, value, detail, href, s, note, trend }: {
  icon: LucideIcon; tone: Tone; label: string; period: string; value: string; detail?: string; href: string; s: Sourced<unknown>; note?: string; trend?: number | null;
}) {
  const { t } = useI18n();
  const off = s.status === "unavailable";
  const Trend = (trend ?? 0) >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <Link href={href} data-testid="home-kpi" className="group flex min-w-0 items-start gap-3 rounded-xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className={cn("inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border", TONE_BADGE[off ? "neutral" : tone])} aria-hidden="true"><Icon className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        <span className={cn("mt-1 block font-bold leading-none tracking-tight tabular-nums", off ? "text-xl text-muted-foreground" : cn("text-3xl", TONE_TEXT[tone]))}>{off ? t("home.source.unavailable") : value}</span>
        <span className="mt-1.5 block text-xs text-muted-foreground">{period}</span>
        {!off && detail && (
          <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            {trend != null && <Trend className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            {detail}
          </span>
        )}
        <SourceNote s={s} note={note} />
        <span className="mt-2 flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 group-hover:underline">{t("home.summary.seeDetail")} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></span>
      </span>
    </Link>
  );
}

export function KpiRow({ days, summary: s, loading, error, onRetry, can }: {
  days: HomePeriod; summary: HomeSummary | undefined; loading: boolean; error?: unknown; onRetry: () => void; can: { collected: boolean; receivable: boolean; requests: boolean };
}) {
  const { t, format: f } = useI18n();
  if (error) return <PanelError error={error} onRetry={onRetry} title={t("home.summary.loadError")} />;
  if (loading && !s) return <Skeleton rows={1} label={t("home.summary.loading")} />;
  if (!s) return null;
  const lastDays = t("home.kpi.lastDays", { days });
  const c = s.collected?.data ?? null;
  const change = c?.change ?? null;
  const cards = [
    can.collected && s.collected && (
      <Kpi key="c" icon={Wallet} tone="success" label={t("home.summary.collected")} period={lastDays} value={f.currency(c?.amount ?? 0)}
        detail={c ? (change == null ? t("home.summary.collectedDetail", { n: c.count }) : t("home.summary.collectedChange", { pct: `${change > 0 ? "+" : ""}${f.percent(change)}`, days })) : undefined}
        trend={change} href={homeQueueHref("collected", days)} s={s.collected} note={c ? t("home.source.collectedNoDate", { n: c.coverage.withoutPaidAt }) : undefined} />
    ),
    can.receivable && s.receivable && (
      <Kpi key="r" icon={Hourglass} tone="warning" label={t("home.summary.receivable")} period={t("home.kpi.balance")} value={f.currency(s.receivable.data?.amount ?? 0)}
        detail={t("home.kpi.invoices", { n: s.receivable.data?.count ?? 0 })} href={homeQueueHref("receivable", days)} s={s.receivable} />
    ),
    can.requests && s.requests && (
      <Kpi key="q" icon={Inbox} tone="info" label={t("home.summary.requests")} period={lastDays} value={f.number(s.requests.data?.received ?? 0)}
        detail={t("home.kpi.requestsDetail")} href={homeQueueHref("requestsNew", days)} s={s.requests} />
    ),
  ].filter(Boolean);
  if (cards.length === 0) return null;
  return <div data-be="home-kpis" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{cards}</div>;
}
