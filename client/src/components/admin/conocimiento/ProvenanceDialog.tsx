/** Procedencia de una entrada: de qué fuente viene, su referencia, cuándo se actualizó y en qué estado está. Solo lectura. */
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Notice, PanelError, PanelLoading, StatusBadge } from "./ui";
import { STATUS_TONE, sourceKey } from "./logic";

export function sourceLabel(t: (k: string, p?: Record<string, string | number>) => string, source: string): string {
  const k = sourceKey(source);
  return k ? t(`conocimiento.source.${k}`) : source;
}

export function ProvenanceDialog({ entryId, onClose }: { entryId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const q = trpc.knowledge.provenance.useQuery({ id: entryId ?? "k:0" }, { enabled: entryId != null, retry: false });
  const p = q.data;
  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[10rem_1fr] sm:gap-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm text-foreground">{value}</dd>
    </div>
  );
  const unknown = t("conocimiento.common.unknown");
  return (
    <Dialog open={entryId != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-1.5rem)] max-w-lg flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle>{t("conocimiento.provenance.title")}</DialogTitle>
          <DialogDescription>{p?.title ?? t("conocimiento.provenance.help")}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {q.isLoading ? <PanelLoading /> : q.isError || !p ? <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} /> : (
            <>
              {p.changedAtSource ? <Notice tone="warning">{t("conocimiento.provenance.changedAtSource")}</Notice> : null}
              <dl className="space-y-3">
                {row(t("conocimiento.provenance.source"), sourceLabel(t, p.source))}
                {row(t("conocimiento.provenance.ref"), p.sourceRef ? <code className="rounded bg-muted px-1 py-0.5 text-xs">{p.sourceRef}</code> : t("conocimiento.provenance.noRef"))}
                {row(t("conocimiento.provenance.origin"), t(`conocimiento.origin.${p.origin}`))}
                {p.lang ? row(t("conocimiento.provenance.lang"), p.lang.toUpperCase()) : null}
                {p.url ? row(t("conocimiento.provenance.url"), /^https?:\/\//i.test(p.url) ? <a className="text-primary underline underline-offset-2" href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a> : p.url) : null}
                {row(t("conocimiento.provenance.status"), <StatusBadge tone={STATUS_TONE[p.status]}>{t(`conocimiento.status.${p.status}`)}</StatusBadge>)}
                {row(t("conocimiento.provenance.updated"), p.updatedAt ? dateTime(p.updatedAt) : unknown)}
                {row(t("conocimiento.provenance.version"), p.version)}
                {row(t("conocimiento.provenance.manual"), p.manualOverride ? t("conocimiento.provenance.manualYes") : t("conocimiento.provenance.manualNo"))}
                {p.sourceEnabled != null ? row(t("conocimiento.provenance.sourceState"), p.sourceEnabled ? t("conocimiento.sources.enabledOn") : t("conocimiento.sources.enabledOff")) : null}
                {p.sourceLastSyncAt ? row(t("conocimiento.provenance.lastSync"), dateTime(p.sourceLastSyncAt)) : null}
              </dl>
              {p.conflictKey?.startsWith("product:") ? <p className="text-xs text-muted-foreground">{t("conocimiento.provenance.dynamicNote")}</p> : null}
            </>
          )}
        </div>
        <DialogFooter className="border-t border-border p-4"><Button type="button" variant="outline" onClick={onClose}>{t("conocimiento.common.close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
