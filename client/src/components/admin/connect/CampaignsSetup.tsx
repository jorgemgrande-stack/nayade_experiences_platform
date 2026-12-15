/**
 * Configuración de Elephant Campaigns con la cuenta de Brevo propia: cabecera común del módulo y su recorrido. La usan
 * «Campañas de correo» y «Email marketing con Brevo». Solo consulta el estado de la conexión y las listas de Brevo
 * (permitido con la licencia pendiente): no consulta campañas, clientes ni historial.
 */
import { useState } from "react";
import { KeyRound, ListChecks, Mail, RefreshCw, Rocket, UserRound } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { PanelError } from "@/components/admin/PanelStates";
import { trpc } from "@/lib/trpc";
import { integrationsHref, modulePhase, type IntegrationReturn, type ModuleStep } from "@shared/connectModuleState";
import { ModuleSetupFlow, SetupNotice, type FlowStep } from "./ModuleSetupFlow";
import { ModuleSetupHeader, type ModuleAction } from "./ModuleSetupHeader";
import { useModuleLicence } from "./useModuleLicence";

export const BREVO_INTEGRATION = "brevo_marketing";
type Back = Extract<IntegrationReturn, "campanas" | "brevo">;

/**
 * Se llama UNA vez por página y se reparte a la cabecera y al recorrido: con dos consultas de las listas, una clave que
 * Brevo rechaza hace que cada montaje relance la consulta y la pantalla entre en bucle.
 */
export function useCampaignsSetup() {
  const licence = useModuleLicence("email-campaigns");
  const { user } = useAuth();
  // Todo `brevoMarketing.*` es de administración: sin ese permiso no se consulta nada
  const isAdmin = (user as { role?: string } | null)?.role === "admin";
  const status = trpc.brevoMarketing.status.useQuery(undefined, { retry: false, enabled: licence !== "loading" && isAdmin });
  const pending = licence === "pending_setup";
  const connected = !!status.data?.connected;
  // «Conectada» solo dice que hay una clave guardada. La cuenta se da por verificada cuando Brevo responde con sus listas.
  const lists = trpc.brevoMarketing.lists.useQuery(undefined, { enabled: connected, retry: false, refetchOnWindowFocus: false });
  const verified = connected && !!lists.data && !lists.error;
  const hasList = !!status.data?.listId;
  const known = licence !== "loading" && !!status.data && (!connected || !!lists.data || !!lists.error);
  const phase = known ? modulePhase(licence, verified && hasList) : !isAdmin && pending ? "setup" : null;
  const steps: ModuleStep[] = known
    ? [
        { id: "cuenta", label: "Cuenta de Brevo", state: verified ? "done" : lists.error ? "error" : "todo" },
        { id: "lista", label: "Lista de contactos", state: verified && hasList ? "done" : "todo" },
        { id: "activacion", label: "Activación", state: pending ? "todo" : "done" },
      ]
    : [];
  const configuring = phase === "setup" || phase === "awaiting_activation";
  return { isAdmin, licence, status, lists, pending, connected, verified, hasList, phase, steps, configuring };
}

export type CampaignsSetupState = ReturnType<typeof useCampaignsSetup>;

export function CampaignsModuleHeader({ setup: s, title, description, extra }: { setup: CampaignsSetupState; title: string; description: string; extra?: ModuleAction | null }) {
  return (
    <>
      <ModuleSetupHeader
        module="email-campaigns"
        title={s.configuring ? "Conecta tu cuenta de Brevo" : title}
        description={s.configuring ? "Envía tus campañas desde tu propia cuenta de Brevo." : description}
        phase={s.phase}
        steps={s.steps}
        action={s.phase === "operational" || s.phase === "read_only" ? (extra ?? null) : null}
        note={!s.isAdmin && s.phase !== "operational" ? "La configuración la hace una persona con permiso de administración. Pídele que la complete." : null}
      />
      {s.status.error && <PanelError error={s.status.error} onRetry={() => s.status.refetch()} />}
    </>
  );
}

