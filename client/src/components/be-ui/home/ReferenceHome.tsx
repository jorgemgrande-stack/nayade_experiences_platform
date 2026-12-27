/**
 * Inicio de Admin 2.0 según la referencia visual definitiva (app.js `home()`): saludo y fecha, periodos 7/30/90 días,
 * «Crear», tarjetas de métricas, «Evolución», «Requiere atención» y «Actividad reciente». Todo con datos reales:
 *  - Una tarjeta solo existe si la fuente existe para esta persona y empresa (capacidad, rol y permiso); si falta una
 *    métrica la rejilla se adapta a 3 o 2 tarjetas, sin huecos ni tarjetas de productos no contratados.
 *  - Sparkline solo con serie real (hoy solo el cobrado); tendencia solo con periodo anterior comparable.
 *  - Cero ≠ sin datos ≠ error ≠ sin permisos. En Inicio solo contadores de llamadas y conversaciones.
 * El bloque contratado y de configuración baja a una zona secundaria (`secondary`) sin perder funcionalidad.
 */
import { useState } from "react";
import { Link } from "wouter";
import { ChevronRight, Euro, FileText, Globe, Inbox, Info, MessageCircle, Phone, Plus, Receipt, Settings, ShoppingCart, Target, TrendingDown, TrendingUp, Users, X, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PanelError } from "@/components/admin/PanelStates";
import { useI18n } from "@/i18n/I18nProvider";
import { homeQueueHref } from "@shared/homeQueues";
import { recentActivityTitleParts } from "@shared/recentActivityTitle";
import { HOME_PERIODS, type HomePeriod, type HomeSummary } from "@shared/coreHomeSummary";
import { EvolutionChart, Sparkline } from "./homeChart";
import { PendingRow } from "./PendingList";
import type { PendingItem } from "./pendientesModel";
import { SETUP_WIZARD_PATH } from "@/components/SetupWizardLink";
import { useCommsCounters, usePendientes, type HomeAccess, type SourceState } from "./usePendientes";

export interface CreateAction {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
}

type Tone = "red" | "green" | "amber" | "purple" | "blue";
interface QueryLike<T> {
  data?: T;
  isLoading: boolean;
  isError: boolean;
  error?: unknown;
  refetch: () => unknown;
}
interface RecentItem {
  kind: "client" | "lead" | "quote" | "order" | "invoice" | "sale";
  title: string;
  detail?: string | null;
  at: number;
  href: string;
}

const RECENT: Record<RecentItem["kind"], { icon: LucideIcon; tone: Tone }> = {
  client: { icon: Users, tone: "blue" },
  lead: { icon: Target, tone: "purple" },
  quote: { icon: FileText, tone: "blue" },
  order: { icon: ShoppingCart, tone: "amber" },
  invoice: { icon: Receipt, tone: "green" },
  sale: { icon: Receipt, tone: "green" },
};

const initials = (s: string) => s.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]).join("").slice(0, 2).toLocaleUpperCase();

function Skel({ w = "100%", h = 14 }: { w?: string | number; h?: number }) {
  return <span className="be-home-skel animate-pulse" style={{ width: w, height: h }} aria-hidden="true" />;
}

// ── Tarjeta de métrica ──────────────────────────────────────────────────────
interface Metric {
  id: string;
  label: string;
  icon: LucideIcon;
  tone: Tone;
  href: string;
  state: "loading" | "error" | "ok";
  value?: string;
  spark?: number[];
  /** Variación (fracción) frente al periodo anterior; solo con comparación real. */
  change?: number | null;
  detail?: string;
  note?: string;
}

