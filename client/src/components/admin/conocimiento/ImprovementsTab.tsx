/**
 * Mejoras sugeridas (aprendizaje supervisado). Ninguna mejora cambia el conocimiento por sí sola: el administrador la
 * revisa, la edita y la aprueba (se crea una entrada NUEVA pendiente de revisión y sin clasificar) o la descarta.
 * La generación desde conversaciones está apagada: aquí solo se muestran propuestas del análisis del propio conocimiento y de personas.
 */
import { useEffect, useState } from "react";
import { Lightbulb, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { KNOWLEDGE_LIMITS } from "../../../../../shared/knowledge";
import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, Notice, PanelEmpty, PanelError, PanelLoading,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatusBadge, Textarea,
} from "./ui";
import { IMPROVEMENT_TONE, IMPROVEMENT_TYPES, filterImprovements, parseOutdated, validateApprove, validateProposal, type ImprovementTypeUi } from "./logic";

type Item = {
  id: number; type: ImprovementTypeUi; title: string; question: string | null; detail: string | null; refEntryId: string | null; occurrences: number; distinctActors: number;
  lang: string | null; origin: string; state: string; entryId: number | null; createdAt: number; decidedAt: number | null;
};

/** Texto visible de una mejora: las de análisis se redactan en el idioma del panel, no con texto guardado. */
function useLabels() {
  const { t } = useI18n();
  const title = (i: Item) => (i.type === "company_incomplete" ? t(`conocimiento.improvements.missing.${i.detail ?? "contact"}`) : i.title);
  const why = (i: Item) => {
    if (i.type === "company_incomplete") return t("conocimiento.improvements.why.company_incomplete");
    if (i.type === "outdated") { const o = parseOutdated(i.detail); return o.reason === "legacy_term" ? t("conocimiento.improvements.why.legacy", { term: o.term ?? "" }) : t(`conocimiento.improvements.why.${o.reason}`); }
    if (i.type === "faq_gap" || i.type === "new_qa") return t("conocimiento.improvements.why.asked", { n: i.occurrences, people: i.distinctActors });
    return t(`conocimiento.improvements.why.${i.type}`);
  };
  return { title, why };
}

