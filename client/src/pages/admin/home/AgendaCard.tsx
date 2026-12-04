/**
 * «Próximas sesiones» (coreHome.agenda): próximos 7 días, una fila por producto (una oferta recurrente como
 * MORNING IMPULSE sale una vez con su próxima fecha y «+N fechas más»), con fecha en chip, hora local de la
 * convocatoria, plazas confirmadas y barra de ocupación solo con aforo definido. Cada fila abre las convocatorias del
 * producto; la cabecera abre la agenda completa.
 */
import { Link } from "wouter";
import { CalendarDays } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { PanelError } from "@/components/admin/PanelStates";
import { cn } from "@/lib/utils";
import { utcMsToLocal } from "@shared/editions";
import { editionLabelWithout, occupancy, type AgendaGroup } from "@shared/coreHomeSummary";
import { Block, BlockLink, Meter, Skeleton } from "./HomeBlocks";

function DateChip({ ms, tz }: { ms: number; tz: string }) {
  const { format: f } = useI18n();
  const d = new Date(ms);
  const opts = { timeZone: tz } as const;
  return (
    <time dateTime={d.toISOString()} className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-lg border border-border bg-muted/40 leading-none">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{f.date(d, { weekday: "short", ...opts })}</span>
      <span className="mt-0.5 text-xl font-bold tabular-nums text-foreground">{f.date(d, { day: "numeric", ...opts })}</span>
      <span className="text-[10px] text-muted-foreground">{f.date(d, { month: "short", ...opts })}</span>
    </time>
  );
}

function Row({ g, days, href, linkText }: { g: AgendaGroup; days: number; href: string; linkText: string }) {
  const { t, format: f } = useI18n();
  const n = g.next;
  const start = utcMsToLocal(n.startsAt, n.timezone).slice(11);
  const end = n.endsAt ? utcMsToLocal(n.endsAt, n.timezone).slice(11) : null;
  const sameDay = n.endsAt ? utcMsToLocal(n.endsAt, n.timezone).slice(0, 10) === utcMsToLocal(n.startsAt, n.timezone).slice(0, 10) : true;
  const occ = occupancy(n);
  const label = editionLabelWithout(n.label, g.productTitle);
  return (
    <li>
      <Link href={href} className="group -mx-2 flex items-start gap-3 rounded-lg px-2 py-2.5 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <DateChip ms={n.startsAt} tz={n.timezone} />
        <span className="min-w-0 flex-1">
          <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold text-foreground">{g.productTitle}</span>
          <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs text-muted-foreground">
            {start}{end && sameDay ? ` – ${end}` : ""}{!sameDay && n.endsAt ? ` → ${f.date(new Date(n.endsAt), { day: "numeric", month: "short", timeZone: n.timezone })}` : ""}{label ? ` · ${label}` : ""}
          </span>
          {occ ? (
            <span className="mt-1.5 block">
              <span className={cn("text-xs", occ.full ? "font-medium text-danger" : "text-muted-foreground")}>
                {t("home.agenda.occupancy", { reserved: n.reserved, capacity: n.capacity })}{occ.full ? ` · ${t("home.agenda.full")}` : ""}
              </span>
              <span className="mt-1 block"><Meter pct={occ.pct} tone={occ.full ? "danger" : occ.pct >= 80 ? "warning" : "success"} label={t("home.agenda.occupancyAria", { pct: occ.pct })} /></span>
            </span>
          ) : n.reserved > 0 ? (
            <span className="mt-1 block text-xs text-muted-foreground">{t("home.agenda.confirmed", { n: n.reserved })}</span>
          ) : null}
          {g.count > 1 && <span className="mt-1 block text-xs text-muted-foreground">{t("home.agenda.more", { n: g.count - 1, days })}</span>}
          <span className="mt-1 block text-xs font-medium text-primary underline-offset-4 group-hover:underline">{linkText}</span>
        </span>
      </Link>
    </li>
  );
}

/** `canOpenEditions`: la ficha de convocatorias es del catálogo; sin ese acceso, la fila lleva a la agenda. */
export function AgendaCard({ enabled, canOpenEditions }: { enabled: boolean; canOpenEditions: boolean }) {
  const { t, format: f } = useI18n();
  const q = trpc.coreHome.agenda.useQuery(undefined, { enabled, retry: 1, staleTime: 60_000 });
  if (!enabled || (q.isSuccess && q.data === null)) return null;
  const a = q.data;
  return (
    <Block id="home-agenda" title={t("home.agenda.title")} eyebrow={a ? t("home.agenda.horizon", { days: a.days }) : undefined} action={a ? <BlockLink href={a.calendarHref}>{t("home.agenda.seeAll")}</BlockLink> : undefined}>
      {q.isError ? (
        <PanelError error={q.error} onRetry={() => q.refetch()} title={t("home.agenda.loadError")} />
      ) : q.isLoading || !a ? (
        <Skeleton rows={3} label={t("home.agenda.loading")} />
      ) : a.groups.length === 0 ? (
        <div className="flex items-start gap-3 text-sm text-muted-foreground">
          <CalendarDays className="h-5 w-5 shrink-0" aria-hidden="true" />
          <div>
            <p>{t("home.agenda.empty", { days: a.days })}</p>
            {a.nextAfter && (
              <Link href={canOpenEditions ? a.nextAfter.href : a.calendarHref} className="mt-1 inline-block font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
                {t("home.agenda.nextAfter", { product: a.nextAfter.productTitle, date: f.date(new Date(a.nextAfter.startsAt), { day: "numeric", month: "long", timeZone: a.nextAfter.timezone }) })}
              </Link>
            )}
          </div>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border">{a.groups.slice(0, 6).map((g) => <Row key={g.experienceId} g={g} days={a.days} href={canOpenEditions ? g.href : a.calendarHref} linkText={t(canOpenEditions ? "home.agenda.allDates" : "home.agenda.seeAll")} />)}</ul>
          <p className="mt-2 text-xs text-muted-foreground">{t("home.agenda.total", { n: a.total, days: a.days })}</p>
        </>
      )}
    </Block>
  );
}
