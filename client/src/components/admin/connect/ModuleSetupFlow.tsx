/**
 * Recorrido de configuración: un paso cada vez. En escritorio, la lista a la izquierda y el paso actual a la derecha; en
 * móvil, primero el paso que toca y la lista plegada. Cada módulo aporta sus pasos (estado real, datos, comprobación y
 * acción); aquí solo se presentan. El paso elegido va en la dirección (`?paso=`): se conserva al recargar y al volver.
 */
import { useState, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronDown, CircleHelp, Clock, Info, Loader2 } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { nextStep, type ModuleStep, type ModuleStepState } from "@shared/connectModuleState";

export interface FlowAction {
  label: string;
  href?: string;
  onClick?: () => void;
  busy?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
}

/** Un dato o comprobación del paso, con su «¿Dónde lo encuentro?» al lado. */
export interface FlowDatum {
  icon: ReactNode;
  label: string;
  where?: ReactNode;
  state?: ModuleStepState;
  /** Texto propio de la insignia («Sin verificar», «Opcional»…) en lugar del estado genérico. */
  badge?: FlowBadge;
  detail?: string;
}

export interface FlowBadge {
  tone: Tone;
  text: string;
}

export interface FlowStep extends ModuleStep {
  badge?: FlowBadge;
  icon: ReactNode;
  intro: string;
  data?: FlowDatum[];
  /** Cómo se sabe que el paso está hecho. */
  check?: string;
  primary?: FlowAction | null;
  secondary?: FlowAction | null;
  /** Error real de la última comprobación y cómo seguir. */
  error?: string | null;
  body?: ReactNode;
}

const STATE: Record<ModuleStepState, { tone: Tone; icon: ReactNode }> = {
  done: { tone: "success", icon: <Check /> },
  todo: { tone: "warning", icon: <Clock /> },
  error: { tone: "danger", icon: <AlertTriangle /> },
  later: { tone: "neutral", icon: <Clock /> },
};

export function SetupNotice({ tone = "warning", title, children, ...rest }: { tone?: "warning" | "danger" | "success"; title?: string; children?: ReactNode; "data-testid"?: string }) {
  const Icon = tone === "danger" ? AlertTriangle : tone === "success" ? Check : Info;
  const color = { warning: "border-warning/40 bg-warning/10 [&>svg]:text-warning", danger: "border-danger/40 bg-danger/10 [&>svg]:text-danger", success: "border-success/40 bg-success/10 [&>svg]:text-success" }[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${color}`} {...rest}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 break-words text-foreground">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "text-muted-foreground" : ""}>{children}</div>}
      </div>
    </div>
  );
}

/** Estado de un paso, con la primera letra en mayúscula para la insignia. */
function StepBadge({ state, badge }: { state?: ModuleStepState; badge?: FlowBadge }) {
  const { t } = useI18n();
  if (badge) return <StatusBadge tone={badge.tone} icon={badge.tone === "success" ? <Check /> : badge.tone === "danger" ? <AlertTriangle /> : <Clock />}>{badge.text}</StatusBadge>;
  if (!state) return null;
  const text = t(`panelStates.module.step.${state}`);
  return (
    <StatusBadge tone={STATE[state].tone} icon={STATE[state].icon}>
      {text.charAt(0).toUpperCase() + text.slice(1)}
    </StatusBadge>
  );
}

function ActionButton({ a, primary }: { a: FlowAction; primary?: boolean }) {
  const className = `h-auto min-h-10 w-full whitespace-normal py-2 ${primary ? "bg-success text-background hover:bg-success/90" : ""}`;
  const content = (
    <>
      {a.busy ? <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" /> : a.icon}
      {a.label}
    </>
  );
  return a.href ? (
    <Button asChild variant={primary ? "default" : "outline"} className={className}>
      <Link href={a.href}>{content}</Link>
    </Button>
  ) : (
    <Button type="button" variant={primary ? "default" : "outline"} className={className} onClick={a.onClick} disabled={a.busy || a.disabled}>
      {content}
    </Button>
  );
}

function Datum({ d }: { d: FlowDatum }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="shrink-0 text-muted-foreground [&>svg]:h-5 [&>svg]:w-5" aria-hidden="true">{d.icon}</span>
        <span className="min-w-[8rem] flex-1 break-words text-sm font-medium text-foreground">{d.label}</span>
        <StepBadge state={d.state} badge={d.badge} />
        {d.where && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex w-full items-center gap-1 rounded pl-8 text-sm text-success sm:w-auto sm:pl-0 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("panelStates.module.whereIsIt")}
            <ChevronDown className={`h-4 w-4 ${open ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
        )}
      </div>
      {d.detail && <p className="mt-1 break-words pl-8 text-sm text-muted-foreground">{d.detail}</p>}
      {open && <div className="mt-2 break-words rounded-md bg-muted/40 p-3 text-sm text-foreground">{d.where}</div>}
    </li>
  );
}

