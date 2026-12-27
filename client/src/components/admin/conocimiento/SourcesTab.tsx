/**
 * Fuentes: qué información hay disponible de cada fuente autorizada, activarla o desactivarla, previsualizar su contenido, ver cuándo
 * se actualizó y si hubo error. Nada se publica: lo que entra queda pendiente de revisión y sin clasificar.
 */
import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { Button, Notice, PanelEmpty, PanelError, PanelLoading, StatusBadge, Switch } from "./ui";
import { DESCRIBED_SOURCES, sourceKey, sourceStatusKey, type AutoSource } from "./logic";
import { WebExternaPanel } from "./WebExternaPanel";
import { TransitionCard } from "./TransitionCard";

type Counts = { total: number; pending: number; published: number; obsolete: number; changedAtSource: number };
type Row = { source: string; enabled: boolean; lastSyncAt: string | null; lastStatus: string | null; counts: Counts; syncable: boolean };
type PreviewItem = { sourceRef: string; title: string; action: string; excerpt: string };
type PreviewData = { counts: { create: number; update: number; unchanged: number; obsolete: number; keepManual: number }; items: PreviewItem[]; excluded: Array<[string, number]>; error: string | null };

/** Misma forma para las tres fuentes con sincronización propia. */
function usePreview(source: string) {
  const studio = trpc.knowledge.previewStudio.useMutation({ onError: (e) => toastError(e) });
  const other = trpc.knowledge.previewSource.useMutation({ onError: (e) => toastError(e) });
  const m = source === "studio" ? studio : other;
  const run = () => (source === "studio" ? studio.mutate() : other.mutate({ source: source as AutoSource }));
  let data: PreviewData | null = null;
  if (source === "studio" && studio.data) {
    const d = studio.data;
    data = { counts: { create: d.counts.create, update: d.counts.update, unchanged: d.counts.unchanged, obsolete: d.counts.obsolete, keepManual: d.counts.keepManualReview }, items: d.items.map((i) => ({ sourceRef: `${i.sourceRef}|${i.lang}`, title: i.title, action: i.action, excerpt: i.excerpt ?? "" })), excluded: Object.entries(d.excluded), error: null };
  } else if (source !== "studio" && other.data) {
    const d = other.data;
    data = { counts: { create: d.counts.create, update: d.counts.update, unchanged: d.counts.unchanged, obsolete: d.counts.obsolete, keepManual: d.counts.keep_manual_flag_review }, items: d.items, excluded: [], error: d.error };
  }
  return { run, pending: m.isPending, failed: m.isError, data };
}

function useSync(source: string) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [lastError, setLastError] = useState<string | null>(null);
  const done = (r: { applied: boolean; blocked: string | null; error?: string | null }) => {
    setLastError(r.error ?? null);
    void utils.knowledge.sources.invalidate(); void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate();
    if (r.applied) toast.success(t("conocimiento.sources.syncDone"));
  };
  const studio = trpc.knowledge.syncStudio.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const other = trpc.knowledge.syncSource.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const m = source === "studio" ? studio : other;
  return { run: () => (source === "studio" ? studio.mutate() : other.mutate({ source: source as AutoSource })), pending: m.isPending, blocked: (m.data?.blocked ?? null) as string | null, errorCode: lastError };
}

/** Aviso por código controlado de lectura: no preparada (no es un fallo de licencia ni de activación), permisos, temporal o genérico. */
function ReadErrorNotice({ code }: { code: string | null }) {
  const { t } = useI18n();
  const key = code === "not_installed" || code === "permission_denied" || code === "temporary" ? code : "read_failed";
  return <Notice tone={key === "not_installed" ? "warning" : "danger"}>{t(`conocimiento.sources.result.${key}`)}</Notice>;
}

