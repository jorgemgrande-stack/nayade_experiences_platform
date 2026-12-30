/**
 * Recorrido de configuración de Reception AI: el asistente, lo que sabe, los canales, la activación y la primera
 * prueba. Con la licencia pendiente se puede completar todo; atender (chat, llamadas, probar respuestas) sigue cerrado.
 * Los formularios son los de las pestañas de siempre: no hay un segundo sitio donde guardar lo mismo.
 */
import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { BookOpen, Bot, KeyRound, MessageSquare, PhoneCall, Radio, RefreshCw, Rocket, ShieldCheck, TestTube2 } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { trpc } from "@/lib/trpc";
import { ModuleSetupFlow, SetupNotice, type FlowBadge, type FlowDatum, type FlowStep } from "@/components/admin/connect/ModuleSetupFlow";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { integrationsHref, type ModuleStep } from "@shared/connectModuleState";
import { setupProgress } from "@shared/receptionSetupState";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { KnowledgeTab, SettingsTab, toForm, useSave } from "./ReceptionAiParts";

type Out = inferRouterOutputs<AppRouter>["receptionAi"];
type Overview = Out["overview"];
type Voice = Out["voiceStatus"];

/** Lo que ya está hecho, a partir de lo guardado en el servidor. */
export function receptionProgress(overview: Overview, voice: Voice | undefined, pending: boolean) {
  return setupProgress(overview.settings, overview.knowledge.filter((k) => !k.archived).length, voice, pending);
}

export function receptionSteps(t: ReturnType<typeof useI18n>["t"], p: ReturnType<typeof receptionProgress>, pending: boolean): ModuleStep[] {
  const off = pending || !p.enabled;
  return [
    { id: "asistente", label: t("connectSetup.reception.assistant.label"), state: p.assistant ? "done" : "todo" },
    { id: "conocimiento", label: t("connectSetup.reception.knowledge.label"), state: p.knowledge ? "done" : "later" },
    { id: "canal", label: t("connectSetup.reception.channel.label"), state: p.channel ? "done" : "todo" },
    ...(off ? [{ id: "activacion", label: t("connectSetup.activation.label"), state: "todo" as const }] : []),
    { id: "prueba", label: t("connectSetup.reception.test.label"), state: off ? "later" : "todo" },
  ];
}

