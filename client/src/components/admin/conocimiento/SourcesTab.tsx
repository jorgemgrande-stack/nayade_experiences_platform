/** Fuentes: lista real de `knowledge.sources` con interruptor por fuente. Sin fuentes, estado vacío honesto. */
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { Notice, PanelDataList, PanelEmpty, PanelError, PanelLoading, Switch, type PanelColumn } from "./ui";
import { sourceKey } from "./logic";

type Row = { source: string; enabled: boolean; lastSyncAt: string | null; lastStatus: string | null };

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
  if (rows.length === 0) return <PanelEmpty title={t("conocimiento.sources.emptyTitle")} description={t("conocimiento.sources.emptyDescription")} />;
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
      <PanelDataList rows={rows} columns={columns} rowKey={(r) => r.source} caption={t("conocimiento.sources.caption")} />
    </div>
  );
}
