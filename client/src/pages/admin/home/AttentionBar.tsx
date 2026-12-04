/**
 * «Requiere atención»: hasta cinco pendientes ordenados por urgencia, cada uno con su motivo (icono, texto y color) y
 * enlace directo. El alcance se dice: es la situación actual, sin límite de fecha. El resto se despliega aquí mismo.
 */
import { useState } from "react";
import { Link } from "wouter";
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronRight, Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { TONE_BADGE, TONE_TEXT, type Tone } from "@/lib/panelTones";
import { PanelError } from "@/components/admin/PanelStates";
import { Block, Skeleton } from "./HomeBlocks";

export interface AttentionItem {
  key: string;
  severity: "critical" | "warning" | "info";
  /** Por qué aparece (ya traducido). */
  text: React.ReactNode;
  /** Cuántos (si aplica). */
  count?: number | null;
  href: string;
  cta?: string;
  icon?: LucideIcon;
}

const SEV_TONE: Record<AttentionItem["severity"], Tone> = { critical: "danger", warning: "warning", info: "info" };
const SEV_ICON: Record<AttentionItem["severity"], LucideIcon> = { critical: AlertOctagon, warning: AlertTriangle, info: Info };
const ORDER: Record<AttentionItem["severity"], number> = { critical: 0, warning: 1, info: 2 };
export const ATTENTION_MAX = 5;

/** Ordena por urgencia y recorta. Pura: la usan las pruebas. */
export function rankAttention(items: AttentionItem[], max = ATTENTION_MAX): { shown: AttentionItem[]; rest: number } {
  const sorted = [...items].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (b.count ?? 0) - (a.count ?? 0));
  return { shown: sorted.slice(0, max), rest: Math.max(0, sorted.length - max) };
}

export function AttentionBar({ items, loading, error, onRetry }: { items: AttentionItem[]; loading: boolean; error?: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const { shown, rest } = rankAttention(items, all ? Math.max(items.length, ATTENTION_MAX) : ATTENTION_MAX);
  return (
    <Block id="home-attention" title={t("home.attention.title")} eyebrow={t("home.attention.reason.horizon")}>
      {error ? <PanelError error={error} onRetry={onRetry} title={t("home.attention.loadError")} className="mb-3" /> : null}
      {loading && shown.length === 0 ? (
        <Skeleton rows={3} label={t("home.pending.loading")} />
      ) : shown.length === 0 ? (
        !error && <p className="flex items-center gap-2 text-sm text-foreground"><CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />{t("home.attention.allClear")}</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {shown.map((it) => {
              const Icon = it.icon ?? SEV_ICON[it.severity];
              const tone = SEV_TONE[it.severity];
              return (
                <li key={it.key} data-testid="home-pendiente" data-severity={it.severity}>
                  <Link href={it.href} className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm text-foreground hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border", TONE_BADGE[tone])} aria-hidden="true"><Icon className="h-4 w-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block">{it.text}</span>
                      <span className={cn("block text-xs font-medium", TONE_TEXT[tone])}>{t(`home.attention.severity.${it.severity}`)}</span>
                    </span>
                    <span className="hidden shrink-0 text-xs font-medium text-primary underline-offset-4 group-hover:underline sm:inline">{it.cta ?? t("home.summary.seeDetail")}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
          {items.length > ATTENTION_MAX && (rest > 0 || all) && (
            <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="mt-2 rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {all ? t("home.attention.less") : t("home.attention.more", { n: rest })}
            </button>
          )}
        </>
      )}
    </Block>
  );
}