function MetricCard({ m }: { m: Metric }) {
  const { t, format: f } = useI18n();
  const Trend = (m.change ?? 0) >= 0 ? TrendingUp : TrendingDown;
  return (
    <Link href={m.href} className="be-home-card be-home-metric" data-testid="home-kpi" data-metric={m.id} data-state={m.state}>
      <span className="be-home-row">
        <span className={`be-home-badge be-home-tone-${m.tone}`} aria-hidden="true"><m.icon size={18} strokeWidth={1.85} /></span>
        {m.label}
      </span>
      {m.state === "loading" ? (
        <strong className="be-home-num"><Skel w="46%" h={26} /><span className="sr-only">{t("home.ref.loading")}</span></strong>
      ) : m.state === "error" ? (
        <strong className="be-home-num be-home-num-off">{t("home.ref.unavailable")}</strong>
      ) : (
        <strong className="be-home-num">{m.value}</strong>
      )}
      {m.state === "ok" && m.spark && <Sparkline values={m.spark} className={`be-home-spark be-home-tone-${m.tone}`} />}
      {m.state === "ok" && m.change != null ? (
        <span className={`be-home-trend ${m.change < 0 ? "be-home-trend-down" : ""}`}>
          <Trend size={14} strokeWidth={1.85} aria-hidden="true" /> {m.change < 0 ? "−" : ""}{f.percent(Math.abs(m.change), { maximumFractionDigits: 1 })} <small>{t("home.ref.vsPrev")}</small>
        </span>
      ) : (
        <span className="be-home-trend be-home-trend-plain">{m.state === "error" ? t("home.ref.unavailableHint") : m.state === "loading" ? <Skel w="55%" h={12} /> : m.detail}{m.state === "ok" && m.note ? <small> · {m.note}</small> : null}</span>
      )}
    </Link>
  );
}

