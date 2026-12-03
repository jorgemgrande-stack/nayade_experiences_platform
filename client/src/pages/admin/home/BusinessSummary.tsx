/**
 * «Resumen del negocio» (coreHome.summary): cobrado del periodo con su serie diaria y variación, saldo por cobrar
 * (acumulado, con etiqueta propia), solicitudes nuevas, y una segunda fila con pedidos pagados en gestión,
 * presupuestos sin respuesta y clientes nuevos. Cada cifra enlaza a su pantalla con el mismo criterio. Cada bloque
 * dice si es 0 real, parcial o no disponible. El gráfico lleva su lectura en texto (máximo, media) y una tabla oculta.
 */
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { PanelError } from "@/components/admin/PanelStates";
import type { HomePeriod, HomeSummary } from "@shared/coreHomeSummary";
import { Block, Figure, Skeleton, SourceNote } from "./HomeBlocks";

const HREF = {
  collected: "/admin/crm?tab=reservations",
  receivable: "/admin/crm?tab=invoices",
  requests: "/admin/crm?tab=leads",
  paidOrders: "/admin/tienda/pedidos",
  quotes: "/admin/crm?tab=quotes",
  clients: "/admin/crm/clientes",
} as const;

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
  const gap = series.length > 40 ? 10 : series.length > 14 ? 5 : 1;
  return (
    <figure className="min-w-0">
      <div className="h-44 w-full sm:h-52" role="img" aria-label={`${t("home.summary.chartAria")}. ${t("home.summary.chartSummary", { max: f.currency(desc.max), maxDay: dayLabel(desc.maxDay), avg: f.currency(desc.avg) })}`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="homeCollectedFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--success)" stopOpacity={0.35} />
                <stop offset="100%" stopColor="var(--success)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} interval={gap - 1} tickFormatter={dayLabel} />
            <YAxis tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => f.currency(Number(v), "EUR", { maximumFractionDigits: 0 })} />
            <Tooltip
              cursor={{ stroke: "var(--border)" }}
              contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, color: "var(--foreground)", fontSize: 12 }}
              labelFormatter={(v) => dayLabel(String(v))}
              formatter={(v: number) => [f.currency(v), t("home.summary.chartAmount")]}
            />
            <Area type="monotone" dataKey="amount" stroke="var(--success)" strokeWidth={2} fill="url(#homeCollectedFill)" dot={series.length <= 14 ? { r: 3, fill: "var(--success)", strokeWidth: 0 } : false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-1 text-xs text-muted-foreground">{t("home.summary.chartSummary", { max: f.currency(desc.max), maxDay: dayLabel(desc.maxDay), avg: f.currency(desc.avg) })}</figcaption>
      <table className="sr-only">
        <caption>{t("home.summary.chartAria")}</caption>
        <thead><tr><th scope="col">{t("home.summary.chartDay")}</th><th scope="col">{t("home.summary.chartAmount")}</th></tr></thead>
        <tbody>{series.map((p) => <tr key={p.date}><td>{p.date}</td><td>{f.currency(p.amount)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

export function BusinessSummary({ days, enabled, can }: { days: HomePeriod; enabled: boolean; can: { orders: boolean; invoices: boolean; leads: boolean; quotes: boolean; clients: boolean } }) {
  const { t, format: f } = useI18n();
  const q = trpc.coreHome.summary.useQuery({ days }, { enabled, retry: 1, staleTime: 30_000, placeholderData: (prev) => prev });
  if (!enabled) return null;
  const s: HomeSummary | undefined = q.data;
  const collected = s?.collected ?? null;
  const c = collected?.data ?? null;
  const change = c?.change ?? null;
  const changeText = c ? (change == null ? t("home.summary.collectedNoCompare") : t("home.summary.collectedChange", { pct: `${change > 0 ? "+" : ""}${f.percent(change)}`, days })) : "";
  const primary = [
    can.orders && collected && { key: "collected", el: <Figure label={t("home.summary.collected")} value={f.currency(c?.amount ?? 0)} detail={c ? <>{t("home.summary.collectedDetail", { n: c.count })}<br />{changeText}</> : undefined} tone="success" href={HREF.collected} s={collected} note={c ? t("home.source.collectedNoDate", { n: c.coverage.withoutPaidAt }) : undefined} /> },
    can.invoices && s?.receivable && { key: "receivable", el: <Figure label={t("home.summary.receivable")} value={f.currency(s.receivable.data?.amount ?? 0)} detail={t("home.summary.receivableDetail", { n: s.receivable.data?.count ?? 0 })} tone="warning" href={HREF.receivable} s={s.receivable} /> },
    can.leads && s?.requests && { key: "requests", el: <Figure label={t("home.summary.requests")} value={f.number(s.requests.data?.received ?? 0)} detail={t("home.summary.requestsDetail", { n: s.requests.data?.unattended ?? 0 })} tone="info" href={HREF.requests} s={s.requests} /> },
  ].filter(Boolean) as Array<{ key: string; el: React.ReactNode }>;
  const secondary = [
    can.orders && s?.paidOrdersInProgress && { key: "paidOrders", el: <Figure size="md" label={t("home.summary.paidOrders")} value={f.number(s.paidOrdersInProgress.data?.count ?? 0)} detail={t("home.summary.paidOrdersDetail")} tone="info" href={HREF.paidOrders} s={s.paidOrdersInProgress} /> },
    can.quotes && s?.awaitingQuotes && { key: "quotes", el: <Figure size="md" label={t("home.summary.awaitingQuotes")} value={f.number(s.awaitingQuotes.data?.count ?? 0)} detail={t("home.summary.awaitingQuotesDetail", { amount: f.currency(s.awaitingQuotes.data?.amount ?? 0) })} tone="warning" href={HREF.quotes} s={s.awaitingQuotes} /> },
    can.clients && s?.newClients && { key: "clients", el: <Figure size="md" label={t("home.summary.newClients")} value={f.number(s.newClients.data?.count ?? 0)} detail={t("home.summary.newClientsDetail")} tone="brand" href={HREF.clients} s={s.newClients} /> },
  ].filter(Boolean) as Array<{ key: string; el: React.ReactNode }>;
  if (q.isSuccess && primary.length === 0 && secondary.length === 0) return null;
  return (
    <Block id="home-summary" title={t("home.summary.title")} eyebrow={t("home.period.scope", { days })}>
      {q.isError ? (
        <PanelError error={q.error} onRetry={() => q.refetch()} title={t("home.summary.loadError")} />
      ) : q.isLoading && !s ? (
        <Skeleton rows={3} label={t("home.summary.loading")} />
      ) : (
        <div className={q.isFetching && s ? "opacity-70 transition-opacity" : "transition-opacity"}>
          {primary.length > 0 && (
            <div className="grid gap-x-6 gap-y-4 sm:grid-cols-3 sm:divide-x sm:divide-border [&>*+*]:sm:pl-6">
              {primary.map((p) => <div key={p.key} className="min-w-0">{p.el}</div>)}
            </div>
          )}
          {can.orders && c && (
            <div className="mt-5">
              <h3 className="text-sm font-medium text-foreground">{t("home.summary.chart")}</h3>
              <div className="mt-2"><CollectedChart series={c.series} /></div>
              <SourceNote s={collected} note={t("home.source.collectedNoDate", { n: c.coverage.withoutPaidAt })} />
            </div>
          )}
          {secondary.length > 0 && (
            <div className="mt-5 grid gap-x-6 gap-y-4 border-t border-border pt-4 sm:grid-cols-3">
              {secondary.map((p) => <div key={p.key} className="min-w-0">{p.el}</div>)}
            </div>
          )}
        </div>
      )}
    </Block>
  );
}
