/**
 * Configuración de Elephant Campaigns con la cuenta de Brevo propia: cabecera común del módulo y sus pasos. La usan
 * «Campañas de correo» y «Email marketing con Brevo». Solo lee el estado de la conexión (permitido con la licencia
 * pendiente): no consulta campañas, clientes ni historial.
 */
import { CheckCircle2, Circle } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { PanelError } from "@/components/admin/PanelStates";
import { trpc } from "@/lib/trpc";
import { integrationsHref, modulePhase, nextStep, type IntegrationReturn, type ModuleStep } from "@shared/connectModuleState";
import { ModuleSetupHeader, type ModuleAction } from "./ModuleSetupHeader";
import { useModuleLicence } from "./useModuleLicence";

export const BREVO_INTEGRATION = "brevo_marketing";

export function useCampaignsSetup() {
  const licence = useModuleLicence("email-campaigns");
  const status = trpc.brevoMarketing.status.useQuery(undefined, { retry: false, enabled: licence !== "loading" });
  const pending = licence === "pending_setup";
  const connected = !!status.data?.connected;
  const hasList = !!status.data?.listId;
  const phase = licence === "loading" || !status.data ? null : modulePhase(licence, pending ? connected && hasList : connected);
  const steps: ModuleStep[] = status.data
    ? [
        { id: "account", label: "Cuenta de Brevo conectada", state: connected ? "done" : "todo" },
        { id: "list", label: "Lista de contactos elegida", state: hasList ? "done" : "todo" },
        { id: "activation", label: "Activación del módulo", state: pending ? "todo" : "done" },
      ]
    : [];
  return { licence, status, pending, connected, hasList, phase, steps };
}

export function CampaignsModuleHeader({ title, description, back, extra }: { title: string; description: string; back: Extract<IntegrationReturn, "campanas" | "brevo">; extra?: ModuleAction | null }) {
  const s = useCampaignsSetup();
  const next = nextStep(s.steps);
  let action: ModuleAction | null = extra ?? null;
  let note: string | null = null;
  if (s.phase === "setup" || s.phase === "awaiting_activation") {
    note = s.pending ? "Hasta que el módulo esté activo no se envían campañas ni se copian clientes a Brevo." : null;
    if (next?.id === "account") action = { label: "Conectar la cuenta de Brevo", href: integrationsHref(BREVO_INTEGRATION, back) };
    else if (next?.id === "list" && back === "campanas") action = { label: "Elegir la lista de contactos", href: "/admin/marketing/brevo" };
    else if (s.phase === "awaiting_activation") action = { label: "Pedir la activación", href: "/admin/soporte" };
    else action = null;
  }
  return (
    <>
      <ModuleSetupHeader module="email-campaigns" title={title} description={description} phase={s.phase} steps={s.steps} action={action} note={note} />
      {s.status.error && <PanelError error={s.status.error} onRetry={() => s.status.refetch()} />}
    </>
  );
}

/** Con el módulo pendiente: qué falta, dónde conseguirlo y cómo comprobarlo (sin consultar nada de operación). */
export function CampaignsPendingSteps() {
  const s = useCampaignsSetup();
  if (!s.status.data) return null;
  const item = (done: boolean, title: string, where: string, check: string, button: React.ReactNode) => (
    <li className="rounded-lg border border-border p-3 text-sm">
      <p className="flex items-center gap-2 font-medium text-foreground">
        {done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
        {title}
        <span className="text-xs font-normal text-muted-foreground">{done ? "· Hecho" : "· Falta"}</span>
      </p>
      <p className="mt-2 text-muted-foreground"><span className="font-medium text-foreground">Dónde conseguirlo: </span>{where}</p>
      <p className="text-muted-foreground"><span className="font-medium text-foreground">Cómo comprobarlo: </span>{check}</p>
      {button}
    </li>
  );
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label="Pasos de configuración">
      <ol className="space-y-3">
        {item(
          s.connected,
          "Conectar tu cuenta de Brevo",
          "En Brevo, en SMTP y API › Claves API, crea una clave y pégala en Integraciones (Brevo · email marketing).",
          "En Integraciones pulsa «Probar conexión».",
          !s.connected && <Button asChild size="sm" className="mt-2"><Link href={integrationsHref(BREVO_INTEGRATION, "campanas")}>Abrir Integraciones</Link></Button>,
        )}
        {item(
          s.hasList,
          "Elegir la lista de contactos",
          "Es una lista de tu cuenta de Brevo. Si no tienes ninguna, créala en Brevo › Contactos › Listas.",
          "Al elegirla queda indicada como «Actual».",
          s.connected && !s.hasList && <Button asChild size="sm" variant="outline" className="mt-2"><Link href="/admin/marketing/brevo">Elegir la lista</Link></Button>,
        )}
      </ol>
    </section>
  );
}