function SourcePanel({ row, name, onOpenEntries }: { row: Row; name: string; onOpenEntries?: () => void }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const toggle = trpc.knowledge.setSource.useMutation({
    onSuccess: () => { void utils.knowledge.sources.invalidate(); void utils.knowledge.list.invalidate(); toast.success(t("conocimiento.sources.saved")); },
    onError: (e) => toastError(e),
  });
  const prev = usePreview(row.source);
  const sync = useSync(row.source);
  const [open, setOpen] = useState(false);
  const key = sourceKey(row.source);
  const statusKey = sourceStatusKey(row.lastStatus);
  const bad = row.lastStatus != null && statusKey !== "ok";
  const c = row.counts;
  const id = `kn-src-${row.source.replace(/[^a-z0-9]/gi, "-")}`;
  const d = prev.data;
  return (
    <li className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby={`${id}-t`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-t`} className="font-semibold text-foreground">{name}</h3>
          {key && (DESCRIBED_SOURCES as readonly string[]).includes(key) ? <p className="mt-0.5 text-sm text-muted-foreground">{t(`conocimiento.sources.desc.${key}`)}</p> : null}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={row.enabled} disabled={toggle.isPending} aria-label={t("conocimiento.sources.toggleLabel", { name })} onCheckedChange={(v) => toggle.mutate({ source: row.source, enabled: v })} />
          <StatusBadge tone={row.enabled ? "success" : "neutral"}>{row.enabled ? t("conocimiento.sources.enabledOn") : t("conocimiento.sources.enabledOff")}</StatusBadge>
        </label>
      </div>
      <p className="text-sm text-muted-foreground">{t("conocimiento.sources.countsLine", { total: c.total, pending: c.pending, published: c.published, obsolete: c.obsolete })}</p>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{t("conocimiento.sources.colLastSync")}: {row.lastSyncAt ? dateTime(row.lastSyncAt) : t("conocimiento.common.never")}</span>
        {row.lastStatus ? <StatusBadge tone={bad ? "danger" : "success"}>{statusKey === "other" ? row.lastStatus : t(`conocimiento.sources.result.${statusKey}`)}</StatusBadge> : null}
      </p>
      {c.changedAtSource > 0 ? <Notice tone="warning">{t("conocimiento.sources.changedAtSource", { n: c.changedAtSource })}{onOpenEntries ? <> <button type="button" className="underline underline-offset-2" onClick={onOpenEntries}>{t("conocimiento.sources.viewEntries")}</button></> : null}</Notice> : null}
      {row.syncable ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={prev.pending} onClick={() => { prev.run(); setOpen(true); }}>{prev.pending ? t("conocimiento.sources.previewRunning") : t("conocimiento.sources.previewFor", { name })}</Button>
            <Button type="button" disabled={sync.pending || !row.enabled} onClick={() => sync.run()}>{sync.pending ? t("conocimiento.sources.syncRunning") : t("conocimiento.sources.syncFor", { name })}</Button>
          </div>
          {!row.enabled ? <p className="text-xs text-muted-foreground">{t("conocimiento.sources.syncNeedsEnabled")}</p> : null}
          {sync.blocked === "source_disabled" ? <Notice tone="warning">{t("conocimiento.sources.syncBlockedDisabled")}</Notice> : null}
          {sync.blocked === "empty_extraction_guard" ? <Notice tone="warning">{t("conocimiento.sources.syncBlockedEmpty")}</Notice> : null}
          {sync.blocked === "read_failed" ? <ReadErrorNotice code={sync.errorCode} /> : null}
          {open && prev.failed ? <Notice tone="danger">{t("conocimiento.sources.previewError")}</Notice> : null}
          {open && d?.error ? <ReadErrorNotice code={d.error} /> : null}
          {open && d && !d.error ? (
            <div className="space-y-3" aria-live="polite">
              <p className="text-xs text-muted-foreground">{t("conocimiento.sources.previewHelp2")}</p>
              <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
                <li>{t("conocimiento.sources.previewCreate")}: <strong>{d.counts.create}</strong></li>
                <li>{t("conocimiento.sources.previewUpdate")}: <strong>{d.counts.update}</strong></li>
                <li>{t("conocimiento.sources.previewUnchanged")}: <strong>{d.counts.unchanged}</strong></li>
                <li>{t("conocimiento.sources.previewObsolete")}: <strong>{d.counts.obsolete}</strong></li>
                <li>{t("conocimiento.sources.previewManual")}: <strong>{d.counts.keepManual}</strong></li>
              </ul>
              {d.items.length === 0 && d.counts.create === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.sources.previewNothing")}</p> : null}
              {d.items.length > 0 ? (
                <div>
                  <h4 className="text-sm font-medium text-foreground">{t("conocimiento.sources.previewItems")}</h4>
                  <ul className="mt-1 max-h-80 space-y-2 overflow-y-auto pr-1 text-sm">
                    {d.items.map((it) => (
                      <li key={it.sourceRef} className="rounded-lg border border-border p-2">
                        <p className="flex flex-wrap items-center gap-2"><span className="break-words font-medium text-foreground">{it.title}</span><StatusBadge tone={it.action === "obsolete" ? "warning" : it.action === "keep_manual_flag_review" ? "info" : "neutral"}>{t(`conocimiento.sources.action.${it.action}`)}</StatusBadge></p>
                        {it.excerpt ? <p className="mt-1 break-words text-xs text-muted-foreground">{it.excerpt}</p> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {d.excluded.length > 0 ? <p className="text-xs text-muted-foreground">{t("conocimiento.sources.previewExcluded")}: {d.excluded.map(([k, n]) => `${k} (${n})`).join(", ")}</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function SourcesTab({ onOpenEntries }: { onOpenEntries?: () => void } = {}) {
  const { t } = useI18n();
  const q = trpc.knowledge.sources.useQuery();
  if (q.isLoading) return <PanelLoading />;
  if (q.isError) return <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} />;
  const rows = (q.data ?? []) as Row[];
  if (rows.length === 0) return <div className="space-y-4"><WebExternaPanel /><TransitionCard /><PanelEmpty title={t("conocimiento.sources.emptyTitle")} description={t("conocimiento.sources.emptyDescription")} /></div>;
  const name = (s: string) => { const k = sourceKey(s); return k ? t(`conocimiento.source.${k}`) : s; };
  return (
    <div className="space-y-4">
      <Notice tone="neutral">{t("conocimiento.sources.help")}</Notice>
      <ul className="space-y-3" aria-label={t("conocimiento.sources.caption")}>
        {rows.map((r) => <SourcePanel key={r.source} row={r} name={name(r.source)} onOpenEntries={onOpenEntries} />)}
      </ul>
      <WebExternaPanel />
      <TransitionCard />
    </div>
  );
}
