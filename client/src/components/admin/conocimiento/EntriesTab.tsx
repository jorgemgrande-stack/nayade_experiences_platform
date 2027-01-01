/** Preguntas e información: lista con búsqueda y filtros, alta/edición, cambios de estado con confirmación e historial. */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { Archive, ArchiveRestore, Clock, Eye, EyeOff, Info, Lock, Pencil, Plus, Send } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { usageOf, KNOWLEDGE_KINDS, KNOWLEDGE_LEVELS, KNOWLEDGE_STATUSES, SOURCE_CHANGED_TAG, type KnowledgeEntry, type KnowledgeKind } from "../../../../../shared/knowledge";
import {
  Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Notice, PanelCellMain, PanelDataList, PanelEmpty, PanelError, PanelLoading, PanelRowActions,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatusBadge, type PanelColumn, type PanelRowAction,
} from "./ui";
import { ACTION_TARGET, LEVEL_TONE, STATUS_TONE, availableActions, canPublish, isLegacy, numericId, sourceKey, usedInChannels, type EntryAction } from "./logic";
import { EntryDialog } from "./EntryDialog";
import { ProvenanceDialog } from "./ProvenanceDialog";

const ICON: Record<EntryAction, ReactElement> = { publish: <Send />, disable: <EyeOff />, archive: <Archive />, restore: <ArchiveRestore /> };

