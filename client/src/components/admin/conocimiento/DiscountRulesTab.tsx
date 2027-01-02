/** Reglas comerciales confidenciales: reglas de descuento, modo de respuesta y prueba de una petición. */
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { parseDecimal } from "./logic";
import { toastError } from "@/lib/errorMessage";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { RULE_LIMITS, RULE_SCOPES, type DiscountMode, type DiscountRule, type RuleScope } from "../../../../../shared/commercialRules";
import {
  Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, Label, Notice, PanelError, PanelLoading,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "./ui";

interface RuleForm {
  id: number | null; version: number; name: string; scope: RuleScope; target: string;
  minQuantity: string; minAmount: string; maxPercent: string; autoPercent: string; active: boolean;
}
const EMPTY: RuleForm = { id: null, version: 0, name: "", scope: "all", target: "", minQuantity: "", minAmount: "", maxPercent: "", autoPercent: "0", active: true };

/** Lo guardado, tal como se volverá a leer. */
const written = (n: number | null) => (n == null ? "" : String(n).replace(".", ","));
const unreadableNumber = (s: string) => !!s.trim() && parseDecimal(s) == null;

export function DiscountRulesTab() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [form, setForm] = useState<RuleForm | null>(null);
  const q = trpc.knowledge.discounts.get.useQuery();
  const refresh = () => void utils.knowledge.discounts.get.invalidate();
  const onError = (e: Parameters<typeof toastError>[0]) => { toastError(e); refresh(); };
  const save = trpc.knowledge.discounts.save.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.discounts.saved")); setForm(null); }, onError });
  const remove = trpc.knowledge.discounts.remove.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.discounts.deleted")); }, onError });
  const setMode = trpc.knowledge.discounts.setMode.useMutation({ onSuccess: () => { refresh(); toast.success(t("conocimiento.discounts.saved")); }, onError });

  if (q.isLoading) return <PanelLoading />;
  if (q.isError) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.available) return <Notice tone="warning" title={t("conocimiento.discounts.unavailableTitle")}>{t("conocimiento.discounts.unavailable")}</Notice>;
  const data = q.data;

  const changeMode = async (mode: DiscountMode) => {
    if (mode === data.mode) return;
    if (mode === "decide" && !(await confirmAction({ description: t("conocimiento.discounts.modeConfirm"), confirmLabel: t("conocimiento.discounts.modeConfirmLabel") }))) return;
    setMode.mutate({ mode });
  };
  const edit = (r: DiscountRule) => setForm({
    id: r.id, version: r.version, name: r.name, scope: r.scope, target: r.target ?? "", active: r.active,
    minQuantity: written(r.minQuantity), minAmount: written(r.minAmount), maxPercent: written(r.maxPercent), autoPercent: written(r.autoPercent),
  });
  const del = async (r: { id: number; name: string }) => {
    if (await confirmAction({ description: t("conocimiento.discounts.deleteConfirm", { title: r.name }), confirmLabel: t("conocimiento.discounts.delete"), destructive: true })) remove.mutate({ id: r.id });
  };
  const set = (patch: Partial<RuleForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const complete = !!form && !!form.name.trim() && (form.scope === "all" || !!form.target.trim()) && parseDecimal(form.maxPercent) != null && parseDecimal(form.autoPercent) != null
    && [form.minQuantity, form.minAmount].every((v) => !v.trim() || parseDecimal(v) != null);
  const submit = () => form && save.mutate({
    id: form.id, expectedVersion: form.version, name: form.name, scope: form.scope, target: form.scope === "all" ? null : form.target, active: form.active,
    minQuantity: parseDecimal(form.minQuantity), minAmount: parseDecimal(form.minAmount), maxPercent: parseDecimal(form.maxPercent)!, autoPercent: parseDecimal(form.autoPercent)!,
  });
  const describe = (r: DiscountRule) => [
    r.scope === "all" ? t("conocimiento.discounts.scopes.all") : r.target,
    t("conocimiento.discounts.line", { max: r.maxPercent, auto: r.autoPercent }),
    r.minQuantity != null ? t("conocimiento.discounts.fromQuantity", { n: r.minQuantity }) : null,
    r.minAmount != null ? t("conocimiento.discounts.fromAmount", { n: r.minAmount }) : null,
    r.active ? null : t("conocimiento.discounts.inactive"),
  ].filter(Boolean).join(" · ");
  const numberField = (key: "minQuantity" | "minAmount" | "maxPercent" | "autoPercent", hint?: string) => (
    <Field label={t(`conocimiento.discounts.${key}`)} htmlFor={`d-${key}`} hint={hint} error={unreadableNumber(form?.[key] ?? "") ? t("conocimiento.discounts.badNumber") : null}>
      <Input id={`d-${key}`} inputMode="decimal" value={form?.[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );

  return (
    <div className="space-y-6">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("conocimiento.discounts.intro")}</p>
      <Notice title={t("conocimiento.discounts.notConnected")} />
      {data.unreadable.length > 0 && (
        <Notice tone="danger" title={t("conocimiento.discounts.unreadable", { n: data.unreadable.length })}>
          <ul className="space-y-1">
            {data.unreadable.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-words">{r.name}</span>
                <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={() => void del(r)}>{t("conocimiento.discounts.delete")}</Button>
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <fieldset className="space-y-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-medium text-foreground">{t("conocimiento.discounts.modeTitle")}</legend>
        {(["person", "decide"] as const).map((m) => (
          <label key={m} className="flex items-start gap-2 text-sm">
            <input type="radio" name="d-mode" className="mt-1" checked={data.mode === m} disabled={setMode.isPending} onChange={() => void changeMode(m)} />
            <span>
              <span className="font-medium text-foreground">{t(m === "person" ? "conocimiento.discounts.modePerson" : "conocimiento.discounts.modeDecide")}</span>
              <span className="block text-xs text-muted-foreground">{t(m === "person" ? "conocimiento.discounts.modePersonHelp" : "conocimiento.discounts.modeDecideHelp")}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <section className="space-y-3" aria-labelledby="d-rules-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="d-rules-title" className="text-base font-semibold text-foreground">{t("conocimiento.discounts.rulesTitle")}</h2>
          <Button type="button" variant="outline" onClick={() => setForm(EMPTY)}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("conocimiento.discounts.add")}</Button>
        </div>
        {!data.rules.length ? <p className="text-sm text-muted-foreground">{t("conocimiento.discounts.empty")}</p> : (
          <ul className="space-y-2">
            {data.rules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium text-foreground">{r.name}</p>
                  <p className="break-words text-muted-foreground">{describe(r)}</p>
                </div>
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="sm" aria-label={`${t("conocimiento.discounts.edit")}: ${r.name}`} onClick={() => edit(r)}><Pencil className="h-4 w-4" aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="sm" aria-label={`${t("conocimiento.discounts.delete")}: ${r.name}`} disabled={remove.isPending} onClick={() => void del(r)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <TestBox />

      <Dialog open={!!form} onOpenChange={(o) => !o && !save.isPending && setForm(null)}>
        <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-0 p-0">
          <DialogHeader className="border-b border-border p-5">
            <DialogTitle>{t(form?.id ? "conocimiento.discounts.edit" : "conocimiento.discounts.add")}</DialogTitle>
            <DialogDescription>{t("conocimiento.discounts.intro")}</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <Field label={t("conocimiento.discounts.name")} htmlFor="d-name"><Input id="d-name" value={form.name} maxLength={RULE_LIMITS.nameMax} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label={t("conocimiento.discounts.scope")} htmlFor="d-scope">
                <Select value={form.scope} onValueChange={(v) => set({ scope: v as RuleScope })}>
                  <SelectTrigger id="d-scope"><SelectValue /></SelectTrigger>
                  <SelectContent>{RULE_SCOPES.map((s) => <SelectItem key={s} value={s}>{t(`conocimiento.discounts.scopes.${s}`)}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {form.scope !== "all" && (
                <Field label={t("conocimiento.discounts.target")} htmlFor="d-target" hint={t("conocimiento.discounts.targetHint")}>
                  <Input id="d-target" value={form.target} maxLength={RULE_LIMITS.targetMax} onChange={(e) => set({ target: e.target.value })} />
                </Field>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                {numberField("maxPercent", t("conocimiento.discounts.maxHint"))}
                {numberField("autoPercent", t("conocimiento.discounts.autoHint"))}
                {numberField("minQuantity")}
                {numberField("minAmount")}
              </div>
              <div className="flex items-center gap-2">
                <Checkbox id="d-active" checked={form.active} onCheckedChange={(v) => set({ active: v === true })} />
                <Label htmlFor="d-active">{t("conocimiento.discounts.active")}</Label>
              </div>
            </div>
          )}
          <DialogFooter className="border-t border-border p-4">
            <Button type="button" variant="outline" onClick={() => setForm(null)} disabled={save.isPending}>{t("conocimiento.common.cancel")}</Button>
            <Button type="button" disabled={!complete || save.isPending} onClick={submit}>{t("conocimiento.common.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const NO_REQUEST = { percent: "", product: "", category: "", quantity: "", amount: "" };

function TestBox() {
  const { t, locale } = useI18n();
  const [req, setReq] = useState(NO_REQUEST);
  const test = trpc.knowledge.discounts.test.useMutation({ onError: (e) => toastError(e) });
  const percent = parseDecimal(req.percent);
  const numbers = ["percent", "quantity", "amount"] as const;
  // Un dato escrito a medias no se envía como «sin dato».
  const ready = percent != null && !numbers.some((k) => unreadableNumber(req[k]));
  const field = (key: keyof typeof NO_REQUEST, decimal = false) => (
    <Field label={t(`conocimiento.discounts.${key}`)} htmlFor={`t-${key}`} error={decimal && unreadableNumber(req[key]) ? t("conocimiento.discounts.badNumber") : null}>
      <Input id={`t-${key}`} inputMode={decimal ? "decimal" : "text"} value={req[key]} maxLength={200} onChange={(e) => { setReq((r) => ({ ...r, [key]: e.target.value })); test.reset(); }} />
    </Field>
  );
  const r = test.data;
  return (
    <section className="space-y-3" aria-labelledby="d-test-title">
      <h2 id="d-test-title" className="text-base font-semibold text-foreground">{t("conocimiento.discounts.testTitle")}</h2>
      <p className="text-sm text-muted-foreground">{t("conocimiento.discounts.testHelp")}</p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          test.mutate({ percent: percent!, product: req.product || null, category: req.category || null, quantity: parseDecimal(req.quantity), amount: parseDecimal(req.amount), lang: locale === "de" ? "de" : "es" });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          {field("percent", true)}{field("product")}{field("category")}{field("quantity", true)}{field("amount", true)}
        </div>
        <Button type="submit" disabled={!ready || test.isPending}>{t("conocimiento.discounts.run")}</Button>
      </form>
      {r && (
        <div className="grid gap-4 sm:grid-cols-2" role="status">
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="font-medium text-foreground">{t("conocimiento.discounts.heard")}</p>
            <p className="break-words text-foreground">{r.message}</p>
          </div>
          <div className="rounded-lg border border-border p-3 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">{t("conocimiento.discounts.why")}</p>
            <p>{t("conocimiento.discounts.rulesSay", { outcome: t(`conocimiento.discounts.outcome.${r.outcome}`) })}</p>
            <p>{t(`conocimiento.discounts.reason.${r.reason}`)}</p>
            {r.ruleName && <p className="break-words">{t("conocimiento.discounts.usedRule", { name: r.ruleName })}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
