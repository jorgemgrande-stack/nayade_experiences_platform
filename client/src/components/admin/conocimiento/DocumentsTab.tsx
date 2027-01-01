/** Documentos: biblioteca documental de `knowledge.documents.*`. Sin antivirus conectado el documento queda en espera y no se procesa. */
import { useRef, useState } from "react";
import { Check, Eye, FileUp, History, RefreshCw, ScanSearch, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { KNOWLEDGE_USES, strictestUse, type KnowledgeUse, KNOWLEDGE_LEVELS, type KnowledgeChannel, type KnowledgeLevel } from "../../../../../shared/knowledge";
import {
  Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, Notice, PanelCellMain, PanelDataList, PanelEmpty, PanelError, PanelLoading, PanelRowActions,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatusBadge, type PanelColumn, type PanelRowAction,
} from "./ui";
import { LEVEL_TONE } from "./logic";
import { APPROVE_CHANNELS, DOC_ACCEPT, DOC_DISPLAY_TONE, bufferToBase64, canApprove, docActions, docDisplayState, docKind, formatBytes, isInternalLevel, validateUpload, type DocAction } from "./documentsLogic";

type Row = { id: number; name: string; mime: string; size: number; state: string; reason: string | null; sections: number; entries: number; createdAt: number; updatedAt: number; reviewedBy: number | null; version: number; versions: number };

const ICON: Record<DocAction, React.ReactElement> = { preview: <Eye />, approve: <Check />, reject: <X />, revoke: <Trash2 />, retry: <RefreshCw />, process: <ScanSearch />, versions: <History /> };

function PreviewDialog({ doc, onClose }: { doc: Row | null; onClose: () => void }) {
  const { t } = useI18n();
  const q = trpc.knowledge.documents.preview.useQuery({ id: doc?.id ?? 1 }, { enabled: doc != null });
  return (
    <Dialog open={!!doc} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle>{t("conocimiento.documents.previewTitle")}</DialogTitle>
          <DialogDescription className="break-words">{doc?.name}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto p-5">
          {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> :
            !q.data || q.data.sections.length === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.documents.previewEmpty")}</p> : (
              <ol className="space-y-3">
                {q.data.sections.map((s) => (
                  <li key={s.index} className="rounded-lg border border-border p-3 text-sm">
                    <p className="break-words font-medium text-foreground">{s.title || t("conocimiento.documents.sectionN", { n: s.index + 1 })}</p>
                    <p className="text-xs text-muted-foreground">{t("conocimiento.documents.chars", { n: s.chars })}</p>
                    {s.instructionLike && <Notice tone="warning">{t("conocimiento.documents.instructionLike")}</Notice>}
                    <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{s.excerpt}</p>
                  </li>
                ))}
              </ol>
            )}
        </div>
        <DialogFooter className="border-t border-border p-4"><Button type="button" variant="outline" onClick={onClose}>{t("conocimiento.common.close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VersionsDialog({ doc, onClose, onChanged }: { doc: Row | null; onClose: () => void; onChanged: () => void }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const q = trpc.knowledge.documents.versions.useQuery({ id: doc?.id ?? 1 }, { enabled: doc != null });
  const del = trpc.knowledge.documents.revoke.useMutation({ onSuccess: () => { void q.refetch(); onChanged(); toast.success(t("conocimiento.action.done")); }, onError: (e) => toastError(e) });
  return (
    <Dialog open={!!doc} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle>{t("conocimiento.documents.versionsTitle")}</DialogTitle>
          <DialogDescription className="break-words">{t("conocimiento.documents.versionsHelp")}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto p-5">
          {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
            <ul className="space-y-2">
              {(q.data ?? []).map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                  <span className="text-foreground">{t("conocimiento.documents.version", { n: v.version })} · {dateTime(v.createdAt)}</span>
                  <span className="flex items-center gap-2">
                    <StatusBadge tone={v.superseded ? "neutral" : v.retired ? "neutral" : "success"}>
                      {v.superseded ? (v.fileKept ? t("conocimiento.documents.versionReplaced") : t("conocimiento.documents.versionDeleted")) : v.retired ? t("conocimiento.documents.versionRetired") : t("conocimiento.documents.versionCurrent")}
                    </StatusBadge>
                    {v.superseded && v.fileKept && (
                      <Button type="button" size="sm" variant="outline" disabled={del.isPending} onClick={async () => { if (await confirmAction({ description: t("conocimiento.documents.deleteVersionConfirm"), confirmLabel: t("conocimiento.documents.deleteVersion"), destructive: true })) del.mutate({ id: v.id }); }}>{t("conocimiento.documents.deleteVersion")}</Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter className="border-t border-border p-4"><Button type="button" variant="outline" onClick={onClose}>{t("conocimiento.common.close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ApproveDialog({ doc, onClose, onDone }: { doc: Row | null; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [level, setLevel] = useState<KnowledgeLevel | "">("");
  const [channels, setChannels] = useState<KnowledgeChannel[]>([]);
  const [chosen, setUsage] = useState<KnowledgeUse>("information");
  const preview = trpc.knowledge.documents.preview.useQuery({ id: doc?.id ?? 1 }, { enabled: doc != null });
  // Una versión nueva no rebaja sola lo que las anteriores tenían reservado (el servidor aplica lo mismo)
  const minUsage = preview.data?.minUsage ?? "information";
  const usage = strictestUse(chosen, minUsage);
  const usageReady = trpc.knowledge.usageReady.useQuery(undefined, { retry: false }).data === true;
  const information = usage === "information";
  // Entrenamiento y confidencial: la visibilidad la fija el servidor
  const effective: KnowledgeLevel | "" = information ? level : usage === "training" ? "internal" : "restricted";
  const withChannels = usage === "training" || (information && level === "commercial");
  const m = trpc.knowledge.documents.approve.useMutation({
    onSuccess: () => { toast.success(t("conocimiento.documents.approved")); onDone(); },
    onError: (e) => toastError(e),
  });
  const close = () => { setLevel(""); setChannels([]); setUsage("information"); onClose(); };
  return (
    <Dialog open={!!doc} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle>{t("conocimiento.documents.approveTitle")}</DialogTitle>
          <DialogDescription className="break-words">{doc?.name}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {usageReady && (
            <Field label={t("conocimiento.use.title")} htmlFor="kn-doc-use" hint={t(`conocimiento.use.${usage}Help`)}>
              <Select value={usage} onValueChange={(v) => setUsage(v as KnowledgeUse)}>
                <SelectTrigger id="kn-doc-use" aria-label={t("conocimiento.use.title")}><SelectValue /></SelectTrigger>
                <SelectContent>{KNOWLEDGE_USES.filter((u) => strictestUse(u, minUsage) === u).map((u) => <SelectItem key={u} value={u}>{t(`conocimiento.use.${u}`)}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          )}
          {minUsage !== "information" && <Notice tone="warning">{t("conocimiento.use.fromPrevious", { use: t(`conocimiento.use.${minUsage}`) })}</Notice>}
          {(preview.data?.classified ?? 0) > 0 && <Notice tone="warning">{t("conocimiento.use.keptFragments", { n: preview.data!.classified })}</Notice>}
          {usage === "training" && <Notice tone="warning">{t("conocimiento.use.trainingNotice")}</Notice>}
          {usage === "confidential" && <Notice tone="warning">{t("conocimiento.use.confidentialNotice")}</Notice>}
          {information && <Field label={t("conocimiento.documents.levelLabel")} htmlFor="kn-doc-level" hint={t("conocimiento.documents.levelHint")}>
            <Select value={level} onValueChange={(v) => setLevel(v as KnowledgeLevel)}>
              <SelectTrigger id="kn-doc-level" aria-label={t("conocimiento.documents.levelLabel")}><SelectValue placeholder={t("conocimiento.documents.levelPlaceholder")} /></SelectTrigger>
              <SelectContent>{KNOWLEDGE_LEVELS.map((l) => <SelectItem key={l} value={l}>{t(`conocimiento.level.${l}`)}</SelectItem>)}</SelectContent>
            </Select>
          </Field>}
          {information && isInternalLevel(level) && <Notice tone="warning">{t("conocimiento.documents.internalWarning")}</Notice>}
          {withChannels && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">{t(usage === "training" ? "conocimiento.use.trainingChannels" : "conocimiento.documents.channels")}</legend>
              {APPROVE_CHANNELS.map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm text-foreground">
                  <Checkbox checked={channels.includes(c)} onCheckedChange={(v) => setChannels((cur) => (v ? cur.concat([c]) : cur.filter((x) => x !== c)))} aria-label={t(`conocimiento.channel.${c}`)} />
                  {t(`conocimiento.channel.${c}`)}
                </label>
              ))}
            </fieldset>
          )}
        </div>
        <DialogFooter className="gap-2 border-t border-border p-4">
          <Button type="button" variant="outline" onClick={close}>{t("conocimiento.common.cancel")}</Button>
          <Button type="button" disabled={!canApprove(effective) || m.isPending || !doc} onClick={() => { if (doc && effective) m.mutate({ id: doc.id, usage, level: effective, channels: withChannels ? channels : undefined }); }}>{t("conocimiento.documents.approve")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DocumentsTab() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [approving, setApproving] = useState<Row | null>(null);
  const [versionsOf, setVersionsOf] = useState<Row | null>(null);
  const scanner = trpc.knowledge.documents.scanner.useQuery(undefined, { refetchOnWindowFocus: false });
  const q = trpc.knowledge.documents.list.useQuery();
  const refresh = () => { void utils.knowledge.documents.list.invalidate(); void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate(); };
  const opts = { onSuccess: () => { refresh(); toast.success(t("conocimiento.action.done")); }, onError: (e: unknown) => toastError(e) };
  const upload = trpc.knowledge.documents.upload.useMutation({
    onSuccess: (r) => { refresh(); toast.success(r.duplicate ? t("conocimiento.documents.duplicate") : t("conocimiento.documents.uploaded")); },
    onError: (e) => toastError(e),
  });
  const reject = trpc.knowledge.documents.reject.useMutation(opts);
  const revoke = trpc.knowledge.documents.revoke.useMutation(opts);
  const retry = trpc.knowledge.documents.retry.useMutation(opts);
  const process = trpc.knowledge.documents.process.useMutation(opts);

  const onFile = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const p = validateUpload(file);
    if (p) { setError(t(`conocimiento.documents.error.${p}`)); if (fileRef.current) fileRef.current.value = ""; return; }
    setReading(true);
    try {
      const dataBase64 = bufferToBase64(await file.arrayBuffer());
      upload.mutate({ name: file.name, dataBase64, mime: file.type || null });
    } catch {
      setError(t("conocimiento.documents.error.read"));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const run = async (d: Row, a: DocAction) => {
    if (a === "preview") { setPreview(d); return; }
    if (a === "approve") { setApproving(d); return; }
    if (a === "versions") { setVersionsOf(d); return; }
    if (a === "retry") { retry.mutate({ id: d.id }); return; }
    if (a === "process") { process.mutate({ id: d.id }); return; }
    const ok = await confirmAction({ description: t(`conocimiento.documents.${a}Confirm`, { name: d.name }), confirmLabel: t(`conocimiento.documents.${a}`), destructive: a === "revoke" || a === "reject" });
    if (!ok) return;
    if (a === "reject") reject.mutate({ id: d.id });
    else revoke.mutate({ id: d.id });
  };

  const rows = (q.data ?? []) as Row[];
  const stateLabel = (d: Row) => t(`conocimiento.documents.state.${docDisplayState(d.state, d.reason)}`);
  const noteFor = (d: Row) => { const k = docDisplayState(d.state, d.reason); return k === "infected" ? t("conocimiento.documents.infectedNote") : k === "scan_failed" ? t("conocimiento.documents.scanFailedNote") : d.reason ? t("conocimiento.documents.reason", { code: d.reason }) : undefined; };
  const columns: PanelColumn<Row>[] = [
    { key: "name", header: t("conocimiento.documents.colName"), className: "min-w-[14rem]", cell: (d) => <PanelCellMain title={d.versions > 1 ? `${d.name} · ${t("conocimiento.documents.version", { n: d.version })}` : d.name} subtitle={noteFor(d)} /> },
    { key: "type", header: t("conocimiento.documents.colType"), cell: (d) => <span className="text-sm text-muted-foreground">{docKind(d.name)}</span> },
    { key: "size", header: t("conocimiento.documents.colSize"), cell: (d) => <span className="whitespace-nowrap text-sm text-muted-foreground">{formatBytes(d.size)}</span> },
    { key: "state", header: t("conocimiento.documents.colState"), cell: (d) => <StatusBadge tone={DOC_DISPLAY_TONE[docDisplayState(d.state, d.reason)] ?? "neutral"}>{stateLabel(d)}</StatusBadge> },
    { key: "level", header: t("conocimiento.documents.colLevel"), cell: (d) => (d.state === "published" ? <StatusBadge tone={LEVEL_TONE.public}>{t("conocimiento.documents.publishedLevel")}</StatusBadge> : <span className="text-sm text-muted-foreground">{t("conocimiento.level.none")}</span>) },
    { key: "date", header: t("conocimiento.documents.colDate"), cell: (d) => <span className="whitespace-nowrap text-sm text-muted-foreground">{dateTime(d.createdAt)}</span> },
    {
      key: "actions", header: <span className="sr-only">{t("conocimiento.entries.colActions")}</span>, align: "right", headerClassName: "w-px whitespace-nowrap",
      cell: (d) => {
        const acts: DocAction[] = docActions(d.state).concat(d.versions > 1 ? ["versions" as DocAction] : []);
        if (acts.length === 0) return null;
        const toRow = (a: DocAction): PanelRowAction => ({ label: t(`conocimiento.documents.${a}`), icon: ICON[a], onSelect: () => void run(d, a), destructive: a === "revoke" || a === "reject", separated: a === "revoke" });
        const [first, ...rest] = acts;
        return <PanelRowActions name={d.name} moreLabel={t("conocimiento.common.more")} primary={{ label: t(`conocimiento.documents.${first}`), icon: ICON[first], onSelect: () => void run(d, first) }} menu={rest.map(toRow)} />;
      },
    },
  ];

  return (
    <div className="space-y-4">
      {scanner.data?.configured && scanner.data.up ? <Notice tone="info" title={t("conocimiento.documents.avOkTitle")}>{t("conocimiento.documents.avOkBody")}</Notice>
        : scanner.data?.configured ? <Notice tone="warning" title={t("conocimiento.documents.avDownTitle")}>{t("conocimiento.documents.avDownBody")}</Notice>
        : <Notice tone="warning" title={t("conocimiento.documents.avTitle")}>{t("conocimiento.documents.avBody")}</Notice>}
      <section className="space-y-2 rounded-lg border border-border p-4" aria-labelledby="kn-doc-upload-title">
        <h2 id="kn-doc-upload-title" className="text-base font-semibold text-foreground">{t("conocimiento.documents.uploadTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("conocimiento.documents.uploadHelp")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Input ref={fileRef} type="file" accept={DOC_ACCEPT} className="max-w-full sm:max-w-sm" aria-label={t("conocimiento.documents.fileLabel")} disabled={reading || upload.isPending} onChange={(e) => void onFile(e.target.files?.[0])} />
          {(reading || upload.isPending) && <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground"><FileUp className="h-4 w-4" aria-hidden="true" />{t("conocimiento.documents.uploading")}</span>}
        </div>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </section>
      {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} /> :
        rows.length === 0 ? <PanelEmpty title={t("conocimiento.documents.emptyTitle")} description={t("conocimiento.documents.emptyDescription")} /> :
          <PanelDataList rows={rows} columns={columns} rowKey={(d) => d.id} caption={t("conocimiento.documents.caption")} />}
      <VersionsDialog key={versionsOf?.id ?? 0} doc={versionsOf} onClose={() => setVersionsOf(null)} onChanged={refresh} />
      <PreviewDialog doc={preview} onClose={() => setPreview(null)} />
      <ApproveDialog key={approving?.id ?? 0} doc={approving} onClose={() => setApproving(null)} onDone={() => { setApproving(null); refresh(); }} />
    </div>
  );
}
