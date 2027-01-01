/**
 * «Recepción de llamadas telefónicas» (Elephant Reception AI; el nombre del asistente lo da la empresa): destino SIP propio en la cuenta de Vapi + interruptor reversible. La centralita (extensiones,
 * timbrado de 20 s, desvío) la gestiona Elephant Phone; aquí solo se ve el estado real y se enciende o apaga a Elea sin
 * desconectar Vapi ni borrar nada.
 */
import { Link } from "wouter";
import { useState } from "react";
import { toast } from "sonner";
import { PhoneIncoming } from "lucide-react";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { FormSection } from "../accounting/shared/EconomyUi";
import { errMsg } from "./VoiceSetupParts";
import { VOICE_CALLS_PATH } from "@shared/voiceSetup";

export function VoiceElaPhone({ ready }: { ready: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const q = trpc.voiceSetup.eleaOverview.useQuery(undefined, { enabled: ready, refetchInterval: 30_000, retry: false });
  const pend = trpc.voiceSetup.unreconciled.useQuery(undefined, { enabled: ready, refetchInterval: 60_000, retry: false });
  const link = trpc.voiceSetup.confirmLink.useMutation();
  const provision = trpc.voiceSetup.eleaPhoneProvision.useMutation();
  const setOn = trpc.voiceSetup.eleaPhoneSet.useMutation();
  const apply = trpc.voiceSetup.eleaApply.useMutation();
  const phone = trpc.zadarma.overview.useQuery(undefined, { enabled: ready, retry: false });
  const transfer = trpc.voiceSetup.voiceTransfer.useQuery(undefined, { enabled: ready, retry: false });
  const [choice, setChoice] = useState<string | null>(null);
  if (!ready) return null;
  const s = q.data;
  const name = s?.assistantName || t("voiceSetup.phone.defaultName");
  const dt = "min-w-0";
  const dtCls = "text-xs text-muted-foreground";
  const fmt = (iso: string | null | undefined) => (iso ? f.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
  const refresh = () => q.refetch();
  async function create() {
    if (!(await confirmAction({ description: t("voiceSetup.phone.createConfirm", { name }) }))) return;
    try { await provision.mutateAsync({ confirm: true }); toast.success(t("voiceSetup.phone.createOk", { name })); refresh(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  async function update() {
    if (!(await confirmAction({ description: t("voiceSetup.phone.updateConfirm", { name }) }))) return;
    try { await apply.mutateAsync({ confirm: true, ...(choice === null ? {} : { voiceTransfer: choice === "off" ? false : choice === "number" ? true : choice }) }); toast.success(t("voiceSetup.phone.updateOk", { name })); refresh(); transfer.refetch(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  async function toggle(enabled: boolean, use?: "native") {
    if (!(await confirmAction({ description: t(enabled ? "voiceSetup.phone.onConfirm" : "voiceSetup.phone.offConfirm", { name }), destructive: !enabled }))) return;
    try { await setOn.mutateAsync({ enabled, ...(use ? { use } : {}) }); toast.success(t(enabled ? "voiceSetup.phone.onOk" : "voiceSetup.phone.offOk", { name })); refresh(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  async function reconcile(vapiCallId: string, pbxCallId: string) {
    if (!(await confirmAction({ description: t("voiceSetup.phone.reconcileConfirm") }))) return;
    try { await link.mutateAsync({ vapiCallId, pbxCallId }); toast.success(t("voiceSetup.phone.reconcileOk")); pend.refetch(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  const yn = (v: boolean | undefined) => (v ? t("voiceSetup.phone.yes") : t("voiceSetup.phone.no"));
  const state = !s ? "—" : !s.provisioned ? t("voiceSetup.phone.stateNone") : s.enabled ? (s.phoneTested ? t("voiceSetup.phone.stateOn") : t("voiceSetup.phone.stateOnUntested")) : t("voiceSetup.phone.stateOff");
  return (
    <FormSection title={t("voiceSetup.phone.title")} description={t("voiceSetup.phone.help", { name, seconds: s?.ringSeconds ?? 20 })}>
      {q.isError && <p role="alert" className="text-sm text-danger">{errMsg(q.error, t("voiceSetup.phone.error"))}</p>}
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.configured")}</dt><dd>{yn(s?.configured)}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.available")}</dt><dd>{yn(s?.available)}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.serving")}</dt><dd>{yn(s?.servingPublic)}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.tested")}</dt><dd>{yn(s?.phoneTested)}</dd></div>
        {s?.sipReadiness && <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.sip")}</dt><dd className="font-medium">{t(`voiceSetup.phone.sipLevel.${s.sipReadiness}`)}</dd></div>}
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.assistant")}</dt><dd className="break-words">{s?.assistantName ?? "—"}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.state")}</dt><dd className="font-medium">{state}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.wait")}</dt><dd>{t("voiceSetup.phone.waitValue", { seconds: s?.ringSeconds ?? 20 })}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.lastCall")}</dt><dd>{s?.lastCall ? `${fmt(s.lastCall.at)}${s.lastCall.durationSeconds != null ? ` · ${s.lastCall.durationSeconds} s` : ""}` : "—"}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.callsHandled")}</dt><dd>{s?.activity?.phoneCalls ?? 0}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.callbacks")}</dt><dd>{s?.activity?.callbackPending ?? 0}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.cost")}</dt><dd>{s?.activity?.costUsd != null ? `${s.activity.costUsd.toFixed(2)} USD` : "—"}</dd></div>
        {s?.error && <div className={`${dt} sm:col-span-2 lg:col-span-3`}><dt className={dtCls}>{t("voiceSetup.phone.lastError")}</dt><dd role="alert" className="text-danger">{s.error}</dd></div>}
      </dl>
      {s?.ready && transfer.data && (transfer.data.number || transfer.data.extensions.length > 0 || transfer.data.dtmfExtensions.length > 0) && (
        <label className="block space-y-1 text-sm">
          <span>{t("voiceSetup.phone.voiceTransfer", { name })}</span>
          <select className="block min-h-10 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm" value={choice ?? (transfer.data.dtmf ? `dtmf:${transfer.data.dtmf.mode}:${transfer.data.dtmf.extension}` : null) ?? transfer.data.extension ?? (transfer.data.consented ? "number" : "off")} onChange={(e) => setChoice(e.target.value as "off" | "number" | "100" | "101")}>
            <option value="off">{t("voiceSetup.phone.voiceTransferOff")}</option>
            {transfer.data.number && <option value="number">{t("voiceSetup.phone.voiceTransferNumber", { number: transfer.data.number })}</option>}
            {transfer.data.extensions.map((x) => <option key={x} value={x}>{t("voiceSetup.phone.voiceTransferExtension", { extension: x })}</option>)}
            {transfer.data.dtmfExtensions.flatMap((x) => (["consulta", "directa"] as const).map((m) => <option key={`${m}-${x}`} value={`dtmf:${m}:${x}`}>{t(`voiceSetup.phone.voiceTransferDtmf.${m}`, { extension: x })}</option>))}
          </select>
          <span className="block text-xs text-muted-foreground">{t("voiceSetup.phone.voiceTransferHelp", { name })}</span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {s && !s.provisioned && <Button type="button" disabled={!s.ready || provision.isPending} onClick={create} className="gap-1.5"><PhoneIncoming className="h-4 w-4" aria-hidden="true" />{provision.isPending ? t("voiceSetup.phone.creating") : t("voiceSetup.phone.create", { name })}</Button>}
        {s?.provisioned && !s.enabled && <Button type="button" disabled={setOn.isPending} onClick={() => toggle(true)}>{t("voiceSetup.phone.turnOn", { name })}</Button>}
        {s?.provisioned && !s.enabled && s.nativeAvailable && <Button type="button" variant="outline" disabled={setOn.isPending} onClick={() => toggle(true, "native")}>{t("voiceSetup.phone.turnOnNative", { name })}</Button>}
        {s?.provisioned && s.enabled && <Button type="button" variant="outline" disabled={setOn.isPending} onClick={() => toggle(false)} className="border-danger/50 text-danger hover:text-danger">{t("voiceSetup.phone.turnOff", { name })}</Button>}
        {s?.ready && <Button type="button" variant="outline" disabled={apply.isPending} onClick={update}>{apply.isPending ? t("voiceSetup.phone.updating") : t("voiceSetup.phone.update", { name })}</Button>}
        <Button type="button" variant="outline" onClick={refresh}>{t("voiceSetup.status.refresh")}</Button>
        <Button asChild variant="outline"><Link href={VOICE_CALLS_PATH}>{t("voiceSetup.status.seeCalls")}</Link></Button>
      </div>
      {(pend.data?.length ?? 0) > 0 && (
        <div className="space-y-2" aria-live="polite">
          <h3 className="text-sm font-medium">{t("voiceSetup.phone.reconcileTitle")}</h3>
          <p className="text-xs text-muted-foreground">{t("voiceSetup.phone.reconcileHelp", { name })}</p>
          <ul className="space-y-2">
            {pend.data!.map((c) => (
              <li key={c.vapiCallId} className="rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2"><span>{fmt(c.startedAt)} · {c.phoneNumber ?? "—"} · {c.durationSeconds ?? 0} s</span><span className="text-xs text-muted-foreground">{c.linkState === "ambiguous" ? t("voiceSetup.phone.ambiguous") : t("voiceSetup.phone.pending")}</span></div>
                {c.reason && <p className="mt-1">{c.reason}</p>}
                {c.summary && <p className="mt-1 text-muted-foreground">{c.summary}</p>}
                {((c.evidence as any)?.candidates ?? []).map((k: any) => (
                  <Button key={k.pbxCallId} type="button" size="sm" variant="outline" className="mr-2 mt-2" disabled={link.isPending} onClick={() => reconcile(c.vapiCallId, k.pbxCallId)}>{t("voiceSetup.phone.reconcileLink", { time: fmt(k.startedAt) })}</Button>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground">{t("voiceSetup.phone.advanced")}</summary>
        <dl className="mt-2 grid gap-3 sm:grid-cols-2">
          <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.vapi")}</dt><dd>{s?.ready ? t("voiceSetup.phone.connected") : t("voiceSetup.phone.notConnected")}</dd></div>
          <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.telephony")}</dt><dd>{phone.isSuccess ? t("voiceSetup.phone.connected") : phone.isLoading ? "…" : t("voiceSetup.phone.notConfigured")}</dd></div>
          <div className={`${dt} sm:col-span-2`}><dt className={dtCls}>{t("voiceSetup.phone.destination", { name })}</dt><dd className="break-all font-mono text-xs">{s?.sipUri ?? "—"}</dd></div>
        </dl>
      </details>
      <p className="text-xs text-muted-foreground">{t("voiceSetup.phone.note")}</p>
    </FormSection>
  );
}