function ReviewDialog({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const { title: labelOf, why } = useLabels();
  const utils = trpc.useUtils();
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => {
    if (item) { setTitle(item.type === "company_incomplete" ? labelOf(item) : item.title); setQuestion(item.question ?? (item.type === "company_incomplete" ? "" : item.title)); setAnswer(item.type === "employee" ? item.detail ?? "" : ""); setErrors([]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);
  const audit = trpc.knowledge.improvements.audit.useQuery({ id: item?.id ?? 1 }, { enabled: !!item });
  const refresh = () => { void utils.knowledge.improvements.list.invalidate(); void utils.knowledge.improvements.counts.invalidate(); void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate(); };
  const edit = trpc.knowledge.improvements.edit.useMutation({ onSuccess: (r) => { refresh(); void audit.refetch(); toast.success(r.redacted ? t("conocimiento.improvements.savedRedacted") : t("conocimiento.improvements.saved")); }, onError: (e) => toastError(e) });
  const approve = trpc.knowledge.improvements.approve.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.improvements.approvedOk")); onClose(); }, onError: (e) => toastError(e) });
  const dismiss = trpc.knowledge.improvements.dismiss.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.improvements.dismissedOk")); onClose(); }, onError: (e) => toastError(e) });
  const busy = edit.isPending || approve.isPending || dismiss.isPending;
  if (!item) return null;
  const pending = item.state === "pending_review";
  const err = (k: string) => (errors.includes(k) ? t(`conocimiento.improvements.err.${k}`) : null);
  const doApprove = () => { const e = validateApprove({ question, answer }); setErrors(e); if (!e.length) approve.mutate({ id: item.id, question: question.trim(), answer: answer.trim(), lang: item.lang }); };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-4 sm:p-5">
          <DialogTitle>{t("conocimiento.improvements.reviewTitle")}</DialogTitle>
          <DialogDescription>{why(item)}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={IMPROVEMENT_TONE[item.type]}>{t(`conocimiento.improvements.type.${item.type}`)}</StatusBadge>
            <StatusBadge tone="neutral">{t(`conocimiento.improvements.origin.${item.origin}`)}</StatusBadge>
            {item.refEntryId && <span className="text-xs text-muted-foreground">{t("conocimiento.improvements.refEntry", { id: item.refEntryId })}</span>}
          </div>
          {!pending && <Notice tone="neutral">{item.state === "approved" ? t("conocimiento.improvements.alreadyApproved", { id: item.entryId ?? 0 }) : t("conocimiento.improvements.alreadyDismissed")}</Notice>}
          {pending && (
            <>
              {item.type !== "company_incomplete" && (
                <Field label={t("conocimiento.improvements.fTitle")} htmlFor="k-imp-title">
                  <Input id="k-imp-title" value={title} maxLength={KNOWLEDGE_LIMITS.titleMax} onChange={(e) => setTitle(e.target.value)} />
                </Field>
              )}
              <Field label={t("conocimiento.improvements.fQuestion")} htmlFor="k-imp-q" error={err("question")}>
                <Input id="k-imp-q" value={question} maxLength={KNOWLEDGE_LIMITS.questionMax} onChange={(e) => setQuestion(e.target.value)} />
              </Field>
              <Field label={t("conocimiento.improvements.fAnswer")} htmlFor="k-imp-a" hint={t("conocimiento.improvements.fAnswerHint")} error={err("answer") ?? err("answerTooLong")}>
                <Textarea id="k-imp-a" rows={5} value={answer} maxLength={KNOWLEDGE_LIMITS.answerMax + 100} onChange={(e) => setAnswer(e.target.value)} />
              </Field>
              <Notice tone="info">{t("conocimiento.improvements.approveNote")}</Notice>
            </>
          )}
          <section aria-labelledby="k-imp-audit">
            <h3 id="k-imp-audit" className="mb-1 text-sm font-semibold text-foreground">{t("conocimiento.improvements.auditTitle")}</h3>
            {audit.isLoading ? <PanelLoading /> : audit.isError || !audit.data ? <p className="text-sm text-muted-foreground">{t("conocimiento.loadError")}</p> : (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {audit.data.map((a, k) => <li key={k}>{dateTime(a.at)} · {t(`conocimiento.improvements.audit.${a.action}`)}{a.actor != null ? ` · #${a.actor}` : ""}</li>)}
              </ul>
            )}
          </section>
        </div>
        <DialogFooter className="flex-col gap-2 border-t border-border p-4 sm:flex-row sm:justify-between sm:p-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t("conocimiento.common.close")}</Button>
          {pending && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" disabled={busy} onClick={() => dismiss.mutate({ id: item.id })}>{t("conocimiento.improvements.dismiss")}</Button>
              <Button type="button" variant="outline" disabled={busy || !title.trim()} onClick={() => edit.mutate({ id: item.id, title: item.type === "company_incomplete" ? item.title : title, question: question || null, detail: item.type === "employee" ? answer || null : item.detail })}>{t("conocimiento.improvements.saveEdit")}</Button>
              <Button type="button" disabled={busy} onClick={doApprove}>{t("conocimiento.improvements.approve")}</Button>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProposeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [detail, setDetail] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => { if (open) { setTitle(""); setQuestion(""); setDetail(""); setErrors([]); } }, [open]);
  const m = trpc.knowledge.improvements.propose.useMutation({
    onSuccess: (r) => { void utils.knowledge.improvements.list.invalidate(); void utils.knowledge.improvements.counts.invalidate(); toast.success(r.redacted ? t("conocimiento.improvements.savedRedacted") : t("conocimiento.improvements.proposedOk")); onClose(); },
    onError: (e) => toastError(e),
  });
  const submit = () => { const e = validateProposal({ title }); setErrors(e); if (!e.length) m.mutate({ title: title.trim(), question: question.trim() || null, detail: detail.trim() || null }); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !m.isPending && onClose()}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-1rem)] max-w-xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-4 sm:p-5">
          <DialogTitle>{t("conocimiento.improvements.proposeTitle")}</DialogTitle>
          <DialogDescription>{t("conocimiento.improvements.proposeHelp")}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <Field label={t("conocimiento.improvements.fTitle")} htmlFor="k-prop-title" error={errors.includes("title") ? t("conocimiento.improvements.err.title") : null}>
            <Input id="k-prop-title" value={title} maxLength={KNOWLEDGE_LIMITS.titleMax} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t("conocimiento.improvements.fQuestion")} htmlFor="k-prop-q"><Input id="k-prop-q" value={question} maxLength={KNOWLEDGE_LIMITS.questionMax} onChange={(e) => setQuestion(e.target.value)} /></Field>
          <Field label={t("conocimiento.improvements.fProposedAnswer")} htmlFor="k-prop-d" hint={t("conocimiento.improvements.noPersonal")}><Textarea id="k-prop-d" rows={4} value={detail} maxLength={KNOWLEDGE_LIMITS.answerMax} onChange={(e) => setDetail(e.target.value)} /></Field>
        </div>
        <DialogFooter className="flex-col gap-2 border-t border-border p-4 sm:flex-row sm:justify-end sm:p-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={m.isPending}>{t("conocimiento.common.cancel")}</Button>
          <Button type="button" onClick={submit} disabled={m.isPending}>{t("conocimiento.improvements.propose")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ImprovementsTab() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const { title: labelOf, why } = useLabels();
  const utils = trpc.useUtils();
  const [type, setType] = useState<ImprovementTypeUi | "all">("all");
  const [state, setState] = useState<"pending_review" | "approved" | "dismissed">("pending_review");
  const [review, setReview] = useState<Item | null>(null);
  const [propose, setPropose] = useState(false);
  const list = trpc.knowledge.improvements.list.useQuery({ state });
  const status = trpc.knowledge.improvements.status.useQuery();
  const analyze = trpc.knowledge.improvements.analyze.useMutation({
    onSuccess: (r) => { void utils.knowledge.improvements.list.invalidate(); void utils.knowledge.improvements.counts.invalidate(); toast.success(t("conocimiento.improvements.analyzeDone", { n: r.created })); },
    onError: (e) => toastError(e),
  });
  const rows = filterImprovements((list.data ?? []) as Item[], type);

  return (
    <div className="space-y-4">
      <Notice tone="info">{t("conocimiento.improvements.intro")}</Notice>
      {status.data && !status.data.signalsFlag && <Notice tone="neutral" title={t("conocimiento.improvements.signalsOffTitle")}>{t("conocimiento.improvements.signalsOff")}</Notice>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto] lg:items-end">
        <Field label={t("conocimiento.improvements.filterType")} htmlFor="k-imp-type">
          <Select value={type} onValueChange={(v) => setType(v as ImprovementTypeUi | "all")}>
            <SelectTrigger id="k-imp-type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("conocimiento.common.all")}</SelectItem>
              {IMPROVEMENT_TYPES.map((k) => <SelectItem key={k} value={k}>{t(`conocimiento.improvements.type.${k}`)}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t("conocimiento.improvements.filterState")} htmlFor="k-imp-state">
          <Select value={state} onValueChange={(v) => setState(v as typeof state)}>
            <SelectTrigger id="k-imp-state"><SelectValue /></SelectTrigger>
            <SelectContent>
              {(["pending_review", "approved", "dismissed"] as const).map((s) => <SelectItem key={s} value={s}>{t(`conocimiento.improvements.state.${s}`)}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Button type="button" variant="outline" onClick={() => analyze.mutate()} disabled={analyze.isPending}><Search className="mr-1.5 h-4 w-4" aria-hidden="true" />{analyze.isPending ? t("conocimiento.improvements.analyzing") : t("conocimiento.improvements.analyze")}</Button>
        <Button type="button" onClick={() => setPropose(true)}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.improvements.propose")}</Button>
      </div>

      {list.isLoading ? <PanelLoading /> : list.isError ? <PanelError title={t("conocimiento.loadError")} error={list.error} onRetry={() => list.refetch()} /> :
        rows.length === 0 ? <PanelEmpty icon={<Lightbulb className="h-5 w-5" />} title={t("conocimiento.improvements.emptyTitle")} description={t("conocimiento.improvements.emptyDescription")} /> : (
          <ul className="space-y-3" aria-label={t("conocimiento.improvements.listLabel")}>
            {rows.map((i) => (
              <li key={i.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={IMPROVEMENT_TONE[i.type]}>{t(`conocimiento.improvements.type.${i.type}`)}</StatusBadge>
                  <p className="min-w-0 break-words font-medium text-foreground">{labelOf(i)}</p>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{why(i)}</p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">{dateTime(i.decidedAt ?? i.createdAt)}</span>
                  <Button type="button" size="sm" variant="outline" onClick={() => setReview(i)} aria-label={`${t("conocimiento.improvements.review")}: ${labelOf(i)}`}>{t("conocimiento.improvements.review")}</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      <ReviewDialog item={review} onClose={() => setReview(null)} />
      <ProposeDialog open={propose} onClose={() => setPropose(false)} />
    </div>
  );
}
