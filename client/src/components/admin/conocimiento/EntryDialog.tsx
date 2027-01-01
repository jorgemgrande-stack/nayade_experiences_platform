/** Alta y edición de una entrada de conocimiento. Diálogo con altura máxima y desplazamiento interior. */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { EXTERNAL_CHANNELS, KNOWLEDGE_KINDS, KNOWLEDGE_LEVELS, KNOWLEDGE_LIMITS, KNOWLEDGE_USES, TRAINING_TOPICS, channelModeOf, usageOf, type KnowledgeUse, type KnowledgeEntry, type KnowledgeKind, type KnowledgeLevel } from "../../../../../shared/knowledge";
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, Label, Notice, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "./ui";
import { emptyForm, msToDate, numericId, toPayload, toggleChannel, validateForm, type DraftForm, type FormError } from "./logic";

function fromEntry(e: KnowledgeEntry): DraftForm {
  return {
    usage: usageOf(e), kind: e.kind, title: e.title, question: e.question ?? "", answer: e.answer ?? "", content: e.content ?? "", category: e.category ?? "", lang: e.lang ?? "",
    tags: e.tags.join(", "), level: e.level ?? "none", channels: e.channels, channelMode: channelModeOf(e), url: e.url ?? "", validFrom: msToDate(e.validFrom), validUntil: msToDate(e.validUntil),
  };
}

