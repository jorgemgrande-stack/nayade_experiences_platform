/**
 * Elephant Voice · «Un número para el agente de voz». El cliente elige un número que ya tenga (o va a «Mis números» a
 * solicitar uno nuevo), lo asigna a su agente y define a quién pasar una conversación que necesita atención humana. El agente, su
 * configuración y su conocimiento siguen en «Llamadas IA». Zadarma pone la numeración y el transporte de llamadas.
 * El recorrido (número, entrante, saliente, transferencia) distingue lo probado con respuestas simuladas de lo que solo un
 * piloto real con audio SIP puede confirmar.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Loader2, PhoneCall } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastError } from "@/components/admin/PanelStates";
import { useI18n } from "@/i18n/I18nProvider";
import { NUMBERS_PATH, TELEPHONY_SETUP_PATH, eligibleFor, reusableNumbers } from "@shared/zadarma";
import { numberConflicts } from "@shared/zadarmaProcess";
import { SipCredentialsCard } from "./SipCredentialsCard";
import { Field, NumberStatusBadge, Section, SimulatedBanner, selectClass } from "./telefoniaUi";

export function VoiceNumberCard({ assistantName, vapiMissing }: { assistantName?: string | null; vapiMissing?: string[] }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const assigned = q.data?.numbers.find((n) => n.assignments.some((a) => a.module === "voice")) ?? null;
  const plan = trpc.zadarma.voicePlan.useQuery({ numberId: assigned?.id ?? 1, assistantId: null }, { enabled: !!assigned, retry: false });
  const cfg = trpc.zadarma.pbx.useQuery(undefined, { retry: false, enabled: q.isSuccess && !!q.data.access.pbx.allowed });
  const calls = trpc.zadarma.calls.useQuery({ limit: 5 }, { retry: false, enabled: q.isSuccess && !!q.data.access.pbx.allowed }); // el historial es de la centralita: Reception AI sola no lo consulta (evita un 403)
  const [pick, setPick] = useState("");
  const [dest, setDest] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const sip = trpc.zadarma.sipStatus.useQuery(undefined, { retry: false, enabled: q.isSuccess && !!q.data.access.voice.allowed });
  const checks = trpc.zadarma.voiceChecks.useQuery(undefined, { enabled: false, retry: false });
  const refresh = () => Promise.all([utils.zadarma.overview.invalidate(), utils.zadarma.voicePlan.invalidate()]);
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const unassign = trpc.zadarma.unassign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const saveT = trpc.zadarma.saveVoiceTransfer.useMutation({ onSuccess: () => { toast.success(t("telefoniaC.voice.saved")); void utils.zadarma.pbx.invalidate(); void utils.zadarma.voicePlan.invalidate(); }, onError: (e) => toastError(e) });
  if (q.isLoading || q.isError || !q.data || !q.data.access.voice.allowed) return null;
  const d = q.data;
  const sim = d.mode === "simulated";
  const ready = reusableNumbers("voice", d.numbers.filter((n) => !n.assignments.some((a) => a.module === "voice"))).ready;
  const transfer = dest ?? cfg.data?.config.voiceTransfer.destination ?? "";
  const realCalls = !sim && (calls.data?.length ?? 0) > 0;
  // Sin número propio: el agente atiende desde una extensión y la centralita conserva el suyo (no hay que contratar otro).
  const central = assigned ? null : d.numbers.find((n) => n.assignments.some((a) => a.module === "pbx")) ?? null;
  const sipSaved = !!sip.data?.configured;
  const viaExtension = !assigned && (sipSaved || !!central);
  const answers = !!assigned || (viaExtension && sipSaved);
  const selectable = ready.filter((n) => !numberConflicts([...n.assignments.map((a) => a.module), "voice"]).some((c) => c.severity === "blocking"));
  // Las llamadas del historial son de la centralita: sin número propio no prueban que el agente haya recibido ninguna.
  const realToAgent = realCalls && !viaExtension;
  const state = (okSim: boolean, missing = t("telefoniaC.voice.missingNumber")) => (okSim ? (sim ? t("telefoniaC.voice.stateSim") : realToAgent ? t("telefoniaC.voice.stateReal") : t("telefoniaC.voice.statePendingReal")) : missing);
  const missingRoute = viaExtension ? t("telefoniaC.voice.missingSip") : undefined;
  const rows: Array<[string, boolean, string?]> = [[t("telefoniaC.voice.rowNumber"), answers, missingRoute], [t("telefoniaC.voice.rowIncoming"), answers, missingRoute], [t("telefoniaC.voice.rowOutgoing"), answers, missingRoute], [t("telefoniaC.voice.rowTransfer"), answers && !!transfer, answers ? t("telefoniaC.voice.missingTransfer") : missingRoute]];
  const exts = cfg.data?.config.extensions ?? [];
  const alsoPbx = !!assigned?.assignments.some((a) => a.module === "pbx");
  // Qué queda para que el agente reciba llamadas de verdad: lo de esta pantalla, lo de Vapi y lo que solo confirma el piloto real
  const todo: Array<{ done: boolean; text: string }> = [
    { done: answers, text: t(viaExtension ? "telefoniaC.voice.todoExtension" : "telefoniaC.voice.todoNumber") },
    { done: answers && !!transfer, text: t("telefoniaC.voice.todoTransfer") },
    { done: !!vapiMissing && vapiMissing.length === 0, text: vapiMissing && vapiMissing.length ? t("telefoniaC.voice.todoVapiMissing", { item: `${vapiMissing[0].charAt(0).toLowerCase()}${vapiMissing[0].slice(1).replace(/\.$/, "")}` }) : t("telefoniaC.voice.todoVapi") },
    { done: false, text: t("telefoniaC.voice.todoSip") },
  ];
  return (
    <Section icon={<PhoneCall />} title={t("telefoniaC.voice.title")} help={t("telefoniaC.voice.help")}>
      <SimulatedBanner mode={d.mode} />
      {assigned ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
          <div><p className="text-base font-semibold text-foreground">{assigned.e164}</p><p className="text-sm text-muted-foreground">{assistantName ? t("telefoniaC.voice.agent", { name: assistantName }) : t("telefoniaC.voice.agentDefault")}</p></div>
          <div className="flex items-center gap-2"><NumberStatusBadge status={assigned.status} /><Button size="sm" variant="outline" onClick={() => unassign.mutate({ numberId: assigned.id, module: "voice" })} disabled={unassign.isPending}>{t("telefoniaC.voice.removeFromVoice")}</Button></div>
        </div>
      ) : (
        <div className="space-y-2">
          {viaExtension && (
            <div className="rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm" data-testid="voice-via-extension">
              <p className="font-medium text-foreground">{t("telefoniaC.voice.viaExtensionTitle")}</p>
              <p className="text-muted-foreground">{central ? t("telefoniaC.voice.viaExtensionText", { number: central.e164 }) : t("telefoniaC.voice.viaExtensionNoNumber")}</p>
            </div>
          )}
          {viaExtension && selectable.length === 0 ? null : ready.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[14rem] flex-1"><Field label={t("telefoniaC.voice.pickLabel")}><select className={selectClass} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">{t("telefoniaC.common.chooseNumber")}</option>{ready.map((n) => <option key={n.id} value={n.id} disabled={numberConflicts([...n.assignments.map((a) => a.module), "voice"]).some((c) => c.severity === "blocking")}>{n.e164} · {n.destination ?? ""}{n.assignments.some((a) => a.module === "pbx") ? t("telefoniaC.voice.usedByPbx") : ""}</option>)}</select></Field></div>
              <Button disabled={!pick || assign.isPending} onClick={() => assign.mutate({ numberId: Number(pick), module: "voice", target: assistantName ?? null })}>{assign.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaC.voice.assignToAgent")}</Button>
            </div>
          ) : <p className="text-sm text-muted-foreground">{t("telefoniaC.voice.noNumberYet")}</p>}
          <Button asChild variant="outline" size="sm"><Link href={NUMBERS_PATH}>{t("telefoniaC.common.viewMyNumbers")}</Link></Button>
          {!viaExtension && <Button asChild variant="ghost" size="sm"><Link href={TELEPHONY_SETUP_PATH}>{t("telefoniaC.voice.howToGetNumber")}</Link></Button>}
        </div>
      )}
      {assigned && eligibleFor("voice", assigned).ok === false && <p className="text-sm text-warning">{(eligibleFor("voice", assigned) as { reason: string }).reason}</p>}

      <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-foreground">{t("telefoniaC.voice.checksTitle")}</p>
          <Button variant="outline" size="sm" onClick={() => void checks.refetch()} disabled={checks.isFetching}>{checks.isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaC.common.checkNow")}</Button>
        </div>
        {checks.isError && <p role="alert" className="text-danger">{checks.error.message}</p>}
        {checks.data && (
          <>
            <ul className="space-y-1">{checks.data.checks.map((c) => <li key={c.label} className={c.ok ? "text-success" : "text-muted-foreground"}><span aria-hidden="true">{c.ok ? "✓ " : "○ "}</span><span className="sr-only">{c.ok ? t("telefoniaC.voice.checkOk") : t("telefoniaC.voice.checkPending")}</span>{c.label}{c.detail ? ` — ${c.detail}` : ""}</li>)}</ul>
            <p role="status" className="rounded-md bg-warning/10 p-2 text-foreground">{checks.data.realCalls.reason}</p>
          </>
        )}
      </div>
      {alsoPbx && <p className="rounded-md bg-muted p-2 text-sm text-muted-foreground">{t("telefoniaC.voice.alsoPbx")}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("telefoniaC.voice.transferLabel")} hint={t("telefoniaC.voice.transferHint")}>
          <Input value={transfer} onChange={(e) => setDest(e.target.value)} placeholder={t("telefoniaC.voice.transferPlaceholder")} maxLength={30} />
        </Field>
        <Field label={t("telefoniaC.voice.messageLabel")}><Input value={msg || cfg.data?.config.voiceTransfer.message || ""} onChange={(e) => setMsg(e.target.value)} maxLength={200} /></Field>
      </div>
      {exts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label={t("telefoniaC.voice.extensionsGroup")}>
          <span className="text-muted-foreground">{t("telefoniaC.voice.extensionsLabel")}</span>
          {exts.map((e) => <Button key={e.number} type="button" size="sm" variant={transfer === e.number ? "default" : "outline"} aria-pressed={transfer === e.number} onClick={() => setDest(e.number)}>{e.name} ({e.number})</Button>)}
        </div>
      )}
      <Button variant="outline" size="sm" onClick={() => saveT.mutate({ destination: transfer.trim() || null, message: (msg || cfg.data?.config.voiceTransfer.message || "").trim() || null })} disabled={saveT.isPending}>{t("telefoniaC.voice.saveDestination")}</Button>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">{t("telefoniaC.voice.journey")}</th><th>{t("telefoniaC.voice.stateCol")}</th></tr></thead>
          <tbody>{rows.map(([label, ok, missing]) => <tr key={label} className="border-b"><td className="py-1.5 font-medium">{label}</td><td className="text-muted-foreground">{state(ok, missing)}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="rounded-lg border border-border p-3">
        <p className="mb-1 text-sm font-medium text-foreground">{t("telefoniaC.voice.todoTitle")}</p>
        <ul className="space-y-1 text-sm">
          {todo.map((item) => <li key={item.text} className={item.done ? "text-success" : "text-muted-foreground"}><span aria-hidden="true">{item.done ? "✓ " : "○ "}</span><span className="sr-only">{item.done ? t("telefoniaC.common.donePrefix") : t("telefoniaC.common.pendingPrefix")}</span>{item.text}</li>)}
        </ul>
      </div>
      <SipCredentialsCard outsideSteps={plan.data?.plan.outsideSteps} />
      {plan.data && (
        <details className="rounded-lg border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">{t("telefoniaC.voice.planTitle")}</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {plan.data.plan.checks.map((c) => <li key={c.step}><span className="font-medium text-foreground">{c.step}</span> — {c.state === "documented" ? t("telefoniaC.voice.planDocumented") : t("telefoniaC.voice.planPending")}</li>)}
          </ul>
        </details>
      )}
      {(calls.data?.length ?? 0) > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-foreground">{t("telefoniaC.voice.lastCalls")}{sim ? t("telefoniaC.voice.lastCallsSim") : ""}</p>
          <ul className="space-y-1 text-sm text-muted-foreground">{calls.data!.map((c) => <li key={c.key}>{c.direction === "in" ? t("telefoniaC.voice.incoming") : t("telefoniaC.voice.outgoing")} · {c.from ?? "—"} → {c.to ?? c.did ?? "—"} · {c.missed ? t("telefoniaC.voice.missed") : t("telefoniaC.common.seconds", { n: c.durationSeconds ?? 0 })}</li>)}</ul>
        </div>
      )}
    </Section>
  );
}
