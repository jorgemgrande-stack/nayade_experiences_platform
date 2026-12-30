/**
 * Elephant Connect · Reception AI (/admin/atencion-comercial/recepcionista): recepcionista virtual con IA que atiende
 * llamadas (asistente de voz en la cuenta de Vapi de la empresa) y el chat de su web cuando el equipo no puede.
 * Registro de conversaciones con su resultado (ventas y administración); configuración, conocimiento, voz y chat
 * (administración). La autorización real (licencia `reception-ai` y rol) la aplica el servidor.
 * Las pestañas están en ReceptionAiParts.tsx y el recorrido de configuración en ReceptionSetup.tsx.
 */
import { useState } from "react";
import { UserRound } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/_core/hooks/useAuth";
import { useI18n } from "@/i18n/I18nProvider";
import { trpc } from "@/lib/trpc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { ModuleSetupHeader } from "@/components/admin/connect/ModuleSetupHeader";
import { useModuleLicence } from "@/components/admin/connect/useModuleLicence";
import { modulePhase, type ModulePhase } from "@shared/connectModuleState";
import { ChatTab, KnowledgeTab, Registry, SettingsTab, VoiceTab } from "./ReceptionAiParts";
import { ReceptionSetup, receptionProgress, receptionSteps } from "./ReceptionSetup";

export default function ReceptionAi() {
  const { t } = useI18n();
  const { user } = useAuth();
  const isAdmin = (user as { role?: string } | null)?.role === "admin";
  const licence = useModuleLicence("reception-ai");
  const pending = licence === "pending_setup";
  const [tab, setTab] = useState("registro");
  const [view, setView] = useState<"flow" | null>(() => (new URLSearchParams(window.location.search).has("paso") ? "flow" : null));
  const overview = trpc.receptionAi.overview.useQuery(undefined, { enabled: isAdmin, retry: false, retryOnMount: false });
  const voice = trpc.receptionAi.voiceStatus.useQuery(undefined, { enabled: isAdmin, retry: false, retryOnMount: false });
  // Solo la primera carga: las pestañas observan las mismas consultas y al reintentar no se desmonta la pantalla.
  const first = (q: { isLoading: boolean; errorUpdateCount: number }) => q.isLoading && q.errorUpdateCount === 0;
  const loading = licence === "loading" || (isAdmin && (first(overview) || first(voice)));

  const progress = isAdmin && overview.data ? receptionProgress(overview.data, voice.data, pending) : null;
  let phase: ModulePhase | null = null;
  if (licence !== "loading" && !loading) {
    if (!isAdmin) phase = pending ? "setup" : null;
    else if (progress) phase = modulePhase(licence, progress.configured);
  }
  const configuring = phase === "setup" || phase === "awaiting_activation";
  const flowShown = !!progress && (pending || (licence === "active" && (view === "flow" || !progress.configured)));
  const action = !pending && licence === "active" && progress?.configured ? { label: view === "flow" ? t("connectSetup.head.back") : t("connectSetup.head.review"), onClick: () => setView(view === "flow" ? null : "flow") } : null;

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
        <ModuleSetupHeader
          module="reception-ai"
          title={configuring ? t("connectSetup.reception.title") : t("receptionAi.title")}
          description={configuring ? t("connectSetup.reception.description") : t("receptionAi.description")}
          phase={phase}
          steps={progress ? receptionSteps(t, progress, pending) : []}
          action={action}
          note={pending && !isAdmin ? t("connectSetup.head.adminOnly") : null}
        />
        {loading ? (
          <PanelLoading />
        ) : pending ? (
          !isAdmin ? (
            <PanelEmpty icon={<UserRound className="h-5 w-5" />} title={t("connectSetup.head.notReadyTitle")} description={t("connectSetup.head.notReadyBody")} />
          ) : overview.data ? (
            <ReceptionSetup overview={overview.data} voice={voice.data} pending />
          ) : (
            <PanelError error={overview.error} onRetry={() => void overview.refetch()} />
          )
        ) : flowShown && view === "flow" ? (
          <ReceptionSetup overview={overview.data!} voice={voice.data} pending={false} />
        ) : (
          <>
            {flowShown && <ReceptionSetup overview={overview.data!} voice={voice.data} pending={false} />}
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="h-auto flex-wrap">
                <TabsTrigger value="registro">{t("receptionAi.tab.registry")}</TabsTrigger>
                {isAdmin && <TabsTrigger value="configuracion">{t("receptionAi.tab.settings")}</TabsTrigger>}
                {isAdmin && <TabsTrigger value="conocimiento">{t("receptionAi.tab.knowledge")}</TabsTrigger>}
                {isAdmin && <TabsTrigger value="voz">{t("receptionAi.tab.voice")}</TabsTrigger>}
                {isAdmin && <TabsTrigger value="chat">{t("receptionAi.tab.chat")}</TabsTrigger>}
              </TabsList>
              <TabsContent value="registro" className="pt-4"><Registry /></TabsContent>
              {isAdmin && <TabsContent value="configuracion" className="pt-4"><SettingsTab /></TabsContent>}
              {isAdmin && <TabsContent value="conocimiento" className="pt-4"><KnowledgeTab /></TabsContent>}
              {isAdmin && <TabsContent value="voz" className="pt-4"><VoiceTab /></TabsContent>}
              {isAdmin && <TabsContent value="chat" className="pt-4"><ChatTab /></TabsContent>}
            </Tabs>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