export function EntryDialog({ open, onClose, entry, initialKind }: { open: boolean; onClose: () => void; entry: KnowledgeEntry | null; initialKind: KnowledgeKind }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [form, setForm] = useState<DraftForm>(() => emptyForm(initialKind));
  const [errors, setErrors] = useState<FormError[]>([]);
  useEffect(() => {
    if (open) { setForm(entry ? fromEntry(entry) : emptyForm(initialKind)); setErrors([]); }
  }, [open, entry, initialKind]);

  const done = () => { void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate(); toast.success(t("conocimiento.action.savedOk")); onClose(); };
  const create = trpc.knowledge.create.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const update = trpc.knowledge.update.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const busy = create.isPending || update.isPending;
  const set = <K extends keyof DraftForm>(k: K, v: DraftForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const err = (k: FormError) => (errors.includes(k) ? t(`conocimiento.form.err.${k}`) : null);
  const faq = form.kind === "faq";
  const usageReady = trpc.knowledge.usageReady.useQuery(undefined, { retry: false }).data === true;
  const training = form.usage === "training";
  const information = form.usage === "information";

  const submit = () => {
    const errs = validateForm(form);
    setErrors(errs);
    if (errs.length) return;
    const payload = toPayload(form);
    const id = entry ? numericId(entry) : null;
    if (entry && id != null) update.mutate({ ...payload, id });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b border-border p-5">
          <DialogTitle>{entry ? t("conocimiento.form.editTitle") : t("conocimiento.form.createTitle")}</DialogTitle>
          <DialogDescription>{t("conocimiento.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {usageReady && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium text-foreground">{t("conocimiento.use.title")}</legend>
              {KNOWLEDGE_USES.map((u) => (
                <label key={u} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                  <input type="radio" name="k-use" className="mt-1 accent-primary" checked={form.usage === u} onChange={() => setForm((f) => ({ ...f, usage: u as KnowledgeUse, category: (u === "training") === (f.usage === "training") ? f.category : "" }))} />
                  <span>
                    <span className="block font-medium text-foreground">{t(`conocimiento.use.${u}`)}</span>
                    <span className="block text-muted-foreground">{t(`conocimiento.use.${u}Help`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <Field label={t("conocimiento.form.kind")} htmlFor="k-kind">
            <Select value={form.kind} onValueChange={(v) => set("kind", v as KnowledgeKind)}>
              <SelectTrigger id="k-kind"><SelectValue /></SelectTrigger>
              <SelectContent>{KNOWLEDGE_KINDS.map((k) => <SelectItem key={k} value={k}>{t(`conocimiento.kind.${k}`)}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label={t("conocimiento.form.title")} htmlFor="k-title" hint={t("conocimiento.form.titleHint")} error={err("title")}>
            <Input id="k-title" value={form.title} maxLength={KNOWLEDGE_LIMITS.titleMax} onChange={(e) => set("title", e.target.value)} />
          </Field>
          {faq && (
            <Field label={t("conocimiento.form.question")} htmlFor="k-question" error={err("question")}>
              <Input id="k-question" value={form.question} maxLength={KNOWLEDGE_LIMITS.questionMax} onChange={(e) => set("question", e.target.value)} />
            </Field>
          )}
          <Field label={t("conocimiento.form.answer")} htmlFor="k-answer" error={err("answer") ?? err("answerTooLong") ?? (faq ? null : err("content"))}>
            <Textarea id="k-answer" rows={4} value={form.answer} onChange={(e) => set("answer", e.target.value)} />
          </Field>
          {!faq && (
            <Field label={t("conocimiento.form.content")} htmlFor="k-content" hint={t("conocimiento.form.contentHint")} error={err("contentTooLong")}>
              <Textarea id="k-content" rows={5} value={form.content} onChange={(e) => set("content", e.target.value)} />
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {training ? (
              <Field label={t("conocimiento.use.topic")} htmlFor="k-topic">
                <Select value={(TRAINING_TOPICS as readonly string[]).includes(form.category) ? form.category : ""} onValueChange={(v) => set("category", v)}>
                  <SelectTrigger id="k-topic"><SelectValue placeholder={t("conocimiento.use.topicPlaceholder")} /></SelectTrigger>
                  <SelectContent>{TRAINING_TOPICS.map((k) => <SelectItem key={k} value={k}>{t(`conocimiento.use.topics.${k}`)}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
            ) : (
              <Field label={t("conocimiento.form.category")} htmlFor="k-cat">
                <Input id="k-cat" value={form.category} maxLength={80} onChange={(e) => set("category", e.target.value)} />
              </Field>
            )}
            <Field label={t("conocimiento.form.lang")} htmlFor="k-lang">
              <Select value={form.lang || "any"} onValueChange={(v) => set("lang", v === "any" ? "" : v)}>
                <SelectTrigger id="k-lang"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">{t("conocimiento.form.langAny")}</SelectItem>
                  <SelectItem value="es">Español</SelectItem>
                  <SelectItem value="de">Deutsch</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field label={t("conocimiento.form.tags")} htmlFor="k-tags" hint={t("conocimiento.form.tagsHint")}>
            <Input id="k-tags" value={form.tags} onChange={(e) => set("tags", e.target.value)} />
          </Field>
          <Field label={t("conocimiento.form.url")} htmlFor="k-url" error={err("url")}>
            <Input id="k-url" inputMode="url" placeholder="https://" value={form.url} onChange={(e) => set("url", e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("conocimiento.form.validFrom")} htmlFor="k-from">
              <Input id="k-from" type="date" value={form.validFrom} onChange={(e) => set("validFrom", e.target.value)} />
            </Field>
            <Field label={t("conocimiento.form.validUntil")} htmlFor="k-until" error={err("dates")}>
              <Input id="k-until" type="date" value={form.validUntil} onChange={(e) => set("validUntil", e.target.value)} />
            </Field>
          </div>

          {training && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t("conocimiento.use.trainingChannels")}</p>
              <div className="flex flex-wrap gap-4">
                {EXTERNAL_CHANNELS.map((c) => (
                  <div key={c} className="flex items-center gap-2">
                    <Checkbox id={`k-tch-${c}`} checked={form.channels.includes(c)} onCheckedChange={() => set("channels", toggleChannel(form.channels, c))} />
                    <Label htmlFor={`k-tch-${c}`}>{t(`conocimiento.channel.${c}`)}</Label>
                  </div>
                ))}
              </div>
              <Notice tone="warning">{t("conocimiento.use.trainingNotice")}</Notice>
            </div>
          )}
          {form.usage === "confidential" && <Notice tone="warning">{t("conocimiento.use.confidentialNotice")}</Notice>}
          {information && <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium text-foreground">{t("conocimiento.form.levelTitle")}</legend>
            {(["none", ...KNOWLEDGE_LEVELS] as const).map((l) => (
              <label key={l} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                <input type="radio" name="k-level" className="mt-1 accent-primary" checked={form.level === l} onChange={() => set("level", l as KnowledgeLevel | "none")} />
                <span>
                  <span className="block font-medium text-foreground">{t(`conocimiento.level.${l}`)}</span>
                  <span className="block text-muted-foreground">{t(`conocimiento.level.${l}Help`)}</span>
                </span>
              </label>
            ))}
          </fieldset>}
          {information && form.level === "public" && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-foreground">{t("conocimiento.form.distTitle")}</legend>
              <p className="text-xs text-muted-foreground">{t("conocimiento.form.distHint")}</p>
              {(["unset", "selected", "none"] as const).map((m) => (
                <label key={m} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                  <input type="radio" name="k-dist" className="mt-1 accent-primary" checked={form.channelMode === m} onChange={() => set("channelMode", m)} />
                  <span>
                    <span className="block font-medium text-foreground">{t(`conocimiento.form.dist.${m}`)}</span>
                    <span className="block text-muted-foreground">{t(`conocimiento.form.dist.${m}Help`)}</span>
                  </span>
                </label>
              ))}
              {form.channelMode === "selected" && (
                <div className="flex flex-wrap gap-4 pl-1">
                  {EXTERNAL_CHANNELS.map((c) => (
                    <div key={c} className="flex items-center gap-2">
                      <Checkbox id={`k-dch-${c}`} checked={form.channels.includes(c)} onCheckedChange={() => set("channels", toggleChannel(form.channels, c))} />
                      <Label htmlFor={`k-dch-${c}`}>{t(`conocimiento.channel.${c}`)}</Label>
                    </div>
                  ))}
                </div>
              )}
              {form.channelMode === "selected" && form.channels.length === 0 && <Notice tone="warning">{t("conocimiento.form.channelsNone")}</Notice>}
              {form.channelMode === "none" && <Notice tone="warning">{t("conocimiento.form.distNoneNotice")}</Notice>}
            </fieldset>
          )}
          {information && form.level === "commercial" && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-foreground">{t("conocimiento.form.channelsTitle")}</p>
              <p className="text-xs text-muted-foreground">{t("conocimiento.form.channelsHint")}</p>
              <div className="flex flex-wrap gap-4">
                {EXTERNAL_CHANNELS.map((c) => (
                  <div key={c} className="flex items-center gap-2">
                    <Checkbox id={`k-ch-${c}`} checked={form.channels.includes(c)} onCheckedChange={() => set("channels", toggleChannel(form.channels, c))} />
                    <Label htmlFor={`k-ch-${c}`}>{t(`conocimiento.channel.${c}`)}</Label>
                  </div>
                ))}
              </div>
              {form.channels.length === 0 && <Notice tone="warning">{t("conocimiento.form.channelsNone")}</Notice>}
            </div>
          )}
        </div>
        <DialogFooter className="border-t border-border p-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t("conocimiento.common.cancel")}</Button>
          <Button type="button" onClick={submit} disabled={busy}>{busy ? t("conocimiento.form.saving") : t("conocimiento.common.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
