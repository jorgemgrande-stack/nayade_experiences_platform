/** Conversaciones de evaluación: los casos (o una conversación escrita a mano) contra la guía aprobada o el borrador. */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { EVAL_LIMITS, type EvalCaseResult, type EvalOutcome, type EvalSource, type EvalTurn, type GuideAssistant } from "../../../../../shared/knowledgeGuide";
import { Button, Field, Notice, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "./ui";

/** `approvedVersion` y `draftVersion`: null si no hay. */
export function EvaluationSection({ assistant, approvedVersion, draftVersion }: { assistant: GuideAssistant; approvedVersion: number | null; draftVersion: number | null }) {
  const { t } = useI18n();
  const licensed = trpc.knowledge.guide.licensed.useQuery({ assistant });
  const hasApproved = approvedVersion != null;
  const hasDraft = draftVersion != null;
  const [source, setSource] = useState<EvalSource>("approved");
  // Sin guía aprobada solo queda probar el borrador
  const current: EvalSource = source === "approved" && !hasApproved && hasDraft ? "draft" : source;
  const ready = current === "approved" ? hasApproved : hasDraft;
  return (
    <section className="space-y-3" aria-labelledby="g-eval-title">
      <h2 id="g-eval-title" className="text-base font-semibold text-foreground">{t("conocimiento.guides.eval.title")}</h2>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("conocimiento.guides.eval.help", { cases: EVAL_LIMITS.casesPerRun })}</p>
      {licensed.data === false && <Notice tone="warning" title={t("conocimiento.guides.eval.demoTitle")}>{t("conocimiento.guides.eval.demo", { product: t(`conocimiento.channel.${assistant}`) })}</Notice>}
      {assistant === "voice" && <Notice tone="warning" title={t("conocimiento.guides.eval.voiceNote")} />}
      <Field label={t("conocimiento.guides.eval.source")} htmlFor="e-source" className="max-w-xs">
        <Select value={current} onValueChange={(v) => setSource(v as EvalSource)}>
          <SelectTrigger id="e-source"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="approved" disabled={!hasApproved}>{t("conocimiento.guides.eval.approved")}</SelectItem>
            <SelectItem value="draft" disabled={!hasDraft}>{t("conocimiento.guides.eval.draft")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {!ready ? <p className="text-sm text-muted-foreground">{t("conocimiento.guides.eval.noGuide")}</p> : (
        // Otro asistente, otra guía u otra versión: lo probado antes deja de valer y se descarta
        <Runner key={`${assistant}:${current}:${current === "approved" ? approvedVersion : draftVersion}`} assistant={assistant} source={current} />
      )}
    </section>
  );
}

function Runner({ assistant, source }: { assistant: GuideAssistant; source: EvalSource }) {
  const { t } = useI18n();
  const cases = trpc.knowledge.guide.cases.useQuery();
  const evaluate = trpc.knowledge.guide.evaluate.useMutation();
  const converse = trpc.knowledge.guide.converse.useMutation();
  const [results, setResults] = useState<EvalCaseResult[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [turns, setTurns] = useState<EvalTurn[]>([]);
  const [last, setLast] = useState<EvalOutcome | null>(null);
  const [text, setText] = useState("");
  const busy = evaluate.isPending || converse.isPending;
  const mine = (cases.data ?? []).filter((c) => !c.assistants.length || c.assistants.includes(assistant));
  const customerTurns = turns.filter((x) => x.role === "customer").length;

  const run = (o: { caseId?: number; offset?: number }) =>
    evaluate.mutate({ assistant, source, ...o }, {
      onSuccess: (r) => {
        // Cada caso una sola vez: lo recién probado sustituye a lo anterior
        setResults((old) => {
          const fresh = new Set(r.results.map((x) => x.caseId));
          const kept = old.filter((x) => !fresh.has(x.caseId));
          if (o.caseId != null) return [...r.results, ...kept];
          return o.offset ? [...kept, ...r.results] : r.results;
        });
        if (o.caseId == null) setNext(r.nextOffset);
      },
      onError: (e) => toastError(e),
    });

  const send = () => {
    const sent: EvalTurn[] = [...turns, { role: "customer", text: text.trim() }];
    converse.mutate({ assistant, source, turns: sent }, {
      onSuccess: (r) => {
        setLast(r);
        // Sin respuesta no hay turno: el texto se queda para volver a intentarlo
        if (!r.reply) return;
        setTurns([...sent, { role: "assistant", text: r.reply }]);
        setText("");
      },
      onError: (e) => toastError(e),
    });
  };

  return (
    <div className="space-y-4">
      {!mine.length ? <p className="text-sm text-muted-foreground">{t("conocimiento.guides.eval.noCases")}</p> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" disabled={busy} onClick={() => run({})}>{t("conocimiento.guides.eval.runAll", { n: Math.min(mine.length, EVAL_LIMITS.casesPerRun) })}</Button>
            {next != null && <Button type="button" variant="outline" disabled={busy} onClick={() => run({ offset: next })}>{t("conocimiento.guides.eval.runNext", { n: mine.length - next })}</Button>}
            {evaluate.isPending && <span role="status" className="text-xs text-muted-foreground">{t("conocimiento.guides.eval.running")}</span>}
          </div>
          <ul className="flex flex-wrap gap-2">
            {mine.map((c) => <li key={c.id}><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run({ caseId: c.id })}>{t("conocimiento.guides.eval.runOne", { title: c.title })}</Button></li>)}
          </ul>
        </>
      )}
      <ul className="space-y-2" aria-live="polite">
        {results.map((r) => (
          <li key={r.caseId} className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <p className="break-words font-medium text-foreground">{r.title}</p>
            <p className="break-words text-muted-foreground">{t("conocimiento.guides.caseCustomer")}: {r.customerSays}</p>
            <Outcome outcome={r} />
            <p className="whitespace-pre-wrap break-words text-muted-foreground">{t("conocimiento.guides.caseExpected")}: {r.expected}</p>
          </li>
        ))}
      </ul>

      <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
        <h3 className="font-medium text-foreground">{t("conocimiento.guides.eval.chatTitle")}</h3>
        <ol className="space-y-1" aria-live="polite">
          {turns.map((x, i) => <li key={i} className="whitespace-pre-wrap break-words text-foreground"><span className="text-muted-foreground">{t(`conocimiento.guides.eval.${x.role}`)}: </span>{x.text}</li>)}
        </ol>
        {last && <Outcome outcome={last} hideReply={!!last.reply} />}
        {customerTurns >= EVAL_LIMITS.customerTurns ? <p className="text-muted-foreground">{t("conocimiento.guides.eval.chatFull")}</p> : (
          <Field label={t("conocimiento.guides.caseCustomer")} htmlFor="e-text">
            <Textarea id="e-text" rows={2} value={text} maxLength={EVAL_LIMITS.customerChars} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy || !text.trim() || customerTurns >= EVAL_LIMITS.customerTurns} onClick={send}>{t("conocimiento.guides.eval.send")}</Button>
          <Button type="button" variant="outline" disabled={busy || (!turns.length && !last)} onClick={() => { setTurns([]); setLast(null); setText(""); }}>{t("conocimiento.guides.eval.restart")}</Button>
        </div>
      </div>
    </div>
  );
}

/** Respuesta y comprobaciones automáticas. Que no salten no significa que sea buena: eso lo decide la persona. */
function Outcome({ outcome: o, hideReply }: { outcome: EvalOutcome; hideReply?: boolean }) {
  const { t } = useI18n();
  const problem = o.status !== "answered" && o.status !== "handoff";
  return (
    <div className="space-y-2">
      {o.status !== "answered" && (
        <Notice tone={problem ? "warning" : "info"} title={t(`conocimiento.guides.eval.status.${o.status}`)}>
          {o.refused.length > 0 && t("conocimiento.guides.eval.refused", { kinds: o.refused.map((k) => t(`conocimiento.guides.eval.kind.${k}`)).join(", ") })}
        </Notice>
      )}
      {o.reply && !hideReply && <p className="whitespace-pre-wrap break-words rounded-lg border border-border p-2 text-foreground">{o.reply}</p>}
      {o.reply && !o.guideApplied && <p className="text-xs text-muted-foreground">{t("conocimiento.guides.eval.guideNotUsed")}</p>}
      {o.leaks.length > 0 && (
        <Notice tone="danger" title={t("conocimiento.guides.eval.leakTitle")}>
          <ul className="list-disc pl-5">{o.leaks.map((l) => <li key={`${l.entryId}-${l.kind}`}>{t("conocimiento.guides.leak", { title: l.title, fragment: l.fragment })}</li>)}</ul>
        </Notice>
      )}
      {o.forbidden.length > 0 && (
        <Notice tone="warning" title={t("conocimiento.guides.eval.forbiddenTitle")}>
          <ul className="list-disc pl-5">{o.forbidden.map((f) => <li key={`${f.caseId}-${f.phrase}`}>{t("conocimiento.guides.forbidden", { phrase: f.phrase, title: f.title })}</li>)}</ul>
        </Notice>
      )}
      {o.reply && !o.leaks.length && !o.forbidden.length && <p className="text-xs text-muted-foreground">{t("conocimiento.guides.eval.checksPassed")}</p>}
    </div>
  );
}
