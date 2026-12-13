/**
 * Página de un módulo que se conecta por Integraciones: cabecera común, recorrido y, con la licencia activa, la pantalla
 * de trabajo de siempre. Pendiente, el recorrido es la pantalla y no se monta nada operativo.
 */
import { useState, type ReactNode } from "react";
import { ArrowLeft, UserRound } from "lucide-react";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { modulePhase, type IntegrationReturn, type ModulePhase } from "@shared/connectModuleState";
import { ConnectorsFlow, connectorSteps, useConnectors } from "./ConnectorSetup";
import { ModuleSetupHeader, type ModuleId } from "./ModuleSetupHeader";
import { useModuleLicence } from "./useModuleLicence";

export function ConnectorModulePage({
  module,
  providers,
  back,
  title,
  description,
  setupTitle,
  setupDescription,
  stepLabel,
  intro,
  note,
  optional,
  askAnyway,
  prepare,
  children,
}: {
  module: Extract<ModuleId, "ads-manager" | "seo-control">;
  providers: readonly string[];
  back: Extract<IntegrationReturn, "ads" | "seo">;
  title: string;
  description: string;
  setupTitle: string;
  setupDescription: string;
  stepLabel: string;
  intro: string;
  note?: ReactNode;
  /** Sin conectar nada también se puede activar. */
  optional?: boolean;
  askAnyway?: string;
  /** Algo que se puede dejar preparado con el módulo pendiente. */
  prepare?: { label: string; content: ReactNode };
  children: ReactNode;
}) {
  const { t } = useI18n();
  const licence = useModuleLicence(module);
  const c = useConnectors(providers);
  const pending = licence === "pending_setup";
  const [view, setView] = useState<"flow" | "prepare" | null>(() => (new URLSearchParams(window.location.search).has("paso") ? "flow" : null));

  const loading = licence === "loading" || c.loading;
  let phase: ModulePhase | null = null;
  if (licence !== "loading" && !c.loading) {
    if (pending) phase = c.isAdmin ? modulePhase(licence, c.verified || (!!optional && !c.failing)) : "setup";
    else phase = licence === "read_only" ? "read_only" : c.failing ? "setup" : "operational";
  }
  const configuring = phase === "setup" || phase === "awaiting_activation";
  const steps = connectorSteps(c, pending, stepLabel, t("connectSetup.activation.label"));
  const flowShown = c.isAdmin && c.items.length > 0 && (pending ? view !== "prepare" : view === "flow" || c.failing);
  const flow = <ConnectorsFlow connectors={c} back={back} stepLabel={stepLabel} intro={intro} note={note} pending={pending} ready={c.verified || (!!optional && !c.failing)} optional={optional} askAnyway={askAnyway} />;
  const action = !pending && c.isAdmin && c.items.length > 0 && !c.failing ? { label: view === "flow" ? t("connectSetup.head.back") : c.items.some(c.stored) ? t("connectSetup.head.review") : t("connectSetup.head.connect"), onClick: () => setView(view === "flow" ? null : "flow") } : null;
  const headerNote = !c.isAdmin && pending ? t("connectSetup.head.adminOnly") : phase === "operational" && c.unverified ? t("connectSetup.head.unverified") : null;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <ModuleSetupHeader module={module} title={configuring ? setupTitle : title} description={configuring ? setupDescription : description} phase={phase} steps={optional && !c.verified && !c.failing ? [] : steps} action={action} note={headerNote} />
      {c.error && <PanelError error={c.error} onRetry={c.refetch} />}
      {loading ? (
        <PanelLoading />
      ) : pending && !c.isAdmin ? (
        <PanelEmpty icon={<UserRound className="h-5 w-5" />} title={t("connectSetup.head.notReadyTitle")} description={t("connectSetup.head.notReadyBody")} />
      ) : pending ? (
        view === "prepare" && prepare ? (
          <div className="space-y-4">
            <Button variant="ghost" size="sm" onClick={() => setView(null)}>
              <ArrowLeft className="mr-1 h-4 w-4" />
              {t("connectSetup.head.back")}
            </Button>
            {prepare.content}
          </div>
        ) : (
          <>
            {flow}
            {prepare && (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{t("connectSetup.head.prepare")}</span>
                <Button variant="outline" size="sm" onClick={() => setView("prepare")}>
                  {prepare.label}
                </Button>
              </div>
            )}
          </>
        )
      ) : (
        <>
          {flowShown && flow}
          {(view !== "flow" || !flowShown) && children}
        </>
      )}
    </div>
  );
}
