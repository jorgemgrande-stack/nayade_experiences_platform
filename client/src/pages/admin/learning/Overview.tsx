/**
 * Resumen de Elephant Academy (entrada principal de /admin/formacion). Solo cifras con fuente real y consultas que ya existían:
 * coreHome.academy (las mismas del Inicio), cursos, matrículas y las colas de pagos sin acceso. Ninguna escritura.
 */
import type { ReactNode } from "react";
import { AlertTriangle, BookPlus, Film, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { effectiveEnrollmentStatus } from "@shared/learning";
import { formatBytes } from "@/pages/admin/home/AcademyCard";

export type OverviewTarget = "cursos" | "crear" | "materiales" | "matriculas" | "progreso" | "reglas" | "editor";

const PERIOD_DAYS = 30;
const RECENT = 5;
const STATUS_KEYS = ["active", "scheduled", "expired", "suspended", "revoked", "pending_activation"];

function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Stat({ label, value, onClick }: { label: string; value: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="min-w-0 rounded-xl border border-border bg-card p-3 text-left shadow-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <span className="mt-1 block text-2xl font-semibold tabular-nums text-foreground">{value}</span>
    </button>
  );
}

export default function AcademyOverview({ onGo }: { onGo: (tab: OverviewTarget) => void }) {
  const { t, format } = useI18n();
  const home = trpc.coreHome.academy.useQuery({ days: PERIOD_DAYS }, { retry: 1, staleTime: 60_000 });
  const courses = trpc.learning.admin.courses.useQuery();
  const enrollments = trpc.learning.admin.enrollments.useQuery();
  const orders = trpc.learning.admin.pendingOrders.useQuery();
  const quotes = trpc.learning.admin.pendingQuotes.useQuery();

  if (courses.isLoading) return <PanelLoading />;
  if (courses.isError) return <PanelError error={courses.error} onRetry={() => courses.refetch()} />;
  const list = courses.data ?? [];
  if (!list.length) {
    return (
      <PanelEmpty title={t("learningAdmin.courses.emptyTitle")} description={t("learningAdmin.courses.emptyDesc")}>
        <Button onClick={() => onGo("crear")}>{t("learningAdmin.createCourse")}</Button>
      </PanelEmpty>
    );
  }
  const drafts = list.filter((c) => c.status === "draft").length;
  const published = list.filter((c) => c.status === "published").length;
  const pendingFiles = list.reduce((s, c) => s + c.coverage.files.pending, 0);
  const a = home.data;
  // Una fuente caída se muestra como «—», nunca como 0
  const figure = (s: { data: { count: number } | null } | undefined) => (s?.data ? format.number(s.data.count) : "—");
  const storage = a?.storage?.data ?? null;
  const incidents = [
    { n: orders.data?.length ?? 0, text: t("learningAdmin.pending.title", { n: orders.data?.length ?? 0 }), tab: "matriculas" as const },
    { n: quotes.data?.length ?? 0, text: t("learningAdmin.pendingQuotes.title", { n: quotes.data?.length ?? 0 }), tab: "matriculas" as const },
    { n: pendingFiles, text: t("learningAdmin.overview.pendingFiles", { n: pendingFiles }), tab: "cursos" as const },
  ].filter((i) => i.n > 0);
  const incidentsKnown = !orders.isError && !quotes.isError;
  const now = Date.now();
  const actions: Array<[OverviewTarget, string, LucideIcon]> = [
    ["crear", t("learningAdmin.createCourse"), BookPlus],
    ["materiales", t("learningAdmin.tabs.materials"), Film],
    ["matriculas", t("learningAdmin.overview.students"), Users],
    ["reglas", t("learningAdmin.tabs.rules"), ShieldCheck],
  ];

  return (
    <div className="space-y-5" data-testid="academy-overview">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Stat label={t("learningAdmin.overview.published")} value={format.number(published)} onClick={() => onGo("cursos")} />
        <Stat label={t("learningAdmin.overview.drafts")} value={format.number(drafts)} onClick={() => onGo("cursos")} />
        <Stat label={t("learningAdmin.overview.activeStudents")} value={figure(a?.activeStudents)} onClick={() => onGo("matriculas")} />
        <Stat label={t("learningAdmin.overview.newEnrollments", { days: PERIOD_DAYS })} value={figure(a?.newEnrollments)} onClick={() => onGo("matriculas")} />
        <Stat label={t("learningAdmin.overview.expiring", { days: a?.expiring.data?.days ?? 7 })} value={figure(a?.expiring)} onClick={() => onGo("matriculas")} />
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("learningAdmin.overview.quickActions")}>
        {actions.map(([tab, label, Icon]) => (
          <Button key={tab} variant="outline" onClick={() => onGo(tab)}><Icon className="mr-1.5 h-4 w-4" aria-hidden />{label}</Button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={t("learningAdmin.overview.courses")} action={<Button size="sm" variant="ghost" onClick={() => onGo("progreso")}>{t("learningAdmin.tabs.progress")}</Button>}>
          <ul className="divide-y divide-border text-sm">
            {list.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="font-medium text-foreground">{c.title}</span>
                  <span className="block text-xs text-muted-foreground">{t("learningAdmin.courses.summary", { modules: c.modules.length, verified: c.coverage.files.verified, pending: c.coverage.files.pending })}</span>
                </span>
                <StatusBadge tone={c.status === "published" ? "success" : c.status === "draft" ? "warning" : "neutral"}>{t(`learningAdmin.courseStatus.${c.status === "published" || c.status === "draft" ? c.status : "archived"}`)}</StatusBadge>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-5">
          <Card title={t("learningAdmin.overview.incidents")}>
            {!incidentsKnown ? (
              <p className="text-sm text-muted-foreground">{t("learningAdmin.overview.unavailable")}</p>
            ) : incidents.length ? (
              <ul className="space-y-2 text-sm">
                {incidents.map((i) => (
                  <li key={i.text}>
                    <button type="button" onClick={() => onGo(i.tab)} className="flex items-start gap-2 text-left underline-offset-4 hover:underline">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />{i.text}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("learningAdmin.overview.noIncidents")}</p>
            )}
          </Card>

          {storage && (
            <Card title={t("learningAdmin.overview.storage")}>
              <p className="text-sm text-foreground">
                {storage.limitBytes
                  ? t("home.academy.storageOf", { used: formatBytes(storage.bytes, format), limit: formatBytes(storage.limitBytes, format) })
                  : t("home.academy.storageNoLimit", { used: formatBytes(storage.bytes, format) })}
              </p>
              {storage.limitBytes ? <p className="text-xs text-muted-foreground">{t("learningAdmin.overview.available", { free: formatBytes(Math.max(0, storage.limitBytes - storage.bytes), format) })}</p> : null}
              <p className="text-xs text-muted-foreground">{t("learningAdmin.overview.files", { n: storage.files })}</p>
            </Card>
          )}

          <Card title={t("learningAdmin.overview.recent")} action={<Button size="sm" variant="ghost" onClick={() => onGo("matriculas")}>{t("learningAdmin.overview.seeAll")}</Button>}>
            {enrollments.isError ? (
              <p className="text-sm text-muted-foreground">{t("learningAdmin.overview.unavailable")}</p>
            ) : !enrollments.data?.length ? (
              <p className="text-sm text-muted-foreground">{t("learningAdmin.enrollments.emptyTitle")}</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {enrollments.data.slice(0, RECENT).map((e) => {
                  const st = effectiveEnrollmentStatus(e, now);
                  return (
                    <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="min-w-0">
                        <span className="font-medium text-foreground">{e.userName ?? e.userEmail ?? "—"}</span>
                        <span className="block text-xs text-muted-foreground">{[list.find((c) => c.id === e.courseId)?.title, format.date(e.createdAt, { dateStyle: "medium" })].filter(Boolean).join(" · ")}</span>
                      </span>
                      <StatusBadge tone={st === "active" ? "success" : "neutral"}>{STATUS_KEYS.includes(st) ? t(`learningAdmin.status.${st}`) : st}</StatusBadge>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
