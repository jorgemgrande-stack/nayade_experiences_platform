/** Fuentes: lista real de `knowledge.sources` con interruptor por fuente. Sin fuentes, estado vacío honesto. */
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { Button, Notice, PanelDataList, PanelEmpty, PanelError, PanelLoading, Switch, type PanelColumn } from "./ui";
import { sourceKey } from "./logic";
import { WebExternaPanel } from "./WebExternaPanel";

type Row = { source: string; enabled: boolean; lastSyncAt: string | null; lastStatus: string | null };

function StudioPreview() {
  const { t } = useI18n();
  const m = trpc.knowledge.previewStudio.useMutation({ onError: (e) => toastError(e) });
  const utils = trpc.useUtils();
  const sync = trpc.knowledge.syncStudio.useMutation({
    onSuccess: (r) => { void utils.knowledge.sources.invalidate(); void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate(); if (r.applied) toast.success(t("conocimiento.sources.syncDone")); },
    onError: (e) => toastError(e),
  });
  const d = m.data;
  const c = d?.counts;
  const excluded = d ? Object.entries(d.excluded) : [];
  return (
    <section className="space-y-3 rounded-lg border border-border p-4" aria-labelledby="kn-preview-title">
      <h2 id="kn-preview-title" className="text-base font-semibold text-foreground">{t("conocimiento.sources.previewTitle")}</h2>
      <p className="text-sm text-muted-foreground">{t("conocimiento.sources.previewHelp")}</p>
      <Button type="button" variant="outline" disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? t("conocimiento.sources.previewRunning") : t("conocimiento.sources.previewButton")}</Button>
      <Button type="button" className="ml-2" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? t("conocimiento.sources.syncRunning") : t("conocimiento.sources.syncButton")}</Button>
      {sync.data?.blocked === "source_disabled" ? <Notice tone="warning">{t("conocimiento.sources.syncBlockedDisabled")}</Notice> : null}
      {sync.data?.blocked === "empty_extraction_guard" ? <Notice tone="warning">{t("conocimiento.sources.syncBlockedEmpty")}</Notice> : null}
      {m.isError ? <Notice tone="danger">{t("conocimiento.sources.previewError")}</Notice> : null}
      {c ? (
        <div className="space-y-3">
          <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
            <li>{t("conocimiento.sources.previewCreate")}: <strong>{c.create}</strong></li>
            <li>{t("conocimiento.sources.previewUpdate")}: <strong>{c.update}</strong></li>
            <li>{t("conocimiento.sources.previewUnchanged")}: <strong>{c.unchanged}</strong></li>
            <li>{t("conocimiento.sources.previewObsolete")}: <strong>{c.obsolete}</strong></li>
            <li>{t("conocimiento.sources.previewManual")}: <strong>{c.keepManualReview}</strong></li>
          </ul>
          {d && d.items.length === 0 && c.create === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.sources.previewNothing")}</p> : null}
          {d && d.items.length > 0 ? (
            <div>
              <h3 className="text-sm font-medium text-foreground">{t("conocimiento.sources.previewItems")}</h3>
              <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto text-sm text-muted-foreground">
                {d.items.map((it) => <li key={`${it.sourceRef}|${it.lang}`} className="break-words">{it.title}</li>)}
              </ul>
            </div>
          ) : null}
          {excluded.length > 0 ? <p className="text-xs text-muted-foreground">{t("conocimiento.sources.previewExcluded")}: {excluded.map(([k, n]) => `${k} (${n})`).join(", ")}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

export function SourcesTab() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const q = trpc.knowledge.sources.useQuery();
  const m = trpc.knowledge.setSource.useMutation({
    onSuccess: () => { void utils.knowledge.sources.invalidate(); void utils.knowledge.list.invalidate(); toast.success(t("conocimiento.sources.saved")); },
    onError: (e) => toastError(e),
  });
  if (q.isLoading) return <PanelLoading />;
  if (q.isError) return <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} />;
  const rows = (q.data ?? []) as Row[];
  if (rows.length === 0) return <div className="space-y-4"><StudioPreview /><WebExternaPanel /><PanelEmpty title={t("conocimiento.sources.emptyTitle")} description={t("conocimiento.sources.emptyDescription")} /></div>;
  const name = (s: string) => { const k = sourceKey(s); return k ? t(`conocimiento.source.${k}`) : s; };
  const columns: PanelColumn<Row>[] = [
    { key: "source", header: t("conocimiento.sources.colSource"), cell: (r) => <span className="font-medium text-foreground">{name(r.source)}</span> },
    { key: "enabled", header: t("conocimiento.sources.colEnabled"), cell: (r) => <Switch checked={r.enabled} disabled={m.isPending} aria-label={t("conocimiento.sources.toggleLabel", { name: name(r.source) })} onCheckedChange={(v) => m.mutate({ source: r.source, enabled: v })} /> },
    { key: "sync", header: t("conocimiento.sources.colLastSync"), cell: (r) => <span className="text-sm text-muted-foreground">{r.lastSyncAt ? dateTime(r.lastSyncAt) : t("conocimiento.common.never")}</span> },
    { key: "status", header: t("conocimiento.sources.colStatus"), cell: (r) => <span className="text-sm text-muted-foreground">{r.lastStatus ?? t("conocimiento.common.unknown")}</span> },
  ];
  return (
    <div className="space-y-4">
      <Notice tone="neutral">{t("conocimiento.sources.help")}</Notice>
      <StudioPreview />
      <WebExternaPanel />
      <PanelDataList rows={rows} columns={columns} rowKey={(r) => r.source} caption={t("conocimiento.sources.caption")} />
    </div>
  );
}