export function VersionsDialog({ entry, onClose }: { entry: KnowledgeEntry | null; onClose: () => void }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const id = entry ? numericId(entry) : null;
  const q = trpc.knowledge.versions.useQuery({ id: id ?? 1 }, { enabled: id != null });
  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle>{t("conocimiento.versions.title")}</DialogTitle>
          <DialogDescription>{entry?.title}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto p-5">
          {q.isLoading ? <PanelLoading label={t("conocimiento.versions.loading")} /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> :
            !q.data?.length ? <p className="text-sm text-muted-foreground">{t("conocimiento.versions.empty")}</p> : (
              <ol className="space-y-3">
                {q.data.map((v) => (
                  <li key={v.version} className="rounded-lg border border-border p-3 text-sm">
                    <p className="font-medium text-foreground">{t("conocimiento.versions.version", { n: v.version })}</p>
                    <p className="text-xs text-muted-foreground">{dateTime(v.createdAt)} · {v.changedBy != null ? t("conocimiento.versions.by", { id: v.changedBy }) : t("conocimiento.versions.system")}</p>
                  </li>
                ))}
              </ol>
            )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function EntriesTab({ createRequest, onCreateHandled }: { createRequest: KnowledgeKind | null; onCreateHandled: () => void }) {
  const { t } = useI18n();
  const { date } = useFormat();
  const utils = trpc.useUtils();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [kind, setKind] = useState("all");
  const [level, setLevel] = useState("all");
  const [source, setSource] = useState("all");
  const [editing, setEditing] = useState<KnowledgeEntry | null>(null);
  const [formKind, setFormKind] = useState<KnowledgeKind>("faq");
  const [formOpen, setFormOpen] = useState(false);
  const [history, setHistory] = useState<KnowledgeEntry | null>(null);
  const [provenance, setProvenance] = useState<string | null>(null);

  // Una petición desde el Resumen abre el alta con el tipo pedido.
  useEffect(() => {
    if (createRequest) { setEditing(null); setFormKind(createRequest); setFormOpen(true); onCreateHandled(); }
  }, [createRequest, onCreateHandled]);

  const list = trpc.knowledge.list.useQuery({
    status: status === "all" ? undefined : (status as (typeof KNOWLEDGE_STATUSES)[number]),
    kind: kind === "all" ? undefined : (kind as KnowledgeKind),
    level: level === "all" ? undefined : (level as "none" | (typeof KNOWLEDGE_LEVELS)[number]),
    source: source === "all" ? undefined : source,
    search: search.trim() || undefined,
  });
  const sources = trpc.knowledge.sources.useQuery(undefined, { retry: false });
  const setStatusM = trpc.knowledge.setStatus.useMutation({
    onSuccess: () => { void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate(); toast.success(t("conocimiento.action.done")); },
    onError: (e) => toastError(e),
  });

  const run = async (e: KnowledgeEntry, a: EntryAction) => {
    const id = numericId(e);
    if (id == null) return;
    if (a === "publish" && !canPublish(e)) { toast.error(t("conocimiento.action.needLevel")); return; }
    const ok = await confirmAction({ description: t(`conocimiento.action.${a}Confirm`, { title: e.title }), confirmLabel: t(`conocimiento.action.${a}`), destructive: a === "archive" });
    if (ok) setStatusM.mutate({ id, status: ACTION_TARGET[a] });
  };

  const sourceOptions = useMemo(() => {
    const set = new Set<string>(["manual", "reception_legacy"]);
    for (const s of sources.data ?? []) set.add(s.source);
    for (const e of list.data ?? []) set.add(e.source);
    return Array.from(set);
  }, [sources.data, list.data]);
  const sourceLabel = (s: string) => { const k = sourceKey(s); return k ? t(`conocimiento.source.${k}`) : s; };

  const rows = list.data ?? [];
  const columns: PanelColumn<KnowledgeEntry>[] = [
    {
      key: "title", header: t("conocimiento.entries.colTitle"), className: "min-w-[16rem]",
      cell: (e) => (
        <PanelCellMain
          title={e.title}
          subtitle={<>{t(`conocimiento.kind.${e.kind}`)}{e.question ? ` · ${e.question}` : ""}{e.validUntil != null ? ` · ${e.validUntil < Date.now() ? t("conocimiento.entries.expired", { date: date(e.validUntil) }) : t("conocimiento.entries.expires", { date: date(e.validUntil) })}` : ""}</>}
          onOpen={isLegacy(e) ? undefined : () => { setEditing(e); setFormOpen(true); }}
        />
      ),
    },
    { key: "status", header: t("conocimiento.entries.colStatus"), cell: (e) => <div className="flex flex-wrap gap-1"><StatusBadge tone={STATUS_TONE[e.status]}>{t(`conocimiento.status.${e.status}`)}</StatusBadge>{e.tags.includes(SOURCE_CHANGED_TAG) ? <StatusBadge tone="warning">{t("conocimiento.provenance.changedBadge")}</StatusBadge> : null}</div> },
    { key: "level", header: t("conocimiento.entries.colLevel"), cell: (e) => usageOf(e) !== "information" ? <StatusBadge tone={usageOf(e) === "confidential" ? "danger" : "brand"} icon={<Lock />}>{t(`conocimiento.use.${usageOf(e)}`)}</StatusBadge> : <StatusBadge tone={LEVEL_TONE[e.level ?? "none"]} icon={e.level === "restricted" || e.level === "internal" ? <Lock /> : undefined}>{t(`conocimiento.level.${e.level ?? "none"}`)}</StatusBadge> },
    { key: "usedIn", header: t("conocimiento.entries.colUsedIn"), cell: (e) => { const ch = usedInChannels(e); return <span className="text-xs text-muted-foreground">{ch.length ? ch.map((c) => t(`conocimiento.channel.${c}`)).join(", ") : t("conocimiento.entries.usedNone")}</span>; } },
    { key: "source", header: t("conocimiento.entries.colSource"), cell: (e) => <span className="text-sm text-muted-foreground">{sourceLabel(e.source)}</span> },
    { key: "updated", header: t("conocimiento.entries.colUpdated"), cell: (e) => <span className="text-sm text-muted-foreground">{e.updatedAt ? date(e.updatedAt) : t("conocimiento.common.unknown")}</span> },
    {
      key: "actions", header: <span className="sr-only">{t("conocimiento.entries.colActions")}</span>, align: "right", headerClassName: "w-px whitespace-nowrap",
      cell: (e) => {
        if (isLegacy(e)) return <div className="flex items-center justify-end gap-2"><StatusBadge tone="neutral" icon={<Lock />}>{t("conocimiento.entries.legacyBadge")}</StatusBadge><Button type="button" variant="ghost" size="sm" onClick={() => setProvenance(e.id)}>{t("conocimiento.provenance.open")}</Button></div>;
        const acts: PanelRowAction[] = availableActions(e).map((a) => ({ label: t(`conocimiento.action.${a}`), icon: ICON[a], onSelect: () => void run(e, a), destructive: a === "archive", separated: a === "archive", disabled: a === "publish" && !canPublish(e) }));
        const hist: PanelRowAction = { label: t("conocimiento.entries.versions"), icon: <Clock />, onSelect: () => setHistory(e) };
        const prov: PanelRowAction = { label: t("conocimiento.provenance.open"), icon: <Info />, onSelect: () => setProvenance(e.id) };
        return (
          <PanelRowActions
            name={e.title}
            moreLabel={t("conocimiento.common.more")}
            primary={{ label: t("conocimiento.entries.edit"), icon: <Pencil />, onSelect: () => { setEditing(e); setFormOpen(true); } }}
            menu={[...acts.filter((a) => !a.separated), prov, hist, ...acts.filter((a) => a.separated)]}
          />
        );
      },
    },
  ];
  const filtered = status !== "all" || kind !== "all" || level !== "all" || source !== "all" || search.trim() !== "";
  const sel = (value: string, set: (v: string) => void, label: string, options: Array<[string, string]>) => (
    <div className="min-w-[10rem] flex-1">
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      <Select value={value} onValueChange={set}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{t("conocimiento.common.all")}</SelectItem>
          {options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-[2]">
          <label htmlFor="k-search" className="mb-1 block text-xs font-medium text-muted-foreground">{t("conocimiento.entries.search")}</label>
          <Input id="k-search" type="search" value={search} placeholder={t("conocimiento.entries.searchPlaceholder")} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {sel(status, setStatus, t("conocimiento.entries.status"), KNOWLEDGE_STATUSES.map((s): [string, string] => [s, t(`conocimiento.status.${s}`)]))}
        {sel(kind, setKind, t("conocimiento.entries.kind"), KNOWLEDGE_KINDS.map((k): [string, string] => [k, t(`conocimiento.kind.${k}`)]))}
        {sel(level, setLevel, t("conocimiento.entries.level"), [["none", t("conocimiento.level.none")], ...KNOWLEDGE_LEVELS.map((l): [string, string] => [l, t(`conocimiento.level.${l}`)])])}
        {sel(source, setSource, t("conocimiento.entries.source"), sourceOptions.map((s): [string, string] => [s, sourceLabel(s)]))}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => { setEditing(null); setFormKind("faq"); setFormOpen(true); }}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.entries.addFaq")}</Button>
          <Button type="button" onClick={() => { setEditing(null); setFormKind("info"); setFormOpen(true); }}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.entries.add")}</Button>
        </div>
      </div>
      {rows.some(isLegacy) && <Notice tone="info"><Eye className="mr-1.5 inline h-4 w-4" aria-hidden="true" />{t("conocimiento.entries.legacyNote")}</Notice>}
      {list.isLoading ? <PanelLoading /> : list.isError ? <PanelError title={t("conocimiento.loadError")} error={list.error} onRetry={() => list.refetch()} /> :
        rows.length === 0 ? <PanelEmpty title={t("conocimiento.entries.emptyTitle")} description={filtered ? t("conocimiento.entries.emptyFiltered") : t("conocimiento.entries.emptyDescription")} /> :
          <PanelDataList rows={rows} columns={columns} rowKey={(e) => e.id} caption={t("conocimiento.entries.caption")} />}
      <EntryDialog open={formOpen} onClose={() => setFormOpen(false)} entry={editing} initialKind={formKind} />
      <VersionsDialog entry={history} onClose={() => setHistory(null)} />
      <ProvenanceDialog entryId={provenance} onClose={() => setProvenance(null)} />
    </div>
  );
}
