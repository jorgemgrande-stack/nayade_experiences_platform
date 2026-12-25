/**
 * «Atención telefónica de Elea»: destino SIP propio en la cuenta de Vapi + interruptor reversible. La centralita (extensiones,
 * timbrado de 20 s, desvío) la gestiona Elephant Phone; aquí solo se ve el estado real y se enciende o apaga a Elea sin
 * desconectar Vapi ni borrar nada.
 */
import { Link } from "wouter";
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
  const q = trpc.voiceSetup.eleaPhoneStatus.useQuery(undefined, { enabled: ready, refetchInterval: 30_000, retry: false });
  const provision = trpc.voiceSetup.eleaPhoneProvision.useMutation();
  const setOn = trpc.voiceSetup.eleaPhoneSet.useMutation();
  const apply = trpc.voiceSetup.eleaApply.useMutation();
  const phone = trpc.zadarma.overview.useQuery(undefined, { enabled: ready, retry: false });
  if (!ready) return null;
  const s = q.data;
  const dt = "min-w-0";
  const dtCls = "text-xs text-muted-foreground";
  const fmt = (iso: string | null | undefined) => (iso ? f.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
  const refresh = () => q.refetch();
  async function create() {
    if (!(await confirmAction({ description: t("voiceSetup.phone.createConfirm") }))) return;
    try { await provision.mutateAsync({ confirm: true }); toast.success(t("voiceSetup.phone.createOk")); refresh(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  async function update() {
    if (!(await confirmAction({ description: t("voiceSetup.phone.updateConfirm") }))) return;
    try { await apply.mutateAsync({ confirm: true }); toast.success(t("voiceSetup.phone.updateOk")); refresh(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  async function toggle(enabled: boolean) {
    if (!(await confirmAction({ description: t(enabled ? "voiceSetup.phone.onConfirm" : "voiceSetup.phone.offConfirm"), destructive: !enabled }))) return;
    try { await setOn.mutateAsync({ enabled }); toast.success(t(enabled ? "voiceSetup.phone.onOk" : "voiceSetup.phone.offOk")); refresh(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.phone.error"))); }
  }
  const state = !s ? "—" : !s.provisioned ? t("voiceSetup.phone.stateNone") : s.enabled ? t("voiceSetup.phone.stateOn") : t("voiceSetup.phone.stateOff");
  return (
    <FormSection title={t("voiceSetup.phone.title")} description={t("voiceSetup.phone.help", { seconds: s?.ringSeconds ?? 20 })}>
      {q.isError && <p role="alert" className="text-sm text-danger">{errMsg(q.error, t("voiceSetup.phone.error"))}</p>}
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.vapi")}</dt><dd>{s?.ready ? t("voiceSetup.phone.connected") : t("voiceSetup.phone.notConnected")}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.telephony")}</dt><dd>{phone.isSuccess ? t("voiceSetup.phone.connected") : phone.isLoading ? "…" : t("voiceSetup.phone.notConnected")}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.assistant")}</dt><dd className="break-words">{s?.assistantName ?? "—"}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.state")}</dt><dd className="font-medium">{state}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.wait")}</dt><dd>{t("voiceSetup.phone.waitValue", { seconds: s?.ringSeconds ?? 20 })}</dd></div>
        <div className={dt}><dt className={dtCls}>{t("voiceSetup.phone.lastCall")}</dt><dd>{s?.lastCall ? `${fmt(s.lastCall.at)}${s.lastCall.durationSeconds != null ? ` · ${s.lastCall.durationSeconds} s` : ""}` : "—"}</dd></div>
        <div className={`${dt} sm:col-span-2 lg:col-span-3`}><dt className={dtCls}>{t("voiceSetup.phone.destination")}</dt><dd className="break-all font-mono text-xs">{s?.sipUri ?? "—"}</dd></div>
        {s?.error && <div className={`${dt} sm:col-span-2 lg:col-span-3`}><dt className={dtCls}>{t("voiceSetup.phone.lastError")}</dt><dd role="alert" className="text-danger">{s.error}</dd></div>}
      </dl>
      <div className="flex flex-wrap gap-2">
        {s && !s.provisioned && <Button type="button" disabled={!s.ready || provision.isPending} onClick={create} className="gap-1.5"><PhoneIncoming className="h-4 w-4" aria-hidden="true" />{provision.isPending ? t("voiceSetup.phone.creating") : t("voiceSetup.phone.create")}</Button>}
        {s?.provisioned && !s.enabled && <Button type="button" disabled={setOn.isPending} onClick={() => toggle(true)}>{t("voiceSetup.phone.turnOn")}</Button>}
        {s?.provisioned && s.enabled && <Button type="button" variant="outline" disabled={setOn.isPending} onClick={() => toggle(false)} className="border-danger/50 text-danger hover:text-danger">{t("voiceSetup.phone.turnOff")}</Button>}
        {s?.ready && <Button type="button" variant="outline" disabled={apply.isPending} onClick={update}>{apply.isPending ? t("voiceSetup.phone.updating") : t("voiceSetup.phone.update")}</Button>}
        <Button type="button" variant="outline" onClick={refresh}>{t("voiceSetup.status.refresh")}</Button>
        <Button asChild variant="outline"><Link href={VOICE_CALLS_PATH}>{t("voiceSetup.status.seeCalls")}</Link></Button>
      </div>
      <p className="text-xs text-muted-foreground">{t("voiceSetup.phone.note")}</p>
    </FormSection>
  );
}
