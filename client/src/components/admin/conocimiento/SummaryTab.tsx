/** Resumen: cifras reales de `knowledge.summary` y accesos a las acciones principales. Sin porcentajes inventados. */
import { AlertTriangle, BookOpen, Clock, FileQuestion, History, Plus, Search, ShieldQuestion } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { Button, MetricCard, Notice, PanelEmpty, PanelError, PanelLoading, StatusBadge } from "./ui";
import { schemaState } from "./logic";

function ReviewCard({ onOpenEntries }: { onOpenEntries: () => void }) {
  const { t } = useI18n();
  const q = trpc.knowledge.review.useQuery();
  const rows = q.data ?? [];
  const label = (r: { reason: string; detail: string | null }) => (r.reason === "expired" ? t("conocimiento.summary.reviewExpired") : r.reason === "stale" ? t("conocimiento.summary.reviewStale") : t("conocimiento.summary.reviewLegacy", { term: r.detail ?? "" }));
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="kn-review-title">
      <h3 id="kn-review-title" className="font-semibold text-foreground">{t("conocimiento.summary.reviewTitle")}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{t("conocimiento.summary.reviewHelp")}</p>
      {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} /> : rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("conocimiento.summary.reviewNone")}</p>
      ) : (
        <ul className="mt-3 max-h-72 space-y-1.5 overflow-y-auto text-sm">
          {rows.map((r) => (
            <li key={`${r.id}|${r.reason}`} className="flex flex-wrap items-center gap-2">
              <button type="button" className="break-words text-left text-foreground underline-offset-2 hover:underline" onClick={onOpenEntries}>{r.title}</button>
              <StatusBadge tone="warning">{label(r)}</StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SummaryTab({ onAdd, onTest, onOpenEntries }: { onAdd: (kind: "faq" | "info") => void; onTest: () => void; onOpenEntries: () => void }) {
  const { t } = useI18n();
  const { date, number } = useFormat();
  const q = trpc.knowledge.summary.useQuery();
  if (q.isLoading) return <PanelLoading />;
  if (q.isError || !q.data) return <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data;
  const state = schemaState(s.schema);
  return (
    <div className="space-y-5">
      {state === "missing" && (
        <Notice tone="danger" title={t("conocimiento.schemaIncident.title")}>
          <p>{t("conocimiento.schemaIncident.description")}</p>
          {s.schema.missing.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{t("conocimiento.schemaIncident.missing", { list: s.schema.missing.join(", ") })}</p>}
          {s.schema.legacyReady && <p className="mt-1 text-xs text-muted-foreground">{t("conocimiento.schemaIncident.historyOk")}</p>}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => onAdd("info")} disabled={state === "missing"}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.summary.actionAddInfo")}</Button>
        <Button type="button" variant="outline" onClick={() => onAdd("faq")} disabled={state === "missing"}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.summary.actionAddFaq")}</Button>
        <Button type="button" variant="outline" onClick={onTest}><Search className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.summary.actionTest")}</Button>
      </div>
      <div data-be="kn-metrics" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <MetricCard icon={<BookOpen />} tone="brand" label={t("conocimiento.summary.entries")} value={number(s.total)} detail={t("conocimiento.summary.entriesHint")} onClick={onOpenEntries} />
        <MetricCard icon={<ShieldQuestion />} tone={s.unclassified > 0 ? "warning" : "neutral"} label={t("conocimiento.summary.unclassified")} value={number(s.unclassified)} detail={t("conocimiento.summary.unclassifiedHint")} onClick={onOpenEntries} />
        <MetricCard icon={<Clock />} tone={s.pendingReview > 0 ? "warning" : "neutral"} label={t("conocimiento.summary.pending")} value={number(s.pendingReview)} detail={t("conocimiento.summary.pendingHint")} onClick={onOpenEntries} />
        <MetricCard icon={<AlertTriangle />} tone={s.conflicts > 0 ? "danger" : "neutral"} label={t("conocimiento.summary.conflicts")} value={number(s.conflicts)} detail={t("conocimiento.summary.conflictsHint")} />
        <MetricCard icon={<History />} tone="info" label={t("conocimiento.summary.legacy")} value={number(s.legacyCount)} detail={t("conocimiento.summary.legacyHint")} />
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs font-medium text-muted-foreground">{t("conocimiento.summary.schemaTitle")}</p>
          <div className="mt-1.5">
            <StatusBadge tone={state === "ready" ? "success" : state === "missing" ? "danger" : "warning"}>
              {state === "ready" ? t("conocimiento.summary.schemaReady") : state === "missing" ? t("conocimiento.schemaIncident.title") : t("conocimiento.summary.schemaUnknown")}
            </StatusBadge>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{s.lastUpdatedAt ? t("conocimiento.summary.lastUpdate", { date: date(s.lastUpdatedAt) }) : t("conocimiento.summary.noUpdate")}</p>
      {s.total === 0 && state !== "missing" && (
        <PanelEmpty icon={<FileQuestion className="h-5 w-5" />} title={t("conocimiento.summary.emptyTitle")} description={t("conocimiento.summary.emptyDescription")}>
          <Button type="button" onClick={() => onAdd("faq")}>{t("conocimiento.summary.actionAddFaq")}</Button>
        </PanelEmpty>
      )}
      <ReviewCard onOpenEntries={onOpenEntries} />
    </div>
  );
}
