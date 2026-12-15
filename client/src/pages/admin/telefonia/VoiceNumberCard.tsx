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
import { NUMBERS_PATH, TELEPHONY_SETUP_PATH, eligibleFor, reusableNumbers } from "@shared/zadarma";
import { numberConflicts } from "@shared/zadarmaProcess";
import { Field, NumberStatusBadge, Section, SimulatedBanner, selectClass } from "./telefoniaUi";

export function VoiceNumberCard({ assistantName, vapiMissing }: { assistantName?: string | null; vapiMissing?: string[] }) {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const assigned = q.data?.numbers.find((n) => n.assignments.some((a) => a.module === "voice")) ?? null;
  const plan = trpc.zadarma.voicePlan.useQuery({ numberId: assigned?.id ?? 1, assistantId: null }, { enabled: !!assigned, retry: false });
  const cfg = trpc.zadarma.pbx.useQuery(undefined, { retry: false, enabled: q.isSuccess && !!q.data.access.pbx.allowed });
  const calls = trpc.zadarma.calls.useQuery({ limit: 5 }, { retry: false, enabled: q.isSuccess });
  const [pick, setPick] = useState("");
  const [dest, setDest] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const checks = trpc.zadarma.voiceChecks.useQuery(undefined, { enabled: false, retry: false });
  const refresh = () => Promise.all([utils.zadarma.overview.invalidate(), utils.zadarma.voicePlan.invalidate()]);
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const unassign = trpc.zadarma.unassign.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const saveT = trpc.zadarma.saveVoiceTransfer.useMutation({ onSuccess: () => { toast.success("Destino guardado"); void utils.zadarma.pbx.invalidate(); void utils.zadarma.voicePlan.invalidate(); }, onError: (e) => toastError(e) });
  if (q.isLoading || q.isError || !q.data || !q.data.access.voice.allowed) return null;
  const d = q.data;
  const sim = d.mode === "simulated";
  const ready = reusableNumbers("voice", d.numbers.filter((n) => !n.assignments.some((a) => a.module === "voice"))).ready;
  const transfer = dest ?? cfg.data?.config.voiceTransfer.destination ?? "";
  const realCalls = !sim && (calls.data?.length ?? 0) > 0;
  const state = (okSim: boolean, missing = "Falta asignar un número") => (okSim ? (sim ? "Solo simulado (ninguna llamada real); audio SIP real pendiente de piloto" : realCalls ? "Con llamadas reales registradas" : "Pendiente de validación real") : missing);
  const rows: Array<[string, boolean, string?]> = [["Número asignado a tu agente", !!assigned], ["Llamada entrante", !!assigned], ["Llamada saliente", !!assigned], ["Transferencia a una persona", !!assigned && !!transfer, assigned ? "Falta elegir a quién pasar la conversación" : undefined]];
  const exts = cfg.data?.config.extensions ?? [];
  const alsoPbx = !!assigned?.assignments.some((a) => a.module === "pbx");
  // Qué queda para que el agente reciba llamadas de verdad: lo de esta pantalla, lo de Vapi y lo que solo confirma el piloto real
  const todo: Array<{ done: boolean; text: string }> = [
    { done: !!assigned, text: "Número de Zadarma asignado al agente" },
    { done: !!assigned && !!transfer, text: "Destino humano para las transferencias (una extensión o un teléfono)" },
    { done: !!vapiMissing && vapiMissing.length === 0, text: vapiMissing && vapiMissing.length ? `Cuenta de Vapi conectada (arriba, «Puesta en marcha»): falta ${vapiMissing[0].charAt(0).toLowerCase()}${vapiMissing[0].slice(1).replace(/\.$/, "")}` : "Cuenta de Vapi conectada (arriba, «Puesta en marcha»)" },
    { done: false, text: "Enlace SIP entre Zadarma y Vapi con audio real: solo lo confirma el piloto con la cuenta de Zadarma habilitada" },
  ];
  return (
    <Section icon={<PhoneCall />} title="Un número para tu agente de voz" help="Elige un número de tu empresa para que el agente atienda las llamadas. Zadarma pone el número y el transporte de la llamada; el agente se sigue gestionando en esta misma pantalla.">
      <SimulatedBanner mode={d.mode} />
      {assigned ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
          <div><p className="text-base font-semibold text-foreground">{assigned.e164}</p><p className="text-sm text-muted-foreground">{assistantName ? `Agente: ${assistantName}` : "Agente de Llamadas IA"}</p></div>
          <div className="flex items-center gap-2"><NumberStatusBadge status={assigned.status} /><Button size="sm" variant="outline" onClick={() => unassign.mutate({ numberId: assigned.id, module: "voice" })} disabled={unassign.isPending}>Quitar de Voice</Button></div>
        </div>
      ) : (
        <div className="space-y-2">
          {ready.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[14rem] flex-1"><Field label="Números de tu empresa que pueden recibir llamadas"><select className={selectClass} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Elige un número…</option>{ready.map((n) => <option key={n.id} value={n.id} disabled={numberConflicts([...n.assignments.map((a) => a.module), "voice"]).some((c) => c.severity === "blocking")}>{n.e164} · {n.destination ?? ""}{n.assignments.some((a) => a.module === "pbx") ? " · usado por la centralita" : ""}</option>)}</select></Field></div>
              <Button disabled={!pick || assign.isPending} onClick={() => assign.mutate({ numberId: Number(pick), module: "voice", target: assistantName ?? null })}>{assign.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Asignar a mi agente</Button>
            </div>
          ) : <p className="text-sm text-muted-foreground">Aún no tienes un número que pueda recibir llamadas.</p>}
          <Button asChild variant="outline" size="sm"><Link href={NUMBERS_PATH}>Ver mis números</Link></Button>
          <Button asChild variant="ghost" size="sm"><Link href={TELEPHONY_SETUP_PATH}>Cómo conseguir un número (asistente de telefonía)</Link></Button>
        </div>
      )}
      {assigned && eligibleFor("voice", assigned).ok === false && <p className="text-sm text-warning">{(eligibleFor("voice", assigned) as { reason: string }).reason}</p>}

      <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-foreground">Comprobación de conexión y transferencia</p>
          <Button variant="outline" size="sm" onClick={() => void checks.refetch()} disabled={checks.isFetching}>{checks.isFetching && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Comprobar ahora</Button>
        </div>
        {checks.isError && <p role="alert" className="text-danger">{checks.error.message}</p>}
        {checks.data && (
          <>
            <ul className="space-y-1">{checks.data.checks.map((c) => <li key={c.label} className={c.ok ? "text-success" : "text-muted-foreground"}><span aria-hidden="true">{c.ok ? "✓ " : "○ "}</span><span className="sr-only">{c.ok ? "Correcto: " : "Pendiente: "}</span>{c.label}{c.detail ? ` — ${c.detail}` : ""}</li>)}</ul>
            <p role="status" className="rounded-md bg-warning/10 p-2 text-foreground">{checks.data.realCalls.reason}</p>
          </>
        )}
      </div>
      {alsoPbx && <p className="rounded-md bg-muted p-2 text-sm text-muted-foreground">Este número también atiende a la Centralita. Una llamada entrante la dirige un solo destino a la vez; cómo se reparte entre el agente y la centralita con Zadarma real lo confirma el piloto.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Pasar a una persona" hint="Extensión de tu centralita o teléfono con prefijo (+34…).">
          <Input value={transfer} onChange={(e) => setDest(e.target.value)} placeholder="101 o +34600111222" maxLength={30} />
        </Field>
        <Field label="Frase antes de transferir (opcional)"><Input value={msg || cfg.data?.config.voiceTransfer.message || ""} onChange={(e) => setMsg(e.target.value)} maxLength={200} /></Field>
      </div>
      {exts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Extensiones de tu centralita">
          <span className="text-muted-foreground">Extensiones de tu centralita:</span>
          {exts.map((e) => <Button key={e.number} type="button" size="sm" variant={transfer === e.number ? "default" : "outline"} aria-pressed={transfer === e.number} onClick={() => setDest(e.number)}>{e.name} ({e.number})</Button>)}
        </div>
      )}
      <Button variant="outline" size="sm" onClick={() => saveT.mutate({ destination: transfer.trim() || null, message: (msg || cfg.data?.config.voiceTransfer.message || "").trim() || null })} disabled={saveT.isPending}>Guardar destino</Button>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">Recorrido</th><th>Estado</th></tr></thead>
          <tbody>{rows.map(([label, ok, missing]) => <tr key={label} className="border-b"><td className="py-1.5 font-medium">{label}</td><td className="text-muted-foreground">{state(ok, missing)}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="rounded-lg border border-border p-3">
        <p className="mb-1 text-sm font-medium text-foreground">Qué queda para recibir llamadas</p>
        <ul className="space-y-1 text-sm">
          {todo.map((t) => <li key={t.text} className={t.done ? "text-success" : "text-muted-foreground"}><span aria-hidden="true">{t.done ? "✓ " : "○ "}</span><span className="sr-only">{t.done ? "Hecho: " : "Pendiente: "}</span>{t.text}</li>)}
        </ul>
      </div>
      {plan.data && (
        <details className="rounded-lg border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Cómo se conecta con el motor de voz</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {plan.data.plan.checks.map((c) => <li key={c.step}><span className="font-medium text-foreground">{c.step}</span> — {c.state === "documented" ? "documentado por Zadarma" : "pendiente de validar en el piloto"}</li>)}
          </ul>
        </details>
      )}
      {(calls.data?.length ?? 0) > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-foreground">Últimas llamadas{sim ? " (avisos de prueba, no son llamadas reales)" : ""}</p>
          <ul className="space-y-1 text-sm text-muted-foreground">{calls.data!.map((c) => <li key={c.key}>{c.direction === "in" ? "Entrante" : "Saliente"} · {c.from ?? "—"} → {c.to ?? c.did ?? "—"} · {c.missed ? "perdida" : `${c.durationSeconds ?? 0} s`}</li>)}</ul>
        </div>
      )}
    </Section>
  );
}