export function ReceptionSetup({ overview, voice, pending }: { overview: Overview; voice: Voice | undefined; pending: boolean }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const save = useSave();
  const sync = trpc.receptionAi.syncVoice.useMutation({ onSettled: () => utils.receptionAi.voiceStatus.invalidate() });
  const [channel, setChannel] = useState<"chat" | "voice" | null>(null);
  const { isCorporate } = usePanelSubscription();
  const p = receptionProgress(overview, voice, pending);
  const external = voice?.external ?? null;
  const current = channel ?? (p.call && !p.chat ? "voice" : "chat");
  const ready = p.assistant && p.channel;

  const badge = (ok: boolean, yes: string, no: string): FlowBadge => ({ tone: ok ? "success" : "warning", text: ok ? yes : no });
  const where = t("connectSetup.reception.channel.where");
  const voiceData: FlowDatum[] = voice
    ? [
        { icon: <KeyRound />, label: t("connectSetup.reception.channel.apiKey"), badge: badge(voice.hasApiKey, t("connectSetup.badge.saved"), t("connectSetup.badge.notSaved")), where },
        { icon: <ShieldCheck />, label: t("connectSetup.reception.channel.secret"), badge: badge(voice.hasWebhookSecret, t("connectSetup.badge.saved"), t("connectSetup.badge.notSaved")), where },
        external
          ? { icon: <PhoneCall />, label: t("connectSetup.reception.channel.synced"), badge: { tone: "success", text: t("connectSetup.badge.connected") }, detail: t(external.ownInstructions ? "connectSetup.reception.channel.externalOwn" : "connectSetup.reception.channel.external", { name: external.name ?? "" }) }
          : { icon: <PhoneCall />, label: t("connectSetup.reception.channel.synced"), badge: badge(p.call, t("connectSetup.badge.verified"), voice.assistantId ? t("connectSetup.badge.unverified") : t("connectSetup.badge.notCreated")) },
      ]
    : [];
  const needsKeys = !!voice && (!voice.hasApiKey || !voice.hasWebhookSecret);

  const steps = receptionSteps(t, p, pending);
  const step = (id: string, rest: Omit<FlowStep, "id" | "label" | "state">): FlowStep => ({ ...steps.find((s) => s.id === id)!, ...rest });

  const chatBadge: FlowBadge =
    p.chatState === "not_set" ? { tone: "warning", text: t("connectSetup.badge.notSet") } : { tone: "success", text: t(p.chatState === "live" ? "connectSetup.badge.live" : "connectSetup.badge.savedOff") };
  const flow: FlowStep[] = [
    step("asistente", { icon: <Bot />, intro: t("connectSetup.reception.assistant.intro"), check: t("connectSetup.reception.assistant.check"), body: <SettingsTab /> }),
    step("conocimiento", {
      icon: <BookOpen />,
      badge: p.knowledge ? undefined : { tone: "neutral", text: t("connectSetup.badge.optional") },
      intro: t("connectSetup.reception.knowledge.intro"),
      check: t("connectSetup.reception.knowledge.check"),
      body: <KnowledgeTab canTry={!pending} />,
    }),
    step("canal", {
      icon: <Radio />,
      intro: t("connectSetup.reception.channel.intro"),
      check: t("connectSetup.reception.channel.check"),
      error: current === "voice" ? (sync.error?.message ?? null) : (save.error?.message ?? null),
      data: current === "voice" ? voiceData : [{ icon: <MessageSquare />, label: t("connectSetup.reception.channel.chatOn"), badge: chatBadge, detail: p.chatState === "saved" ? t("connectSetup.reception.channel.chatSaved") : undefined }],
      body: (
        <>
          <label className="block space-y-1.5 text-sm font-medium text-foreground">
            <span>{t("connectSetup.conn.choose")}</span>
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={current} onChange={(e) => setChannel(e.target.value as "chat" | "voice")}>
              <option value="chat">{t("connectSetup.reception.channel.chat")}</option>
              <option value="voice">{t("connectSetup.reception.channel.voice")}</option>
            </select>
          </label>
          {current === "chat" && pending && <p className="text-sm text-muted-foreground">{t("connectSetup.reception.channel.chatClosed")}</p>}
          {current === "voice" && voice?.problemKeys.map((k) => <SetupNotice key={k}>{t(`connectSetup.reception.problem.${k}`)}</SetupNotice>)}
          {current === "voice" && !external && voice?.inSync === false && <SetupNotice>{t("receptionAi.voice.outOfSync")}</SetupNotice>}
        </>
      ),
      primary:
        current === "chat"
          ? p.chat
            ? null
            : // Solo marca el chat: activar la recepcionista es una decisión aparte, en «El asistente»
              { label: t("connectSetup.reception.channel.enableChat"), onClick: () => save.mutate({ ...toForm(overview.settings), chatEnabled: true }), busy: save.isPending }
          : needsKeys
            ? { label: t("connectSetup.conn.open"), href: integrationsHref("vapi", "recepcion", "canal") }
            : external
              ? { label: t("connectSetup.reception.channel.openVoice"), href: "/admin/atencion-comercial/agente-ia/puesta-en-marcha" }
            : voice && !p.call
              ? { label: voice.assistantId ? t("connectSetup.reception.channel.resync") : t("connectSetup.reception.channel.sync"), onClick: () => sync.mutate(), busy: sync.isPending, disabled: !voice.ready, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> }
              : null,
      secondary: current === "voice" && !needsKeys ? { label: t("connectSetup.conn.change"), href: integrationsHref("vapi", "recepcion", "canal") } : null,
    }),
    ...(pending || !p.enabled
      ? [
          step("activacion", {
            icon: <Rocket />,
            intro: !pending
              ? t("connectSetup.activation.self")
              : t(ready ? (isCorporate ? "connectSetup.activation.readyCorporate" : "connectSetup.activation.ready") : isCorporate ? "connectSetup.activation.notReadyCorporate" : "connectSetup.activation.notReady"),
            body: <p className="text-sm text-muted-foreground">{t(pending ? "connectSetup.activation.blocked" : "connectSetup.activation.selfBlocked")}</p>,
            primary: !pending || !ready ? null : isCorporate ? { label: t("connectSetup.activation.openSubscription"), href: "/admin/suscripcion" } : { label: t("connectSetup.activation.ask"), href: "/admin/soporte" },
          }),
        ]
      : []),
    step("prueba", {
      icon: <TestTube2 />,
      intro: pending || !p.enabled ? t("connectSetup.reception.test.later") : t("connectSetup.reception.test.now"),
      primary: p.chatState === "live" ? { label: t("receptionAi.chat.open"), onClick: () => window.open(overview.chatUrl, "_blank", "noopener") } : null,
    }),
  ];
  const tone: Tone = voice?.phase === "active" ? "success" : voice?.phase === "with_incidents" ? "danger" : "warning";
  return (
    <div className="space-y-3">
      {voice?.phase && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {t("connectSetup.phase.label")}
          <StatusBadge tone={tone}>{t(`connectSetup.phase.${voice.phase}`)}</StatusBadge>
        </p>
      )}
      <ModuleSetupFlow steps={flow} />
      <details className="rounded-md border bg-background p-3 text-sm">
        <summary className="cursor-pointer font-medium">{t("connectSetup.rollback.title")}</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
          {["off", "keeps", "restore", "phone"].map((k) => <li key={k}>{t(`connectSetup.rollback.${k}`)}</li>)}
        </ol>
      </details>
    </div>
  );
}
