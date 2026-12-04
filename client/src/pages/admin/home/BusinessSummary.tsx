/**
 * Segundo tramo del Inicio. «¿Cómo evolucionan mis cobros?»: línea diaria con sus fechas y valores, máximo y media en
 * texto y tabla para lectores de pantalla. «¿Hasta dónde llegan las solicitudes?»: embudo de las recibidas en el
 * periodo (cada etapa dentro de la anterior), con barras y cifras visibles; cada etapa abre sus oportunidades.
 */
import { Link } from "wouter";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useI18n } from "@/i18n/I18nProvider";
import type { HomePeriod, HomeSummary } from "@shared/coreHomeSummary";
import { homeQueueHref, type HomeQueueKey } from "@shared/homeQueues";
import { Block, BlockLink, SourceNote } from "./HomeBlocks";

/** Lectura en texto de la serie: máximo y media (para leer el gráfico sin color ni ratón). Pura. */
export function describeSeries(series: Array<{ date: string; amount: number }>): { max: number; maxDay: string; avg: number } | null {
  if (series.length === 0 || series.every((p) => p.amount === 0)) return null;
  const max = series.reduce((a, p) => (p.amount > a.amount ? p : a), series[0]);
  const avg = series.reduce((a, p) => a + p.amount, 0) / series.length;
  return { max: max.amount, maxDay: max.date, avg: Math.round(avg * 100) / 100 };
}

function CollectedChart({ series }: { series: Array<{ date: string; amount: number }> }) {
  const { t, format: f } = useI18n();
  const desc = describeSeries(series);
  const dayLabel = (d: string) => f.date(new Date(`${d}T12:00:00Z`), { day: "numeric", month: "short", timeZone: "UTC" });
  if (!desc) return <p className="text-sm text-muted-foreground">{t("home.summary.chartEmpty")}</p>;
  // Con muchos días, menos etiquetas en el eje
  const gap = series.length > 40 ? 15 : series.length > 14 ? 7 : 1;
  const text = t("home.summary.chartSummary", { max: f.currency(desc.max), maxDay: dayLabel(desc.maxDay), avg: f.currency(desc.avg) });
  return (
    <figure className="min-w-0">
      <div className="h-52 w-full" role="img" aria-label={`${t("home.summary.chartAria")}. ${text}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} interval={gap - 1} tickFormatter={dayLabel} />
            <YAxis tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={68} tickFormatter={(v) => f.currency(Number(v), "EUR", { maximumFractionDigits: 0 })} />
            <Tooltip
              cursor={{ stroke: "var(--border)" }}
              contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)", fontSize: 12 }}
              labelFormatter={(v) => dayLabel(String(v))}
              formatter={(v: number) => [f.currency(v), t("home.summary.chartAmount")]}
            />
            <Line type="linear" dataKey="amount" stroke="var(--success)" strokeWidth={2} dot={series.length <= 14 ? { r: 3, fill: "var(--success)", strokeWidth: 0 } : false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-1 text-xs text-muted-foreground">{text}</figcaption>
      <table className="sr-only">
        <caption>{t("home.summary.chartAria")}</caption>
        <thead><tr><th scope="col">{t("home.summary.chartDay")}</th><th scope="col">{t("home.summary.chartAmount")}</th></tr></thead>
        <tbody>{series.map((p) => <tr key={p.date}><td>{p.date}</td><td>{f.currency(p.amount)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

export function CollectedPanel({ days, summary }: { days: HomePeriod; summary: HomeSummary }) {
  const { t } = useI18n();
  const s = summary.collected;
  if (!s) return null;
  return (
    <Block id="home-collected" title={t("home.summary.chart")} eyebrow={t("home.period.scope", { days })} action={<BlockLink href={homeQueueHref("collected", days)}>{t("home.summary.seeDetail")}</BlockLink>}>
      {s.data ? (
        <>
          <CollectedChart series={s.data.series} />
          <SourceNote s={s} note={t("home.source.collectedNoDate", { n: s.data.coverage.withoutPaidAt })} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("home.source.unavailableHint")}</p>
      )}
    </Block>
  );
}

const STAGES: Array<{ key: "received" | "quoted" | "accepted" | "paid"; queue: HomeQueueKey }> = [
  { key: "received", queue: "funnelReceived" },
  { key: "quoted", queue: "funnelQuoted" },
  { key: "accepted", queue: "funnelAccepted" },
  { key: "paid", queue: "funnelPaid" },
];

export function FunnelPanel({ days, summary }: { days: HomePeriod; summary: HomeSummary }) {
  const { t, format: f } = useI18n();
  const s = summary.funnel;
  if (!s) return null;
  const d = s.data;
  return (
    <Block id="home-funnel" title={t("home.funnel.title")} eyebrow={t("home.funnel.scope", { days })}>
      {!d ? (
        <p className="text-sm text-muted-foreground">{t("home.source.unavailableHint")}</p>
      ) : d.received === 0 ? (
        <p className="text-sm text-muted-foreground">{t("home.funnel.empty")}</p>
      ) : (
        <ol className="space-y-3">
          {STAGES.map((stage) => {
            const n = d[stage.key];
            const pct = Math.round((n / d.received) * 100);
            return (
              <li key={stage.key}>
                <Link href={homeQueueHref(stage.queue, days)} className="group block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-primary underline-offset-4 group-hover:underline">{t(`home.funnel.${stage.key}`)}</span>
                    <span className="shrink-0 tabular-nums"><strong className="text-base text-foreground">{f.number(n)}</strong> <span className="text-xs text-muted-foreground">{pct} %</span></span>
                  </span>
                  <span className="mt-1 block h-3 w-full overflow-hidden rounded bg-muted" aria-hidden="true">
                    <span className="block h-full rounded bg-info" style={{ width: `${n > 0 ? Math.max(2, pct) : 0}%` }} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
    </Block>
  );
}
