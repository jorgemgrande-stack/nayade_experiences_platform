/**
 * Insignia de estado de oferta (CAP-22): disponible, por solicitud, próximamente… Vocabulario cerrado con color de tema
 * (shared/studio/status.ts). Las clases están aquí porque Tailwind no rastrea shared/. Claro y oscuro.
 */
import { cn } from "@/lib/utils";
import { STATE_TONE, stateLabel, type SemanticState, type StateTone } from "@shared/studio/status";

const TONE: Record<StateTone, string> = {
  success: "border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:border-emerald-400/40 dark:text-emerald-300",
  info: "border-sky-600/40 bg-sky-500/10 text-sky-800 dark:border-sky-400/40 dark:text-sky-300",
  warning: "border-amber-600/40 bg-amber-500/10 text-amber-900 dark:border-amber-400/40 dark:text-amber-300",
  danger: "border-rose-600/40 bg-rose-500/10 text-rose-800 dark:border-rose-400/40 dark:text-rose-300",
  muted: "border-border bg-muted text-muted-foreground",
  brand: "border-primary/40 bg-primary/10 text-primary",
};
const DOT: Record<StateTone, string> = { success: "bg-emerald-500", info: "bg-sky-500", warning: "bg-amber-500", danger: "bg-rose-500", muted: "bg-muted-foreground", brand: "bg-primary" };

export function StatusBadge({ state, label, locale, className, compact }: { state: SemanticState; label?: string; locale: string; className?: string; compact?: boolean }) {
  const tone = STATE_TONE[state];
  return (
    <span data-testid="insignia-estado" data-estado={state} className={cn("inline-flex items-center gap-1.5 rounded-full border font-semibold", compact ? "px-2 py-0.5 text-[11px]" : "px-3 py-1 text-xs", TONE[tone], className)}>
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", DOT[tone])} />
      {stateLabel(state, label, locale)}
    </span>
  );
}
