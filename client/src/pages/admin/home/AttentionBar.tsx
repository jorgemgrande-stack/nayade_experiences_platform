/**
 * «Requiere atención»: lo primero de la portada. Cada fila dice por qué aparece y lleva al listado o expediente.
 * Fuentes reales ya existentes: feed de avisos (notifications.feed: anulaciones, cobros vencidos, caja, tareas,
 * comunidades, automatizaciones, oportunidades, presupuestos), tareas propias (crmTasks.summary) y los avisos de
 * configuración (datos fiscales, prueba). Orden por severidad; cinco filas y acceso al resto. Sin nada: una línea.
 */
import { Link } from "wouter";
import { AlertTriangle, CheckCircle2, ChevronRight, Rocket } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { TONE_BADGE, TONE_SURFACE, TONE_TEXT, type Tone } from "@/lib/panelTones";
import { PanelError } from "@/components/admin/PanelStates";

export interface AttentionItem {
  key: string;
  severity: "critical" | "warning" | "info";
  /** Por qué aparece (ya traducido). */
  text: React.ReactNode;
  /** Cuántos (si aplica). */
  count?: number | null;
  href: string;
  cta?: string;
}

const SEV_TONE: Record<AttentionItem["severity"], Tone> = { critical: "danger", warning: "warning", info: "info" };
const ORDER: Record<AttentionItem["severity"], number> = { critical: 0, warning: 1, info: 2 };
export const ATTENTION_MAX = 5;

/** Ordena por urgencia y recorta. Pura: la usan las pruebas. */
export function rankAttention(items: AttentionItem[], max = ATTENTION_MAX): { shown: AttentionItem[]; rest: number } {
  const sorted = [...items].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (b.count ?? 0) - (a.count ?? 0));
  return { shown: sorted.slice(0, max), rest: Math.max(0, sorted.length - max) };
}

export function AttentionBar({ items, loading, error, onRetry, allHref }: { items: AttentionItem[]; loading: boolean; error?: unknown; onRetry?: () => void; allHref: string }) {
  const { t } = useI18n();
  const { shown, rest } = rankAttention(items);
  const top = shown[0]?.severity ?? "info";
  const tone: Tone = shown.length === 0 ? "success" : SEV_TONE[top];
  return (
    <section aria-label={t("home.attention.aria")} className={cn("rounded-xl border p-3 sm:p-4", TONE_SURFACE[tone])}>
      {error ? (
        <PanelError error={error} onRetry={onRetry} title={t("home.attention.loadError")} className="border-0 bg-transparent p-0" />
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
          <h2 className={cn("flex shrink-0 items-center gap-2 text-sm font-semibold sm:w-44", TONE_TEXT[tone])}>
            {shown.length === 0 && !loading ? <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> : <AlertTriangle className="h-5 w-5" aria-hidden="true" />}
            {t("home.attention.title")}
          </h2>
          <div className="min-w-0 flex-1">
            {loading && shown.length === 0 ? (
              <div className="h-6 w-2/3 animate-pulse rounded bg-muted" aria-busy="true"><span className="sr-only">{t("home.pending.loading")}</span></div>
            ) : shown.length === 0 ? (
              <p className="text-sm text-foreground">{t("home.attention.allClear")}</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {shown.map((it) => (
                  <li key={it.key}>
                    <Link href={it.href} className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm text-foreground hover:bg-card/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {it.key === "trial" ? (
                        <Rocket className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      ) : (
                        <span className={cn("inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full border px-1.5 text-xs font-semibold tabular-nums", TONE_BADGE[SEV_TONE[it.severity]])}>
                          {it.count ?? "!"}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">{it.text}</span>
                      <span className="hidden shrink-0 text-xs font-medium text-primary sm:inline">{it.cta ?? t("home.summary.seeDetail")}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {(rest > 0 || shown.length > 0) && (
            <Link href={allHref} className="shrink-0 self-start text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
              {rest > 0 ? t("home.attention.more", { n: rest }) : t("home.attention.seeAll")}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