/** El recorrido: cuenta de Brevo, lista de contactos y activación. La prueba de envío se hace después, desde la campaña. */
export function CampaignsSetupFlow({ setup: s, back }: { setup: CampaignsSetupState; back: Back }) {
  const utils = trpc.useUtils();
  const [listId, setListId] = useState("");
  const test = trpc.brevoMarketing.testConnection.useMutation({ onSuccess: () => utils.brevoMarketing.lists.invalidate() });
  const choose = trpc.brevoMarketing.chooseList.useMutation({ onSuccess: () => utils.brevoMarketing.invalidate() });
  if (!s.status.data || !s.steps.length) return null;
  const chosen = listId || String(s.status.data.listId ?? "");
  const flow: FlowStep[] = s.steps.map((step): FlowStep => {
    if (step.id === "cuenta")
      return {
        ...step,
        icon: <Mail />,
        intro: "Necesitas una cuenta de Brevo y una clave API.",
        error: s.lists.error ? `Brevo no acepta la conexión: ${s.lists.error.message} Revisa la clave en Integraciones.` : (test.error?.message ?? null),
        data: [{ icon: <KeyRound />, label: "Clave API de Brevo", where: "En Brevo, en SMTP y API › Claves API, crea una clave y cópiala." }],
        check: s.verified ? "Brevo ha respondido con tu cuenta." : "Pega la clave en Integraciones, pulsa «Probar conexión» y vuelve aquí.",
        primary: { label: s.verified ? "Cambiar en Integraciones" : "Abrir Integraciones", href: integrationsHref(BREVO_INTEGRATION, back, step.id) },
        secondary: s.connected ? { label: "Probar conexión", onClick: () => test.mutate(), busy: test.isPending, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> } : null,
        body: test.data && !test.error ? <SetupNotice tone="success">Conexión correcta{test.data.account ? ` con ${test.data.account}` : ""}.</SetupNotice> : null,
      };
    if (step.id === "lista")
      return {
        ...step,
        icon: <ListChecks />,
        intro: "La lista de tu cuenta a la que Elephant copiará los clientes con consentimiento.",
        error: choose.error?.message ?? null,
        check: s.hasList ? `Lista actual: ${s.status.data!.listName}.` : "Al elegirla queda guardada como lista actual.",
        body: s.verified ? (
          <label className="block space-y-1.5 text-sm font-medium text-foreground">
            <span>Lista de Brevo</span>
            <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={chosen} onChange={(e) => setListId(e.target.value)}>
              <option value="">Elige una lista</option>
              {(s.lists.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                  {l.subscribers != null ? ` (${l.subscribers})` : ""}
                </option>
              ))}
            </select>
            <span className="block text-xs font-normal text-muted-foreground">Si no tienes ninguna, créala en Brevo › Contactos › Listas y recarga esta página.</span>
          </label>
        ) : (
          <SetupNotice>Primero conecta tu cuenta de Brevo: las listas salen de ella.</SetupNotice>
        ),
        primary: s.verified ? { label: "Usar esta lista", onClick: () => choose.mutate({ listId: Number(chosen) }), busy: choose.isPending, disabled: !chosen || chosen === String(s.status.data!.listId ?? "") } : null,
      };
    const ready = s.verified && s.hasList;
    return {
      ...step,
      icon: <Rocket />,
      intro: !s.pending
        ? "El módulo está activado."
        : ready
          ? "La conexión está verificada. El equipo de Elephant activa el módulo al iniciar la puesta en marcha."
          : "El equipo de Elephant activa el módulo cuando la cuenta y la lista están listas. Termina antes los pasos anteriores.",
      body: s.pending ? <p className="text-sm text-muted-foreground">Hasta entonces no se envían campañas ni se copian clientes a Brevo. Después podrás enviarte un correo de prueba desde cualquier campaña.</p> : null,
      primary: s.pending && ready ? { label: "Pedir la activación", href: "/admin/soporte", icon: <UserRound className="mr-2 h-4 w-4 shrink-0" /> } : null,
    };
  });
  return <ModuleSetupFlow steps={flow} />;
}
