/** Guías y casos: la guía de comportamiento de cada asistente (borrador → aprobar) y los casos de entrenamiento. */
import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { CASE_LIMITS, GUIDE_ASSISTANTS, type ConfidentialLeak, type ForbiddenHit, type GuideAssistant, type TrainingCase } from "../../../../../shared/knowledgeGuide";
import {
  Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, Label, Notice, PanelError, PanelLoading,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea,
} from "./ui";
import { EvaluationSection } from "./EvaluationSection";

/** Texto escrito y sin guardar, por asistente. Vive fuera del componente: cambiar de pestaña lo desmonta. */
const unsaved = new Map<GuideAssistant, { text: string; base: number }>();

export function GuidesTab() {
  const { t, locale } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const [assistant, setAssistant] = useState<GuideAssistant>("voice");
  const [, setTick] = useState(0);
  const [accept, setAccept] = useState(false);
  const lang = locale === "de" ? "de" : "es";
  const q = trpc.knowledge.guide.get.useQuery({ assistant, lang });
  const data = q.data?.available ? q.data : null;
  const saved = data?.draft?.content ?? "";
  const version = data?.draft?.version ?? 0;
  useEffect(() => { setAccept(false); }, [assistant, saved, version]);
  const local = unsaved.get(assistant);
  const text = local?.text ?? saved;
  const setText = (v: string) => {
    if (v === saved) unsaved.delete(assistant);
    else unsaved.set(assistant, { text: v, base: unsaved.get(assistant)?.base ?? version });
    setTick((n) => n + 1);
  };
  const discard = (a: GuideAssistant) => { unsaved.delete(a); setTick((n) => n + 1); };

  const refresh = () => void utils.knowledge.guide.invalidate();
  const onError = (e: Parameters<typeof toastError>[0]) => { toastError(e); refresh(); };
  const generate = trpc.knowledge.guide.generate.useMutation({ onError });
  const save = trpc.knowledge.guide.save.useMutation({ onSuccess: async (_r, v) => { await utils.knowledge.guide.invalidate(); discard(v.assistant); toast.success(t("conocimiento.guides.saved")); }, onError });
  const approve = trpc.knowledge.guide.approve.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.guides.approved")); }, onError });
  const restore = trpc.knowledge.guide.restore.useMutation({ onSuccess: (_r, v) => { discard(v.assistant); refresh(); toast.success(t("conocimiento.guides.restored")); }, onError });
  const apply = trpc.knowledge.guide.setApplied.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.guides.applySaved")); }, onError });
  const busy = apply.isPending || generate.isPending || save.isPending || approve.isPending || restore.isPending;

  const runGenerate = async (overwrite: boolean) => {
    try {
      let r = await generate.mutateAsync({ assistant, lang, overwrite, expectedVersion: version });
      if (r.status === "needs_confirmation") {
        if (!(await confirmAction({ description: t("conocimiento.guides.overwriteConfirm"), confirmLabel: t("conocimiento.guides.overwrite"), destructive: true }))) return;
        r = await generate.mutateAsync({ assistant, lang, overwrite: true, expectedVersion: version });
      }
      if (r.status !== "empty") discard(assistant);
      refresh();
      if (r.status === "empty") toast.info(t("conocimiento.guides.nothingToGenerate"));
      else toast.success(t(r.status === "unchanged" ? "conocimiento.guides.unchanged" : "conocimiento.guides.generated"));
    } catch { /* el error ya se ha mostrado */ }
  };
  // Un texto escrito y sin guardar tampoco se pisa sin preguntar.
  const generateClick = async () => {
    if (text !== saved && !(await confirmAction({ description: t("conocimiento.guides.overwriteConfirm"), confirmLabel: t("conocimiento.guides.overwrite"), destructive: true }))) return;
    // Quien ya ha confirmado no tiene que confirmar otra vez.
    await runGenerate(text !== saved);
  };
  const approveClick = async () => {
    if (await confirmAction({ description: t("conocimiento.guides.approveConfirm"), confirmLabel: t("conocimiento.guides.approve") })) approve.mutate({ assistant, expectedVersion: version, acceptForbidden: accept });
  };
  const restoreClick = async (v: number) => {
    if (await confirmAction({ description: t("conocimiento.guides.restoreConfirm"), confirmLabel: t("conocimiento.guides.restore") })) restore.mutate({ assistant, version: v, expectedVersion: version });
  };

  if (q.isLoading) return <PanelLoading />;
  if (q.isError) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  if (!data) return <Notice tone="warning" title={t("conocimiento.guides.unavailableTitle")}>{t("conocimiento.guides.unavailable")}</Notice>;

  const checks = data.draft?.checks;
  const dirty = text !== saved;
  const stale = !!local && local.base !== version;
  const blocked = !saved || dirty || !!checks?.confidential.length || !!checks?.overBudget || (!!checks?.forbidden.length && !accept);
  const leakList = (l: ConfidentialLeak[]) => <ul className="list-disc pl-5">{l.map((x) => <li key={`${x.entryId}-${x.kind}`}>{t(x.kind === "rule" ? "conocimiento.guides.leakRule" : "conocimiento.guides.leak", { title: x.title, fragment: x.fragment, context: x.context ?? "" })}</li>)}</ul>;
  const forbiddenList = (l: ForbiddenHit[]) => <ul className="list-disc pl-5">{l.map((x) => <li key={`${x.caseId}-${x.phrase}`}>{t("conocimiento.guides.forbidden", { phrase: x.phrase, title: x.title })}</li>)}</ul>;

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("conocimiento.guides.intro")}</p>
      <Field label={t("conocimiento.guides.assistant")} htmlFor="g-assistant" className="max-w-xs">
        <Select value={assistant} onValueChange={(v) => setAssistant(v as GuideAssistant)}>
          <SelectTrigger id="g-assistant"><SelectValue /></SelectTrigger>
          <SelectContent>{GUIDE_ASSISTANTS.map((a) => <SelectItem key={a} value={a}>{t(`conocimiento.channel.${a}`)}</SelectItem>)}</SelectContent>
        </Select>
      </Field>

      <div className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-center gap-2">
          <Checkbox id="g-applied" checked={data.applied} disabled={busy || (!data.applied && !data.approved)} onCheckedChange={(v) => apply.mutate({ assistant, on: v === true })} />
          <Label htmlFor="g-applied">{t("conocimiento.guides.applyLabel")}</Label>
        </div>
        <p className="text-xs text-muted-foreground">{t(assistant === "voice" ? "conocimiento.guides.applyHintVoice" : "conocimiento.guides.applyHint")}</p>
        {data.applied && !data.inEffect && <Notice tone={assistant === "voice" ? "danger" : "warning"} title={t(assistant === "voice" ? "conocimiento.guides.applyBlockedVoice" : "conocimiento.guides.applyBlocked")} />}
      </div>

      <section className="space-y-3" aria-labelledby="g-draft-title">
        <h2 id="g-draft-title" className="text-base font-semibold text-foreground">{t("conocimiento.guides.draftTitle")}</h2>
        <Field label={t("conocimiento.guides.draftLabel")} htmlFor="g-draft" hint={t("conocimiento.guides.chars", { n: text.length, max: data.budget })} error={text.length > data.budget ? t("conocimiento.guides.overBudget") : null}>
          <Textarea id="g-draft" rows={14} value={text} placeholder={t("conocimiento.guides.draftEmpty")} onChange={(e) => setText(e.target.value)} />
        </Field>
        {stale && dirty && (
          <Notice tone="warning" title={t("conocimiento.guides.staleTitle")}>
            <Button type="button" variant="outline" onClick={() => discard(assistant)}>{t("conocimiento.guides.discard")}</Button>
          </Notice>
        )}
        {!!checks?.confidential.length && <Notice tone="danger" title={t("conocimiento.guides.leakTitle")}>{leakList(checks.confidential)}</Notice>}
        {!!checks?.forbidden.length && (
          <Notice tone="warning" title={t("conocimiento.guides.forbiddenTitle")}>
            {forbiddenList(checks.forbidden)}
            <div className="mt-2 flex items-center gap-2">
              <Checkbox id="g-accept" checked={accept} onCheckedChange={(v) => setAccept(v === true)} />
              <Label htmlFor="g-accept">{t("conocimiento.guides.forbiddenAccept")}</Label>
            </div>
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => void generateClick()}>{t("conocimiento.guides.generate")}</Button>
          <Button type="button" variant="outline" disabled={busy || !dirty} onClick={() => save.mutate({ assistant, content: text, expectedVersion: local?.base ?? version })}>{t("conocimiento.guides.save")}</Button>
          <Button type="button" disabled={busy || blocked} onClick={() => void approveClick()}>{t("conocimiento.guides.approve")}</Button>
          {dirty && <span className="text-xs text-muted-foreground">{t("conocimiento.guides.unsaved")}</span>}
        </div>
        <p className="text-xs text-muted-foreground">{t("conocimiento.guides.leakLimits")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <details className="rounded-lg border border-border p-3 text-sm">
            <summary className="cursor-pointer font-medium text-foreground">{t("conocimiento.guides.includedTitle", { n: data.sources.included.length })}</summary>
            <ul className="mt-2 list-disc pl-5 text-muted-foreground">{data.sources.included.map((e) => <li key={e.id} className="break-words">{e.title}</li>)}</ul>
          </details>
          {data.sources.omitted.length > 0 && (
            <div className="rounded-lg border border-border p-3 text-sm">
              <p className="font-medium text-foreground">{t("conocimiento.guides.omittedTitle", { n: data.sources.omitted.length })}</p>
              <ul className="mt-2 list-disc pl-5 text-muted-foreground">{data.sources.omitted.map((e) => <li key={e.id} className="break-words">{e.title} · {t(`conocimiento.guides.omitted.${e.reason}`)}</li>)}</ul>
            </div>
          )}
        </div>
      </section>

      <section className="space-y-3" aria-labelledby="g-approved-title">
        <h2 id="g-approved-title" className="text-base font-semibold text-foreground">{t("conocimiento.guides.approvedTitle")}</h2>
        {!data.approved ? <p className="text-sm text-muted-foreground">{t("conocimiento.guides.approvedNone")}</p> : (
          <>
            {!!data.approved.checks.confidential.length && <Notice tone="danger" title={t("conocimiento.guides.approvedLeak")}>{leakList(data.approved.checks.confidential)}</Notice>}
            <p className="whitespace-pre-wrap break-words rounded-lg border border-border p-3 text-sm text-foreground">{data.approved.content}</p>
            <h3 className="text-sm font-medium text-foreground">{t("conocimiento.guides.historyTitle")}</h3>
            <ol className="space-y-2">
              {data.history.map((v) => (
                <li key={v.version} className="rounded-lg border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-foreground">{t("conocimiento.guides.version", { n: v.version, date: dateTime(v.createdAt) })}{v.changedBy != null ? ` · ${t("conocimiento.versions.by", { id: v.changedBy })}` : ""}</span>
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void restoreClick(v.version)}>{t("conocimiento.guides.restore")}</Button>
                  </div>
                  <details className="mt-1"><summary className="cursor-pointer text-muted-foreground">{t("conocimiento.guides.draftLabel")}</summary><p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{v.content}</p></details>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>

      <Cases />

      <EvaluationSection assistant={assistant} approvedVersion={data.approved?.content ? data.approved.version : null} draftVersion={saved ? version : null} />
    </div>
  );
}

interface CaseForm { id: number | null; title: string; customerSays: string; expected: string; mustNotSay: string; assistants: GuideAssistant[] }
const EMPTY: CaseForm = { id: null, title: "", customerSays: "", expected: "", mustNotSay: "", assistants: [] };

function Cases() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [form, setForm] = useState<CaseForm | null>(null);
  const q = trpc.knowledge.guide.cases.useQuery();
  const done = (key: string) => () => { void utils.knowledge.guide.invalidate(); toast.success(t(key)); setForm(null); };
  const save = trpc.knowledge.guide.saveCase.useMutation({ onSuccess: done("conocimiento.guides.caseSaved"), onError: (e) => toastError(e) });
  const remove = trpc.knowledge.guide.removeCase.useMutation({ onSuccess: done("conocimiento.guides.caseDeleted"), onError: (e) => toastError(e) });

  const edit = (c: TrainingCase) => setForm({ ...c, mustNotSay: c.mustNotSay.join("\n") });
  const del = async (c: TrainingCase) => {
    if (await confirmAction({ description: t("conocimiento.guides.caseDeleteConfirm", { title: c.title }), confirmLabel: t("conocimiento.guides.caseDelete"), destructive: true })) remove.mutate({ id: c.id });
  };
  const set = (patch: Partial<CaseForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const complete = !!form && !!form.title.trim() && !!form.customerSays.trim() && !!form.expected.trim();
  const who = (a: GuideAssistant[]) => (a.length ? a.map((x) => t(`conocimiento.channel.${x}`)).join(", ") : t("conocimiento.guides.caseAll"));

  return (
    <section className="space-y-3" aria-labelledby="g-cases-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="g-cases-title" className="text-base font-semibold text-foreground">{t("conocimiento.guides.casesTitle")}</h2>
        <Button type="button" variant="outline" onClick={() => setForm(EMPTY)}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.guides.caseAdd")}</Button>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("conocimiento.guides.casesHelp")}</p>
      {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? <p className="text-sm text-muted-foreground">{t("conocimiento.guides.casesEmpty")}</p> : (
        <ul className="space-y-2">
          {q.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-foreground">{c.title}</p>
                <p className="break-words text-muted-foreground">{t("conocimiento.guides.caseCustomer")}: {c.customerSays}</p>
                <p className="break-words text-muted-foreground">{t("conocimiento.guides.caseExpected")}: {c.expected}</p>
                {c.mustNotSay.length > 0 && <p className="break-words text-muted-foreground">{t("conocimiento.guides.caseMustNot")}: {c.mustNotSay.join(" · ")}</p>}
                <p className="text-xs text-muted-foreground">{who(c.assistants)}</p>
              </div>
              <div className="flex gap-1">
                <Button type="button" variant="ghost" size="sm" aria-label={`${t("conocimiento.guides.caseEdit")}: ${c.title}`} onClick={() => edit(c)}><Pencil className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" size="sm" aria-label={`${t("conocimiento.guides.caseDelete")}: ${c.title}`} onClick={() => void del(c)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!form} onOpenChange={(o) => !o && !save.isPending && setForm(null)}>
        <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-0 p-0">
          <DialogHeader className="border-b border-border p-5">
            <DialogTitle>{t(form?.id ? "conocimiento.guides.caseEdit" : "conocimiento.guides.caseAdd")}</DialogTitle>
            <DialogDescription>{t("conocimiento.guides.casesHelp")}</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <Field label={t("conocimiento.guides.caseTitle")} htmlFor="c-title"><Input id="c-title" value={form.title} maxLength={CASE_LIMITS.titleMax} onChange={(e) => set({ title: e.target.value })} /></Field>
              <Field label={t("conocimiento.guides.caseCustomer")} htmlFor="c-says"><Textarea id="c-says" rows={2} value={form.customerSays} maxLength={CASE_LIMITS.customerMax} onChange={(e) => set({ customerSays: e.target.value })} /></Field>
              <Field label={t("conocimiento.guides.caseExpected")} htmlFor="c-expected"><Textarea id="c-expected" rows={4} value={form.expected} maxLength={CASE_LIMITS.expectedMax} onChange={(e) => set({ expected: e.target.value })} /></Field>
              <Field label={t("conocimiento.guides.caseMustNot")} htmlFor="c-not" hint={t("conocimiento.guides.caseMustNotHint")}><Textarea id="c-not" rows={3} value={form.mustNotSay} onChange={(e) => set({ mustNotSay: e.target.value })} /></Field>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-foreground">{t("conocimiento.guides.caseAssistants")}</legend>
                <div className="flex flex-wrap gap-4">
                  {GUIDE_ASSISTANTS.map((a) => (
                    <div key={a} className="flex items-center gap-2">
                      <Checkbox id={`c-a-${a}`} checked={form.assistants.includes(a)} onCheckedChange={() => set({ assistants: form.assistants.includes(a) ? form.assistants.filter((x) => x !== a) : [...form.assistants, a] })} />
                      <Label htmlFor={`c-a-${a}`}>{t(`conocimiento.channel.${a}`)}</Label>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{t("conocimiento.guides.caseAssistantsHint")}</p>
              </fieldset>
            </div>
          )}
          <DialogFooter className="border-t border-border p-4">
            <Button type="button" variant="outline" onClick={() => setForm(null)} disabled={save.isPending}>{t("conocimiento.common.cancel")}</Button>
            <Button type="button" disabled={!complete || save.isPending} onClick={() => form && save.mutate({ ...form, mustNotSay: form.mustNotSay.split("\n").map((p) => p.trim()).filter(Boolean) })}>{t("conocimiento.common.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
