/**
 * Bloque de Elephant Academy en la portada (coreHome.academy). El servidor decide si existe (módulo `learning`
 * disponible y rol de administración): si devuelve null no se pinta nada, aunque haya actividad histórica. Alumnos con
 * matrícula activa, matrículas nuevas del periodo, accesos que vencen y cursos publicados; almacenamiento como dato
 * secundario con barra solo si hay cuota aplicable.
 */
import { GraduationCap } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { PanelError } from "@/components/admin/PanelStates";
import type { HomePeriod } from "@shared/coreHomeSummary";
import { Block, BlockLink, Figure, Meter, Skeleton, SourceNote } from "./HomeBlocks";

export function formatBytes(b: number, f: { number: (n: number, o?: Intl.NumberFormatOptions) => string }): string {
  const GB = 1024 ** 3;
  const MB = 1024 ** 2;
  if (b >= GB) return `${f.number(b / GB, { maximumFractionDigits: 1 })} GB`;
  if (b >= MB) return `${f.number(b / MB, { maximumFractionDigits: 0 })} MB`;
  return `${f.number(Math.ceil(b / 1024), { maximumFractionDigits: 0 })} KB`;
}

export function AcademyCard({ days, enabled }: { days: HomePeriod; enabled: boolean }) {
  const { t, format: f } = useI18n();
  const q = trpc.coreHome.academy.useQuery({ days }, { enabled, retry: 1, staleTime: 60_000, placeholderData: (prev) => prev });
  if (!enabled || (q.isSuccess && q.data === null)) return null;
  const a = q.data;
  const st = a?.storage?.data ?? null;
  const pct = st && st.limitBytes ? Math.min(100, Math.round((st.bytes / st.limitBytes) * 100)) : null;
  return (
    <Block id="home-academy" accent title={t("home.academy.title")} eyebrow={t("home.period.scope", { days })} action={a ? <BlockLink href={a.href}>{t("home.academy.open")}</BlockLink> : undefined}>
      {q.isError ? (
        <PanelError error={q.error} onRetry={() => q.refetch()} title={t("home.academy.loadError")} />
      ) : q.isLoading || !a ? (
        <Skeleton rows={2} label={t("home.academy.loading")} />
      ) : (
        <div className="grid gap-x-6 gap-y-4 lg:grid-cols-[auto_auto_1fr] lg:items-start">
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4 lg:contents">
            <Figure label={t("home.academy.activeStudents", { n: a.activeStudents.data?.count ?? 0 })} value={f.number(a.activeStudents.data?.count ?? 0)} tone="brand" href={`${a.href}?tab=matriculas`} s={a.activeStudents} />
            <Figure label={t("home.academy.newEnrollments", { n: a.newEnrollments.data?.count ?? 0 })} value={f.number(a.newEnrollments.data?.count ?? 0)} detail={(a.newEnrollments.data?.demo ?? 0) > 0 ? t("home.academy.newEnrollmentsDemo", { n: a.newEnrollments.data!.demo }) : undefined} tone="info" href={`${a.href}?tab=matriculas`} s={a.newEnrollments} />
            <Figure size="md" label={t("home.academy.expiring", { n: a.expiring.data?.count ?? 0, days: a.expiring.data?.days ?? 7 })} value={f.number(a.expiring.data?.count ?? 0)} tone={(a.expiring.data?.count ?? 0) > 0 ? "warning" : "neutral"} href={`${a.href}?tab=matriculas`} s={a.expiring} />
            <Figure size="md" label={t("home.academy.publishedCourses", { n: a.publishedCourses.data?.count ?? 0 })} value={f.number(a.publishedCourses.data?.count ?? 0)} tone="neutral" href={`${a.href}?tab=cursos`} s={a.publishedCourses} />
          </div>
          {a.storage && (
            <div className="min-w-0 lg:col-span-3 lg:border-t lg:border-border lg:pt-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <GraduationCap className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium text-foreground">{t("home.academy.storage")}</span>
                <span className="text-muted-foreground">
                  {a.storage.status === "unavailable" ? t("home.source.unavailable") : st?.limitBytes ? t("home.academy.storageOf", { used: formatBytes(st.bytes, f), limit: formatBytes(st.limitBytes, f) }) : t("home.academy.storageNoLimit", { used: formatBytes(st?.bytes ?? 0, f) })}
                </span>
                <SourceNote s={a.storage} />
              </div>
              {pct != null && <div className="mt-2 max-w-xl"><Meter pct={pct} tone={pct >= 95 ? "danger" : pct >= 80 ? "warning" : "brand"} label={t("home.academy.storageAria", { pct })} /></div>}
            </div>
          )}
        </div>
      )}
    </Block>
  );
}
