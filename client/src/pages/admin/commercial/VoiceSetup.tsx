/**
 * «Llamadas IA · Puesta en marcha» (Elephant Voice, capacidad voice-ai, solo administración): la empresa conecta su
 * propia cuenta de Vapi sin implantación técnica. Clave privada en la bóveda de la empresa (validada contra Vapi y nunca
 * mostrada), elección de asistente y número, configuración del webhook hacia el dominio de la empresa con una clave de
 * verificación de al menos 24 caracteres, y comprobación de la primera llamada. Cada paso se marca con datos reales
 * (voiceSetup.status). Se presenta con el recorrido común de configuración de módulos; los formularios están en VoiceSetupParts.tsx.
 */
import { confirmAction } from "@/components/admin/ConfirmHost";
import { useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { Clock, KeyRound, PhoneCall, PhoneIncoming, Plug, Rocket, ShieldCheck, Smartphone, Bot, Unplug, UserRound } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { VOICE_CALLS_PATH, type VoiceStepId } from "@shared/voiceSetup";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { ModuleSetupHeader } from "@/components/admin/connect/ModuleSetupHeader";
import { ModuleSetupFlow, type FlowBadge, type FlowStep } from "@/components/admin/connect/ModuleSetupFlow";
import { useModuleLicence } from "@/components/admin/connect/useModuleLicence";
import { modulePhase, type ModulePhase, type ModuleStep, type ModuleStepState } from "@shared/connectModuleState";
import { FormSection } from "../accounting/shared/EconomyUi";
import { ConnectCard, KeyCard, errMsg } from "./VoiceSetupParts";

export default function VoiceSetup() {
  const { t } = useI18n();
  const f = useFormat();
  const [, navigate] = useLocation();
  const fmt = (iso: string | null | undefined) => (iso ? f.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
  const licence = useModuleLicence("voice-ai");
  const pending = licence === "pending_setup";
  const { user } = useAuth();
  // Solo administración: a otro usuario no se le pide el estado (el servidor lo rechazaría)
  const isAdmin = (user as { role?: string } | null)?.role === "admin";
  const q = trpc.voiceSetup.status.useQuery(undefined, { enabled: isAdmin, refetchInterval: 30_000 });
  const d = q.data;
  const [verifyOn, setVerifyOn] = useState(false);
  const verify = trpc.voiceSetup.verify.useQuery(undefined, { enabled: verifyOn, retry: false, refetchOnWindowFocus: false });
  const disconnect = trpc.voiceSetup.disconnect.useMutation();

  const step = (id: VoiceStepId) => d?.steps.find((s) => s.id === id);
  const keyOk = step("apiKey")?.status === "done";
  const connected = step("webhook")?.status === "done";
  const stateOf = (...ids: VoiceStepId[]): ModuleStepState => {
    const all = ids.map((id) => step(id)?.status);
    if (all.includes("attention")) return "error";
    return step(ids[ids.length - 1])?.status === "done" ? "done" : "todo";
  };
  const steps: ModuleStep[] = d?.multi
    ? [
        { id: "clave", label: t("connectSetup.voice.steps.key"), state: stateOf("apiKey") },
        { id: "conexion", label: t("connectSetup.voice.steps.connect"), state: stateOf("assistant", "phoneNumber", "webhook") },
        ...(pending ? [{ id: "activacion", label: t("connectSetup.activation.label"), state: "todo" as const }] : []),
        { id: "llamada", label: t("connectSetup.voice.steps.test"), state: pending ? "later" : stateOf("testCall") },
      ]
    : [];
  const base = (id: string) => steps.find((s) => s.id === id)!;
  const badge = (ok: boolean, yes = t("connectSetup.badge.saved"), no = t("connectSetup.badge.notSaved")): FlowBadge => ({ tone: ok ? "success" : "warning", text: ok ? yes : no });
  const errorOf = (...ids: VoiceStepId[]) => ids.map(step).find((s) => s?.status === "attention")?.detail ?? null;

  const flow: FlowStep[] = d?.multi
    ? [
        {
          ...base("clave"),
          icon: <KeyRound />,
          intro: t("connectSetup.voice.intro.key"),
          error: errorOf("apiKey"),
          data: [{ icon: <KeyRound />, label: t("connectSetup.voice.keyData"), badge: badge(keyOk, t("connectSetup.badge.verified"), d.keyMasked ? t("connectSetup.badge.unverified") : t("connectSetup.badge.notSaved")), where: t("connectSetup.voice.where") }],
          check: t("connectSetup.voice.check.key"),
          body: <KeyCard masked={d.keyMasked} onChanged={() => q.refetch()} />,
        },
        {
          ...base("conexion"),
          icon: <Plug />,
          intro: t("connectSetup.voice.intro.connect"),
          error: errorOf("assistant", "phoneNumber", "webhook") ?? (verifyOn && verify.isError ? verify.error.message : null),
          data: [
            { icon: <Bot />, label: `${t("voiceSetup.status.assistant")}: ${d.assistant.name ?? "—"}`, badge: badge(!!d.assistant.id) },
            { icon: <Smartphone />, label: `${t("voiceSetup.status.number")}: ${d.phoneNumber.number ?? "—"}`, badge: badge(!!d.phoneNumber.id) },
            { icon: <ShieldCheck />, label: t("voiceSetup.status.secret"), badge: badge(d.secret.usable), detail: d.secret.usable ? undefined : d.secret.tooShort ? t("voiceSetup.status.secretShort") : t("voiceSetup.status.secretNone") },
          ],
          check: t("connectSetup.voice.check.connect"),
          body: (
            <>
              <ConnectCard ready={keyOk} current={{ assistantId: d.assistant.id, phoneId: d.phoneNumber.id }} onChanged={() => q.refetch()} />
              {verifyOn && verify.data && (
                <div role="status" className={`text-sm ${verify.data.ok ? "text-success" : "text-danger"}`}>
                  {verify.data.ok ? t("voiceSetup.status.verifyOk") : (
                    <ul className="list-disc pl-5">{verify.data.problems.map((m) => <li key={m}>{m}</li>)}</ul>
                  )}
                </div>
              )}
              <details className="rounded-lg border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium text-foreground">{t("connectSetup.voice.details")}</summary>
                <dl className="mt-2 space-y-2">
                  <div><dt className="text-xs text-muted-foreground">{t("voiceSetup.status.address")}</dt><dd className="break-all font-mono text-xs">{d.webhookUrl ?? t("voiceSetup.status.noAddress")}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">{t("voiceSetup.status.connectedAt")}</dt><dd>{fmt(d.connectedAt)}</dd></div>
                </dl>
              </details>
            </>
          ),
          secondary: connected ? { label: verify.isFetching ? t("voiceSetup.status.verifying") : t("connectSetup.voice.verify"), onClick: () => (verifyOn ? void verify.refetch() : setVerifyOn(true)), busy: verify.isFetching } : null,
        },
        ...(pending
          ? [
              {
                ...base("activacion"),
                icon: <Rocket />,
                intro: connected ? t("connectSetup.activation.ready") : t("connectSetup.activation.notReady"),
                body: <p className="text-sm text-muted-foreground">{t("connectSetup.activation.blocked")}</p>,
                primary: connected ? { label: t("connectSetup.activation.ask"), href: "/admin/soporte" } : null,
              },
            ]
          : []),
        {
          ...base("llamada"),
          icon: <PhoneIncoming />,
          intro: pending ? t("connectSetup.voice.intro.testLater") : (step("testCall")?.description ?? t("connectSetup.voice.intro.testLater")),
          check: pending ? undefined : t("connectSetup.voice.check.test"),
          data: pending
            ? undefined
            : [
                { icon: <PhoneCall />, label: `${t("voiceSetup.status.lastCall")}: ${d.lastCall ? `${fmt(d.lastCall.at)}${d.lastCall.durationSeconds != null ? ` · ${d.lastCall.durationSeconds} s` : ""}` : "—"}` },
                { icon: <Clock />, label: `${t("voiceSetup.status.lastEvent")}: ${fmt(d.lastEventAt)}` },
              ],
          body: <p className="text-xs text-muted-foreground">{t("voiceSetup.status.cost")}</p>,
          primary: pending ? null : { label: t("voiceSetup.status.seeCalls"), href: VOICE_CALLS_PATH },
          secondary: pending ? null : { label: t("voiceSetup.status.refresh"), onClick: () => void q.refetch() },
        },
      ]
    : [];

  const phase: ModulePhase | null = licence === "loading" ? null : !isAdmin ? (pending ? "setup" : null) : !d?.multi ? null : modulePhase(licence, !!connected);
  const configuring = phase === "setup" || phase === "awaiting_activation";

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <ModuleSetupHeader
          module="voice-ai"
          title={configuring ? t("connectSetup.voice.title") : t("voiceSetup.title")}
          description={configuring ? t("connectSetup.voice.description") : t("voiceSetup.description")}
          phase={phase}
          steps={steps}
          note={pending && !isAdmin ? t("connectSetup.head.adminOnly") : null}
          action={phase === "operational" ? { label: t("voiceSetup.status.seeCalls"), onClick: () => navigate(VOICE_CALLS_PATH) } : null}
        />

        {q.isLoading || licence === "loading" ? (
          <PanelLoading />
        ) : !isAdmin ? (
          <PanelEmpty icon={<UserRound className="h-5 w-5" />} title={t("connectSetup.head.notReadyTitle")} description={pending ? t("connectSetup.head.notReadyBody") : t("connectSetup.head.adminOnly")} />
        ) : q.isError || !d ? (
          <PanelError title={t("voiceSetup.loadError")} error={q.error} onRetry={() => q.refetch()} />
        ) : !d.multi ? (
          <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
            {t("voiceSetup.notMulti")}{" "}
            <Link href={VOICE_CALLS_PATH} className="underline">{t("voiceSetup.notMultiLink")}</Link>.
          </div>
        ) : (
          <>
            <ModuleSetupFlow steps={flow} />

            {(d.keyMasked || d.secret.set || d.assistant.id) && (
              <FormSection title={t("voiceSetup.disconnect.title")} description={t("voiceSetup.disconnect.help")} className="border-danger/30">
                <Button
                  type="button"
                  variant="outline"
                  disabled={disconnect.isPending}
                  className="gap-1.5 border-danger/50 text-danger hover:text-danger"
                  onClick={async () => {
                    if (!(await confirmAction({ description: t("voiceSetup.disconnect.confirm"), destructive: true }))) return;
                    try {
                      await disconnect.mutateAsync();
                      setVerifyOn(false);
                      toast.success(t("voiceSetup.disconnect.ok"));
                      q.refetch();
                    } catch (err) {
                      toast.error(errMsg(err, t("voiceSetup.disconnect.error")));
                    }
                  }}
                >
                  <Unplug className="h-4 w-4" aria-hidden="true" />
                  {disconnect.isPending ? t("voiceSetup.disconnect.submitting") : t("voiceSetup.disconnect.submit")}
                </Button>
              </FormSection>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
