/**
 * Recorrido de los módulos que se conectan por Integraciones (Ads y SEO): elegir proveedor, separar «credenciales
 * guardadas» de «conexión verificada» (la comprobación real que ya registra Integraciones) y pedir la activación.
 * `useConnectors` se llama UNA vez por página.
 */
import { useState, type ReactNode } from "react";
import { KeyRound, Plug, RefreshCw, Rocket, Wifi } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { useI18n } from "@/i18n/I18nProvider";
import { trpc } from "@/lib/trpc";
import { integrationsHref, type IntegrationReturn, type ModuleStep } from "@shared/connectModuleState";
import type { PanelIntegration } from "@shared/integrationsPanel";
import { ModuleSetupFlow, SetupNotice, type FlowStep } from "./ModuleSetupFlow";

export function useConnectors(ids: readonly string[]) {
  const { user } = useAuth();
  const isAdmin = (user as { role?: string } | null)?.role === "admin";
  const available = trpc.integrations.available.useQuery(undefined, { enabled: isAdmin, retry: false });
  const list = trpc.integrations.list.useQuery(undefined, { enabled: available.data?.available === true, retry: false, refetchOnWindowFocus: false });
  const items = ids.map((id) => ((list.data ?? []) as PanelIntegration[]).find((p) => p.id === id)).filter((p): p is PanelIntegration => !!p);
  const stored = (p: PanelIntegration) => p.state === "unchecked" || p.state === "working" || p.state === "failing";
  return {
    isAdmin,
    /** Hasta saberlo no se enseña estado. Sin Integraciones (instalación única) no hay recorrido. */
    loading: isAdmin && (available.isLoading || (available.data?.available === true && list.isLoading)),
    error: list.error,
    refetch: () => void list.refetch(),
    items,
    stored,
    verified: items.some((p) => p.state === "working"),
    failing: !items.some((p) => p.state === "working") && items.some((p) => p.state === "failing"),
    unverified: items.some((p) => p.state === "unchecked"),
  };
}
export type Connectors = ReturnType<typeof useConnectors>;

export function ConnectorsFlow({
  connectors: c,
  back,
  stepLabel,
  intro,
  note,
  pending,
  ready,
  optional,
  askAnyway,
}: {
  connectors: Connectors;
  back: Extract<IntegrationReturn, "ads" | "seo">;
  stepLabel: string;
  intro: string;
  note?: ReactNode;
  pending: boolean;
  /** ¿Se puede pedir ya la activación? */
  ready: boolean;
  optional?: boolean;
  /** Se puede pedir la activación sin conectar nada; el texto explica en qué caso. */
  askAnyway?: string;
}) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const test = trpc.integrations.test.useMutation({ onSettled: () => utils.integrations.list.invalidate() });
  const [picked, setPicked] = useState<string | null>(null);
  // Por defecto, la que necesita atención; después, la que ya tiene algo guardado
  const current = c.items.find((p) => p.id === picked) ?? c.items.find((p) => p.state === "failing") ?? c.items.find((p) => c.stored(p)) ?? c.items[0];
  if (!current) return null;
  const stored = c.stored(current);
  const working = current.state === "working";
  const failing = current.state === "failing";

  const account: ModuleStep = { id: "cuenta", label: stepLabel, state: c.verified ? "done" : c.failing ? "error" : "todo" };
  const flow: FlowStep[] = [
    {
      ...account,
      badge: !c.verified && !c.failing && (c.unverified || optional) ? { tone: "warning", text: c.unverified ? t("connectSetup.badge.unverified") : t("connectSetup.badge.optional") } : undefined,
      icon: <Plug />,
      intro,
      error: failing ? current.stateDetail : (test.error?.message ?? null),
      body: (
        <>
          {c.items.length > 1 && (
            <label className="block space-y-1.5 text-sm font-medium text-foreground">
              <span>{t("connectSetup.conn.choose")}</span>
              <select className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={current.id} onChange={(e) => (test.reset(), setPicked(e.target.value))}>
                {c.items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {note && <p className="text-sm text-muted-foreground">{note}</p>}
          {test.data && !test.data.ok && !failing && <SetupNotice tone="danger">{test.data.message}</SetupNotice>}
        </>
      ),
      data: [
        {
          icon: <KeyRound />,
          label: t("connectSetup.conn.credentials"),
          badge: stored ? { tone: "success", text: t("connectSetup.badge.saved") } : { tone: "warning", text: t("connectSetup.badge.notSaved") },
          where: t(`connectSetup.conn.where.${current.id}` as "connectSetup.conn.where.meta"),
          detail: current.state === "incomplete" ? (current.stateDetail ?? undefined) : undefined,
        },
        {
          icon: <Wifi />,
          label: t("connectSetup.conn.connection"),
          badge: working ? { tone: "success", text: t("connectSetup.badge.verified") } : failing ? { tone: "danger", text: t("connectSetup.badge.failed") } : { tone: "warning", text: t("connectSetup.badge.unverified") },
          detail: working ? (current.stateDetail ?? undefined) : undefined,
        },
      ],
      check: current.canTest ? t("connectSetup.conn.check") : t("connectSetup.conn.noCheck"),
      primary: !stored
        ? { label: t("connectSetup.conn.open"), href: integrationsHref(current.id, back, "cuenta") }
        : !working && current.canTest
          ? { label: t("connectSetup.conn.test"), onClick: () => test.mutate({ provider: current.id }), busy: test.isPending, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> }
          : null,
      secondary: stored ? { label: t("connectSetup.conn.change"), href: integrationsHref(current.id, back, "cuenta") } : null,
    },
    ...(pending
      ? [
          {
            id: "activacion",
            label: t("connectSetup.activation.label"),
            state: "todo" as const,
            icon: <Rocket />,
            intro: ready ? t("connectSetup.activation.ready") : (askAnyway ?? t("connectSetup.activation.notReady")),
            body: <p className="text-sm text-muted-foreground">{t("connectSetup.activation.blocked")}</p>,
            primary: ready || askAnyway ? { label: t("connectSetup.activation.ask"), href: "/admin/soporte" } : null,
          },
        ]
      : []),
  ];
  return <ModuleSetupFlow steps={flow} />;
}

/** Pasos de la cabecera de un módulo por conectores: la cuenta y, pendiente, la activación. */
export function connectorSteps(c: Connectors, pending: boolean, label: string, activation: string): ModuleStep[] {
  if (!c.items.length) return [];
  return [
    { id: "cuenta", label, state: c.verified ? "done" : c.failing ? "error" : "todo" },
    ...(pending ? [{ id: "activacion", label: activation, state: "todo" as const }] : []),
  ];
}
