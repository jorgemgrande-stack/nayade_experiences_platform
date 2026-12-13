/**
 * Cabecera común de los módulos de Elephant Connect: icono con el color del módulo, estado legible (icono y texto),
 * progreso de la configuración y una sola acción principal. El estado va dentro de la página, no en un aviso flotante.
 */
import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Circle, Clock, Eye, Mail, MessageSquare, Settings2 } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { nextStep, progressOf, type ModulePhase, type ModuleStep } from "@shared/connectModuleState";

const IDENTITY = {
  "whatsapp-ai": { icon: MessageSquare, color: "var(--module-whatsapp)" },
  "email-campaigns": { icon: Mail, color: "var(--module-campaigns)" },
} as const;
export type ModuleId = keyof typeof IDENTITY;

const PHASE: Record<ModulePhase, { tone: Tone; icon: ReactNode }> = {
  setup: { tone: "warning", icon: <Settings2 /> },
  awaiting_activation: { tone: "info", icon: <Clock /> },
  operational: { tone: "success", icon: <CheckCircle2 /> },
  read_only: { tone: "neutral", icon: <Eye /> },
};

const STEP_ICON = {
  done: <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />,
  todo: <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />,
  error: <AlertTriangle className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />,
  later: <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />,
};

export interface ModuleAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export function ModuleSetupHeader({ module, title, description, phase, steps, action, note }: { module: ModuleId; title: string; description: string; phase: ModulePhase | null; steps?: readonly ModuleStep[]; action?: ModuleAction | null; note?: ReactNode }) {
  const { t } = useI18n();
  const { icon: Icon, color } = IDENTITY[module];
  const showProgress = !!steps?.length && (phase === "setup" || phase === "awaiting_activation");
  const { done, total } = progressOf(steps ?? []);
  const next = steps ? nextStep(steps) : null;
  return (
    <header className="overflow-hidden rounded-xl border border-border bg-card" data-testid="module-setup-header" data-phase={phase ?? "loading"}>
      <div className="h-1" style={{ background: color }} aria-hidden="true" />
      <div className="space-y-4 p-4">
        <div className="flex flex-col-reverse items-start gap-3 sm:flex-row sm:justify-between">
          <div className="flex w-full min-w-0 items-start gap-3 sm:flex-1">
            <span className="shrink-0 rounded-xl p-2.5" style={{ color, background: `color-mix(in oklab, ${color} 14%, transparent)` }} aria-hidden="true">
              <Icon className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h1 className="break-words text-xl font-bold leading-tight text-foreground">{title}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{description}</p>
            </div>
          </div>
          {phase && <StatusBadge tone={PHASE[phase].tone} icon={PHASE[phase].icon}>{t(`panelStates.module.phase.${phase}`)}</StatusBadge>}
        </div>
        {showProgress && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">{t("panelStates.module.progress", { done, total })}</p>
            <div role="progressbar" aria-label={t("panelStates.module.progress", { done, total })} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full" style={{ width: `${(done / total) * 100}%`, background: color }} />
            </div>
            <ol className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {steps!.map((s) => (
                <li key={s.id} className="flex items-start gap-2" aria-current={next?.id === s.id ? "step" : undefined}>
                  <span className="mt-0.5">{STEP_ICON[s.state]}</span>
                  <span className={next?.id === s.id ? "font-medium text-foreground" : "text-muted-foreground"}>
                    {s.label}
                    <span className="sr-only">: {t(`panelStates.module.step.${s.state}`)}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
        {(note || action) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="min-w-0 flex-1 text-sm text-muted-foreground">{note}</div>
            {action &&
              (action.href ? (
                <Button asChild className="w-full sm:w-auto">
                  <Link href={action.href}>{action.label}</Link>
                </Button>
              ) : (
                <Button type="button" className="h-auto w-full whitespace-normal py-2 sm:w-auto" onClick={action.onClick}>
                  {action.label}
                </Button>
              ))}
          </div>
        )}
      </div>
    </header>
  );
}
