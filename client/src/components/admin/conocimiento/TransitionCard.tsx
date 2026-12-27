/**
 * Conocimientos antiguos de Reception: vista previa de SOLO LECTURA de lo que se podría pasar al conocimiento común.
 * No guarda nada, no modifica Reception ni los asistentes y no ofrece «aplicar»: pasar datos reales exige autorización expresa.
 */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { Button, Notice, PanelError, PanelLoading, StatusBadge } from "./ui";

const ACTIONS = ["import", "review", "conflict", "duplicate", "already_migrated", "behavior", "archived"] as const;
type Action = (typeof ACTIONS)[number];
const TONE: Record<Action, "neutral" | "info" | "warning" | "danger"> = { import: "info", review: "warning", conflict: "danger", duplicate: "neutral", already_migrated: "neutral", behavior: "neutral", archived: "neutral" };

export function TransitionCard() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const q = trpc.knowledge.transitionPreview.useQuery(undefined, { enabled: open, refetchOnWindowFocus: false });
  const plan = q.data?.plan ?? null;
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={t("conocimiento.transition.title")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-foreground">{t("conocimiento.transition.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("conocimiento.transition.help")}</p>
        </div>
        <Button variant="outline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? t("conocimiento.common.close") : t("conocimiento.transition.open")}</Button>
      </div>
      {open && q.isLoading ? <PanelLoading /> : null}
      {open && q.isError ? <PanelError title={t("conocimiento.loadError")} error={q.error} onRetry={() => q.refetch()} /> : null}
      {open && q.data && !q.data.installed ? <Notice tone="warning">{t("conocimiento.transition.notInstalled")}</Notice> : null}
      {open && plan ? (
        <div className="space-y-3" aria-live="polite">
          <Notice tone="neutral">{t("conocimiento.transition.readOnly")}</Notice>
          <ul className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {ACTIONS.map((a) => <li key={a}>{t(`conocimiento.transition.action.${a}`)}: <strong>{plan.counts[a] ?? 0}</strong></li>)}
          </ul>
          {plan.rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.transition.nothing")}</p> : (
            <ul className="max-h-96 space-y-2 overflow-y-auto pr-1 text-sm">
              {plan.rows.map((r) => (
                <li key={r.ref} className="rounded-lg border border-border p-2">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium text-foreground">{r.origin === "settings" ? t(`conocimiento.transition.field.${r.label}`) : r.label}</span>
                    <StatusBadge tone={TONE[r.action as Action] ?? "neutral"}>{t(`conocimiento.transition.action.${r.action}`)}</StatusBadge>
                  </p>
                  {r.reasons.length > 0 ? <p className="mt-1 text-xs text-muted-foreground">{r.reasons.map((x) => t(`conocimiento.transition.reason.${x}`)).join(" · ")}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