const paramStep = () => new URLSearchParams(window.location.search).get("paso");

export function ModuleSetupFlow({ steps }: { steps: readonly FlowStep[] }) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<string | null>(paramStep);
  const [listOpen, setListOpen] = useState(false);
  if (!steps.length) return null;
  const current = steps.find((s) => s.id === picked) ?? steps.find((s) => s.id === nextStep(steps)?.id) ?? steps[steps.length - 1];
  const index = steps.indexOf(current);
  const single = steps.length === 1;
  const pick = (id: string) => {
    setPicked(id);
    setListOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.set("paso", id);
    window.history.replaceState(window.history.state, "", url);
  };
  return (
    <div className={single ? "" : "grid grid-cols-1 gap-3 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-4"} data-testid="module-setup-flow">
      {!single && (
        <nav aria-label={t("panelStates.module.stepsLabel")} className="rounded-xl border border-border bg-card p-2">
          <button type="button" aria-expanded={listOpen} onClick={() => setListOpen((v) => !v)} className="flex w-full items-center justify-between gap-2 rounded-lg p-2 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
            {t("panelStates.module.stepOf", { n: index + 1, total: steps.length })}
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              {t("panelStates.module.allSteps")}
              <ChevronDown className={`h-4 w-4 ${listOpen ? "rotate-180" : ""}`} aria-hidden="true" />
            </span>
          </button>
          <ol className={`space-y-1 ${listOpen ? "mt-1" : "hidden lg:block"}`}>
            {steps.map((s, i) => {
              const on = s.id === current.id;
              const mark = s.state === "done" ? "bg-success text-background" : s.state === "error" ? "bg-danger text-background" : on ? "bg-success text-background" : "border border-border text-muted-foreground";
              return (
                <li key={s.id}>
                  <button type="button" aria-current={on ? "step" : undefined} onClick={() => pick(s.id)} className={`flex w-full items-center gap-3 rounded-lg border p-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-success/60 bg-success/10 font-semibold text-foreground" : "border-transparent text-muted-foreground hover:bg-muted/40"}`}>
                    <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${mark}`} aria-hidden="true">
                      {s.state === "done" ? <Check className="h-4 w-4" /> : s.state === "error" ? <AlertTriangle className="h-4 w-4" /> : i + 1}
                    </span>
                    <span className="min-w-0 break-words">
                      {s.label}
                      <span className="sr-only">: {t(`panelStates.module.step.${s.state}`)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      )}
      <section aria-labelledby="paso-actual" className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="shrink-0 rounded-xl bg-success/15 p-3 text-success [&>svg]:h-6 [&>svg]:w-6" aria-hidden="true">{current.icon}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="paso-actual" className="break-words text-lg font-semibold text-foreground sm:text-xl">{current.label}</h2>
              <StepBadge state={current.state} badge={current.badge} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{current.intro}</p>
          </div>
        </div>
        {current.error && <SetupNotice tone="danger">{current.error}</SetupNotice>}
        {current.data && (
          <ul className="space-y-2">
            {current.data.map((d) => (
              <Datum key={`${current.id}-${d.label}`} d={d} />
            ))}
          </ul>
        )}
        {current.body}
        {current.check && (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{t("panelStates.module.howToCheck")} </span>
            {current.check}
          </p>
        )}
        <div className="mx-auto flex w-full max-w-md flex-col gap-2">
          {current.primary && <ActionButton a={current.primary} primary />}
          {current.secondary && <ActionButton a={current.secondary} />}
          <ActionButton a={{ label: t("panelStates.module.askHelp"), href: "/admin/soporte", icon: <CircleHelp className="mr-2 h-4 w-4 shrink-0" /> }} />
        </div>
      </section>
    </div>
  );
}