function useMetrics(a: HomeAccess, days: HomePeriod, summary: QueryLike<HomeSummary>): Metric[] {
  const { t, format: f } = useI18n();
  const comms = useCommsCounters(a);
  const out: Metric[] = [];
  const s = summary.data;
  const fail = summary.isError && !isForbiddenQuery(summary.error);
  const lastDays = t("home.ref.lastDays", { days });
  const base = (loading: boolean): Pick<Metric, "state"> => ({ state: fail ? "error" : loading ? "loading" : "ok" });

  if (a.showBusiness && (a.canOrders || a.canCash)) {
    const c = s?.collected;
    if (!s || c) {
      const d = c?.data;
      const unavailable = !!c && c.status === "unavailable";
      out.push({
        id: "collected", label: t("home.ref.m.collected"), icon: Euro, tone: "red", href: homeQueueHref("collected", days),
        ...(unavailable ? { state: "error" as const } : base(!s)),
        value: d ? f.currency(d.amount, "EUR", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : undefined,
        spark: d?.series.map((x) => x.amount),
        change: d?.change ?? null,
        detail: d ? t("home.ref.collectedDetail", { n: d.count, days }) : lastDays,
        note: c?.status === "partial" && d ? t("home.source.collectedNoDate", { n: d.coverage.withoutPaidAt }) : undefined,
      });
    }
  }
  if (a.showBusiness && a.canClients) {
    const c = s?.newClients;
    if (!s || c) {
      const unavailable = !!c && c.status === "unavailable";
      out.push({ id: "clients", label: t("home.ref.m.clients"), icon: Users, tone: "blue", href: "/admin/crm/clientes", ...(unavailable ? { state: "error" as const } : base(!s)), value: c?.data ? f.number(c.data.count) : undefined, detail: lastDays });
    }
  }
  const calls: SourceState<{ today: number; missed: number }> = comms.calls;
  if (calls.status !== "off") {
    out.push({
      id: "calls", label: t("home.ref.m.calls"), icon: Phone, tone: "purple", href: "/admin/atencion-comercial/centralita",
      state: calls.status === "ok" ? "ok" : calls.status, value: calls.status === "ok" ? f.number(calls.data.today) : undefined,
      detail: calls.status === "ok" ? t("home.ref.callsDetail", { n: calls.data.missed }) : undefined,
    });
  }
  const chats = comms.conv;
  if (chats.status !== "off") {
    out.push({
      id: "chats", label: t("home.ref.m.chats"), icon: MessageCircle, tone: "green", href: "/admin/atencion-comercial/whatsapp-business",
      state: chats.status === "ok" ? "ok" : chats.status, value: chats.status === "ok" ? `${f.number(chats.data.waiting)}${chats.data.truncated ? "+" : ""}` : undefined,
      detail: t("home.ref.chatsDetail"),
    });
  }
  if (a.showBusiness && a.canLeads) {
    const c = s?.requests;
    if (!s || c) {
      const unavailable = !!c && c.status === "unavailable";
      out.push({ id: "requests", label: t("home.ref.m.requests"), icon: Inbox, tone: "blue", href: homeQueueHref("requestsNew", days), ...(unavailable ? { state: "error" as const } : base(!s)), value: c?.data ? f.number(c.data.received) : undefined, detail: lastDays });
    }
  }
  return out.slice(0, 4);
}

function isForbiddenQuery(e: unknown) {
  const code = (e as { data?: { code?: string } } | null | undefined)?.data?.code;
  return code === "FORBIDDEN" || code === "UNAUTHORIZED";
}

// ── Pieza principal ─────────────────────────────────────────────────────────
export function ReferenceHome({ days, onDays, firstName, actions, access, summary, recent, secondary }: {
  days: HomePeriod;
  onDays: (d: HomePeriod) => void;
  firstName: string;
  actions: CreateAction[];
  access: HomeAccess;
  summary: QueryLike<HomeSummary>;
  recent: QueryLike<{ items: RecentItem[] }>;
  secondary?: React.ReactNode;
}) {
  const { t, format: f } = useI18n();
  const [menu, setMenu] = useState(false);
  const pend = usePendientes(days, access);
  const metrics = useMetrics(access, days, summary);

  const hour = new Date().getHours();
  const part = hour >= 6 && hour < 12 ? "morning" : hour >= 12 && hour < 20 ? "afternoon" : "night";
  const greeting = firstName ? t(`home.ref.hello.${part}`, { name: firstName }) : t(`home.ref.helloNoName.${part}`);
  const dateText = (() => {
    const s = f.date(new Date(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : "";
  })();

  const collected = summary.data?.collected?.data ?? null;
  const showChart = access.showBusiness && (access.canOrders || access.canCash) && (summary.isLoading || (!!collected && collected.series.length >= 2));
  const chartEmpty = !!collected && collected.series.every((x) => x.amount === 0);
  const showAttention = pend.anySource;
  // En Inicio la configuración se resume en una fila (el detalle, paso a paso, está en Pendientes); el total es el mismo
  const setup = pend.items.filter((x) => x.group === "setup");
  const top = [
    ...pend.items.filter((x) => x.group !== "setup"),
    ...(setup.length > 0 ? [{ id: "setup-summary", group: "setup", tone: "purple", icon: Settings, titleKey: "setupSummary", detailKey: "setupSummaryDetail", values: { n: setup.length }, n: setup.length, href: SETUP_WIZARD_PATH } as PendingItem] : []),
  ].slice(0, 4);

  return (
    <div className="be-home" data-be="home-reference" data-metrics={metrics.length}>
      <div className="be-home-heading">
        <div>
          <h1>{greeting}</h1>
          <p>{dateText}</p>
        </div>
        <div className="be-home-row be-home-heading-actions">
          {access.isSales && (
            <div className="be-home-periods" role="group" aria-label={t("home.period.aria")}>
              {HOME_PERIODS.map((d) => (
                <button key={d} type="button" aria-pressed={days === d} className={days === d ? "sel" : undefined} onClick={() => onDays(d)}>{t(`home.period.d${d}`)}</button>
              ))}
            </div>
          )}
          {actions.length === 1 && (
            <Link href={actions[0].href} className="be-home-btn be-home-primary" data-testid="home-create"><Plus size={17} strokeWidth={1.85} aria-hidden="true" />{t("home.ref.create")}</Link>
          )}
          {actions.length > 1 && (
            <button type="button" className="be-home-btn be-home-primary" data-testid="home-create" aria-haspopup="dialog" onClick={() => setMenu(true)}><Plus size={17} strokeWidth={1.85} aria-hidden="true" />{t("home.ref.create")}</button>
          )}
        </div>
      </div>

      {metrics.length > 0 && (
        <div className="be-home-cards" data-be="home-cards" style={{ ["--be-home-cols" as string]: metrics.length }}>
          {metrics.map((m) => <MetricCard key={m.id} m={m} />)}
        </div>
      )}
      {summary.isError && !isForbiddenQuery(summary.error) && (access.canOrders || access.canCash || access.canClients || access.canLeads) && (
        <div className="be-home-notice" role="alert">
          <span>{t("home.summary.loadError")}</span>
          <button type="button" onClick={() => summary.refetch()}>{t("common.retry")}</button>
        </div>
      )}

      {(showChart || showAttention) && (
        <div className={`be-home-mid ${showChart && showAttention ? "" : "be-home-mid-one"}`}>
          {showChart && (
            <article className="be-home-card" aria-labelledby="home-evo">
              <div className="be-home-between">
                <h2 id="home-evo">{t("home.ref.evolution")}</h2>
                <span className="be-home-btn be-home-chip" title={t("home.ref.indicator")}>{t("home.ref.m.collected")}</span>
              </div>
              {summary.isLoading && !collected ? (
                <div className="be-home-chart-skel" aria-busy="true"><span className="sr-only">{t("home.ref.loading")}</span><Skel h={200} /></div>
              ) : collected && !chartEmpty ? (
                <>
                  <div className="be-home-row be-home-legend">
                    <span className="be-home-pair"><i />{t("home.ref.legendNow", { days })}</span>
                    {collected.previous && <span className="be-home-pair">{t("home.ref.legendPrev", { value: f.currency(collected.previous.amount, "EUR", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) })}</span>}
                  </div>
                  <EvolutionChart series={collected.series} days={days} label={t("home.ref.chartAria", { days })} />
                </>
              ) : (
                <p className="be-home-empty">{t("home.ref.chartEmpty", { days })}</p>
              )}
            </article>
          )}
          {showAttention && (
            <article className="be-home-card" aria-labelledby="home-att">
              <div className="be-home-between">
                <h2 id="home-att" className="be-home-pair">{t("home.ref.attention")} {!pend.loading && pend.total > 0 && <span className="be-home-count" data-testid="home-attention-count">{pend.total}</span>}</h2>
                <Link href="/admin/pendientes" className="be-home-link">{t("home.ref.seeAll")}</Link>
              </div>
              <div className="be-home-items">
                {pend.loading && top.length === 0 ? (
                  <div className="be-home-skel-list" aria-busy="true"><span className="sr-only">{t("home.pending.loading")}</span>{[0, 1, 2].map((i) => <Skel key={i} h={44} />)}</div>
                ) : top.length > 0 ? (
                  top.map((it) => <PendingRow key={it.id} item={it} />)
                ) : pend.failed ? null : (
                  <p className="be-home-empty">{t("home.pend.allClear")}</p>
                )}
                {pend.partial && !pend.loading && (
                  <div className="be-home-notice" role="alert">
                    <span>{t("home.pend.partial")}</span>
                    <button type="button" onClick={() => pend.retry()}>{t("common.retry")}</button>
                  </div>
                )}
              </div>
            </article>
          )}
        </div>
      )}

      {access.showBusiness && <RecentTable recent={recent} />}

      {metrics.length === 0 && !showChart && !showAttention && !access.showBusiness && (
        <div className="be-home-card be-home-state" role="status" data-testid="home-sin-acceso">
          <span className="be-home-badge be-home-tone-blue" aria-hidden="true"><Info size={18} strokeWidth={1.85} /></span>
          <span className="be-home-grow"><b>{t("home.ref.noAccess")}</b><small>{t("home.ref.noAccessText")}</small></span>
        </div>
      )}

      {secondary && (
        <section className="be-home-secondary" aria-label={t("home.ref.secondary")} data-be="home-tail">
          {secondary}
        </section>
      )}

      <Dialog open={menu} onOpenChange={setMenu}>
        <DialogContent showCloseButton={false} data-be="home-dialog" aria-describedby="home-create-desc">
          <div className="be-home-between be-home-dlg-head">
            <DialogTitle>{t("home.ref.create")}</DialogTitle>
            <button type="button" className="be-home-ico" aria-label={t("home.ref.close")} onClick={() => setMenu(false)}><X size={19} strokeWidth={1.85} aria-hidden="true" /></button>
          </div>
          <DialogDescription id="home-create-desc" className="sr-only">{t("home.ref.createDesc")}</DialogDescription>
          <div className="be-home-options">
            {actions.map((a) => (
              <Link key={a.id} href={a.href} className="be-home-option" onClick={() => setMenu(false)} data-testid={`home-create-${a.id}`}>
                <a.icon size={17} strokeWidth={1.85} aria-hidden="true" />{a.label}
              </Link>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Actividad reciente ──────────────────────────────────────────────────────
function RecentTable({ recent }: { recent: QueryLike<{ items: RecentItem[] }> }) {
  const { t, format: f } = useI18n();
  const items = recent.data?.items.slice(0, 5) ?? [];
  const title = (it: RecentItem) => {
    const p = recentActivityTitleParts(it.kind, it.title);
    return p ? t(p.key, { ref: p.ref }) : it.title;
  };
  const sameDay = (at: number) => new Date(at).toDateString() === new Date().toDateString();
  return (
    <article className="be-home-card be-home-data" aria-labelledby="home-recent">
      <div className="be-home-between"><h2 id="home-recent">{t("home.ref.recent")}</h2></div>
      {recent.isError ? (
        <div className="be-home-pad"><PanelError error={recent.error} onRetry={() => recent.refetch()} title={t("home.recent.loadError")} /></div>
      ) : recent.isLoading ? (
        <div className="be-home-skel-list be-home-pad" aria-busy="true"><span className="sr-only">{t("home.recent.loading")}</span>{[0, 1, 2].map((i) => <Skel key={i} h={36} />)}</div>
      ) : items.length === 0 ? (
        <p className="be-home-empty">{t("home.recent.none")}</p>
      ) : (
        <div>
          <div className="be-home-line be-home-thead" aria-hidden="true">
            <span>{t("home.ref.col.contact")}</span><span>{t("home.ref.col.activity")}</span><span>{t("home.ref.col.type")}</span><span>{t("home.ref.col.time")}</span><span aria-hidden="true" />
          </div>
          {items.map((it, i) => {
            const d = RECENT[it.kind];
            const who = (it.detail ?? "").trim();
            return (
              <Link key={`${it.kind}-${it.at}-${i}`} href={it.href} className="be-home-line" data-testid="home-actividad">
                <span className="be-home-row">
                  <i className={`be-home-avatar be-home-tone-${d.tone}`} aria-hidden="true">{initials(who || t(`home.ref.kind.${it.kind}`))}</i>
                  <span className="be-home-trunc">{who || "—"}</span>
                </span>
                <span className="be-home-pair"><d.icon size={15} strokeWidth={1.85} aria-hidden="true" /><span className="be-home-trunc">{title(it)}</span></span>
                <span><span className={`be-home-tag be-home-tone-${d.tone}`}>{t(`home.ref.kind.${it.kind}`)}</span></span>
                <span><time dateTime={new Date(it.at).toISOString()}>{sameDay(it.at) ? f.dateTime(it.at, { hour: "2-digit", minute: "2-digit" }) : f.dateTime(it.at, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time></span>
                <ChevronRight size={15} strokeWidth={1.85} aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      )}
    </article>
  );
}
