/**
 * Asistentes: ajuste POR EMPRESA de si cada asistente puede usar el conocimiento común (todo apagado por defecto, reversible).
 * Honestidad: `connected` lo informa el servidor; un asistente sin cablear en el código se muestra «Aún no conectado» y su
 * ajuste, aunque se guarde, no tiene efecto. Tener un asistente contratado no significa que esté conectado.
 */
import type { ReactNode } from "react";
import { Bot, Headset, MessageCircle, Phone, Sparkles, Wrench } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { ChannelSummary } from "./ChannelSummary";
import { Notice, PanelError, PanelLoading, StatusBadge, Switch } from "./ui";

type Consumer = "whatsapp" | "reception" | "elea" | "copilot" | "voice_tool";
type View = { consumer: Consumer; contracted: boolean; setupPending?: boolean; connected: boolean; enabled: boolean; emergencyOff: boolean; effective: boolean; updatedAt: string | null };

const META: Record<Consumer, { label: string; icon: ReactNode }> = {
  whatsapp: { label: "conocimiento.assistants.whatsapp", icon: <MessageCircle /> },
  reception: { label: "conocimiento.assistants.reception", icon: <Headset /> },
  elea: { label: "conocimiento.assistants.elea", icon: <Phone /> },
  copilot: { label: "conocimiento.assistants.copilot", icon: <Sparkles /> },
  voice_tool: { label: "conocimiento.assistants.voiceTool", icon: <Wrench /> },
};

/** Búsqueda por significado de ESTA empresa: estado, activación (solo si la plataforma tiene proveedor), consumo y registro de cambios. */
function SemanticCard() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const q = trpc.knowledge.semantic.useQuery();
  const m = trpc.knowledge.setSemantic.useMutation({
    onSuccess: () => { void utils.knowledge.semantic.invalidate(); toast.success(t("conocimiento.assistants.saved")); },
    onError: (e) => toastError(e),
  });
  const title = t("conocimiento.assistants.semantic.title");
  return (
    <div className="rounded-xl border border-border bg-card p-4 text-sm text-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{title}</h3>
        {q.data && <StatusBadge tone={q.data.available ? "success" : "neutral"}>{t(q.data.available ? "conocimiento.assistants.semantic.available" : "conocimiento.assistants.semantic.unavailable")}</StatusBadge>}
        {q.data && <span className="ml-auto"><Switch checked={q.data.enabled} disabled={m.isPending || (!q.data.available && !q.data.enabled)} aria-label={title} onCheckedChange={(on) => m.mutate({ enabled: on })} /></span>}
      </div>
      <p className="mt-1 text-muted-foreground">{t("conocimiento.assistants.semantic.intro")}</p>
      {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} /> : q.data && (
        <>
          <p className="mt-2 text-xs text-muted-foreground">{t("conocimiento.assistants.semantic.usage", { used: q.data.usage.tokens, cap: q.data.usage.cap })}</p>
          {q.data.audit.length === 0 ? <p className="text-xs text-muted-foreground">{t("conocimiento.assistants.neverChanged")}</p> : (
            <ul className="mt-1 text-xs text-muted-foreground">
              {[...q.data.audit].reverse().slice(0, 5).map((a) => (
                <li key={a.at}>{t(a.to ? "conocimiento.assistants.semantic.turnedOn" : "conocimiento.assistants.semantic.turnedOff", { date: dateTime(a.at) })}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function AssistantsTab() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const q = trpc.knowledge.consumers.useQuery();
  const channels = trpc.knowledge.channels.useQuery();
  const m = trpc.knowledge.setConsumer.useMutation({
    onSuccess: () => { void utils.knowledge.consumers.invalidate(); toast.success(t("conocimiento.assistants.saved")); },
    onError: (e) => toastError(e),
  });
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("conocimiento.assistants.intro")}</p>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
          <h3 className="font-semibold text-foreground">{t("conocimiento.assistants.consumersTitle")}</h3>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("conocimiento.assistants.consumersIntro")}</p>
        {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} /> : (
          <ul className="mt-3 grid gap-2">
            {((q.data ?? []) as View[]).map((v) => {
              const name = t(META[v.consumer].label);
              return (
                <li key={v.consumer} className="rounded-lg border border-border p-3 text-sm text-foreground">
                  <div className="flex flex-wrap items-center gap-2 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:text-muted-foreground">
                    <span aria-hidden="true">{META[v.consumer].icon}</span>
                    <span className="font-medium">{name}</span>
                    <StatusBadge tone={v.contracted ? "success" : v.setupPending ? "warning" : "neutral"}>{t(v.contracted ? "conocimiento.assistants.contracted" : v.setupPending ? "conocimiento.assistants.setupPending" : "conocimiento.assistants.notContracted")}</StatusBadge>
                    <StatusBadge tone={v.connected ? "success" : "neutral"}>{t(v.connected ? "conocimiento.assistants.connected" : "conocimiento.assistants.pending")}</StatusBadge>
                    <span className="ml-auto"><Switch checked={v.enabled} disabled={m.isPending || ((!v.contracted || v.consumer === "copilot") && !v.enabled)} aria-label={t("conocimiento.assistants.toggleLabel", { name })} onCheckedChange={(on) => m.mutate({ consumer: v.consumer, enabled: on })} /></span>
                  </div>
                  {!v.connected && <p className="mt-1 text-xs text-muted-foreground">{t(v.consumer === "copilot" ? "conocimiento.assistants.notAvailable" : "conocimiento.assistants.notConnected")}</p>}
                  {v.emergencyOff && <p className="mt-1 text-xs text-destructive">{t("conocimiento.assistants.emergency")}</p>}
                  <ChannelSummary consumer={v.consumer} enabled={v.enabled} connected={v.connected} view={channels.data?.find((c) => c.consumer === v.consumer)} failed={channels.isError} />
                  <p className="mt-1 text-xs text-muted-foreground">{v.updatedAt ? t("conocimiento.assistants.lastChange", { date: dateTime(v.updatedAt) }) : t("conocimiento.assistants.neverChanged")}</p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <SemanticCard />
      <Notice tone="neutral">{t("conocimiento.assistants.note")}</Notice>
      <p className="text-xs text-muted-foreground">{t("conocimiento.assistants.reachHint")}</p>
    </div>
  );
}
