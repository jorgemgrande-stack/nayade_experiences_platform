/**
 * Cabecera común de la configuración de un módulo: identidad (icono y color), título que dice qué se va a hacer, estado
 * real (icono y texto) y progreso de las comprobaciones. El estado va dentro de la página, no en un aviso flotante.
 */
import type { ReactNode } from "react";
import { AlertTriangle, Bot, CheckCircle2, CircleDot, Eye, Mail, Megaphone, MessageSquare, PhoneCall, Rocket, Search } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { progressOf, type ModulePhase, type ModuleStep } from "@shared/connectModuleState";

/** Cada módulo aporta aquí su icono, su color de acento (token `--module-*`) y el nombre de la miga. */
const IDENTITY = {
  "whatsapp-ai": { icon: MessageSquare, color: "var(--module-whatsapp)", name: "WhatsApp IA" },
  "email-campaigns": { icon: Mail, color: "var(--module-campaigns)", name: "Campañas" },
  "reception-ai": { icon: Bot, color: "var(--module-reception)", name: "Reception AI" },
  "voice-ai": { icon: PhoneCall, color: "var(--module-voice)", name: "Voice" },
  "ads-manager": { icon: Megaphone, color: "var(--module-ads)", name: "Ads" },
  "seo-control": { icon: Search, color: "var(--module-seo)", name: "SEO" },
} as const;
export type ModuleId = keyof typeof IDENTITY;

type Status = ModulePhase | "action_required";
const STATUS: Record<Status, { tone: Tone; icon: ReactNode }> = {
  setup: { tone: "warning", icon: <CircleDot /> },
  action_required: { tone: "danger", icon: <AlertTriangle /> },
  awaiting_activation: { tone: "info", icon: <Rocket /> },
  operational: { tone: "success", icon: <CheckCircle2 /> },
  read_only: { tone: "neutral", icon: <Eye /> },
};

export interface ModuleAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export function ModuleSetupHeader({ module, title, description, phase, steps, action, note }: { module: ModuleId; title: string; description: string; phase: ModulePhase | null; steps?: readonly ModuleStep[]; action?: ModuleAction | null; note?: ReactNode }) {
  const { t } = useI18n();
  const { icon: Icon, color, name } = IDENTITY[module];
  const showProgress = !!steps?.length && (phase === "setup" || phase === "awaiting_activation");
  const { done, total } = progressOf(steps ?? []);
  const status: Status | null = phase === "setup" && steps?.some((s) => s.state === "error") ? "action_required" : phase;
  const progress = t("panelStates.module.progress", { done, total });
  return (
    <header className="space-y-4" data-testid="module-setup-header" data-phase={phase ?? "loading"}>
      <p className="text-xs text-muted-foreground">
        Elephant Connect <span aria-hidden="true">/</span> {name}
      </p>
      <div className="flex items-start gap-4">
        <span className="shrink-0 rounded-xl p-3 sm:p-4" style={{ color, background: `color-mix(in oklab, ${color} 16%, transparent)` }} aria-hidden="true">
          <Icon className="h-7 w-7 sm:h-9 sm:w-9" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h1 className="break-words text-2xl font-bold leading-tight text-foreground sm:text-3xl">{title}</h1>
            {status && (
              <StatusBadge tone={STATUS[status].tone} icon={STATUS[status].icon}>
                {t(`panelStates.module.phase.${status}`)}
              </StatusBadge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground sm:text-base">{description}</p>
        </div>
      </div>
      {showProgress && (
        <div className="space-y-2 rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-semibold text-foreground">{progress}</p>
          <div role="progressbar" aria-label={progress} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-muted-foreground/25">
            <div className="h-full rounded-full bg-success" style={{ width: `${(done / total) * 100}%` }} />
          </div>
        </div>
      )}
      {(note || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 text-sm text-muted-foreground">{note}</div>
          {action &&
            (action.href ? (
              <Button asChild variant="outline" className="w-full sm:w-auto">
                <Link href={action.href}>{action.label}</Link>
              </Button>
            ) : (
              <Button type="button" variant="outline" className="h-auto w-full whitespace-normal py-2 sm:w-auto" onClick={action.onClick}>
                {action.label}
              </Button>
            ))}
        </div>
      )}
    </header>
  );
}
