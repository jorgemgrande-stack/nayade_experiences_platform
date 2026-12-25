/**
 * «Estado de Elephant Reception AI»: un indicador por cosa que se puede afirmar con evidencia real (lectura de Vapi y
 * conversaciones recibidas), sin exigir un segundo número en Vapi ni Elephant Voice. Solo lectura.
 */
import { CheckCircle2, Circle, HelpCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { FormSection } from "../accounting/shared/EconomyUi";
import type { ReceptionStateId, ReceptionStateValue } from "@shared/voiceSetup";

const LOOK: Record<ReceptionStateValue, { icon: typeof Circle; tone: Tone; cls: string }> = {
  yes: { icon: CheckCircle2, tone: "success", cls: "text-success" },
  no: { icon: Circle, tone: "neutral", cls: "text-muted-foreground" },
  unknown: { icon: HelpCircle, tone: "neutral", cls: "text-muted-foreground" },
};
const HINTED: ReceptionStateId[] = ["instructions", "webhookConfigured", "webhookVerified", "pbxIntegration", "autoAttention"];

export function ReceptionStates({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const q = trpc.voiceSetup.receptionStates.useQuery(undefined, { enabled, retry: false, refetchOnWindowFocus: false });
  if (!enabled) return null;
  const fmt = (iso: string) => f.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const d = q.data;
  return (
    <FormSection title={t("voiceSetup.states.title")} description={t("voiceSetup.states.help")}>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("voiceSetup.states.loading")}</p>
      ) : q.isError || !d ? (
        <p role="alert" className="text-sm text-danger">{t("voiceSetup.states.error")}</p>
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2">
            {d.states.map((s) => {
              const l = LOOK[s.value];
              const Icon = l.icon;
              return (
                <li key={s.id} className="flex items-start gap-3 rounded-lg border border-border bg-card p-3">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${l.cls}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{t(`voiceSetup.states.item.${s.id}`)}</span>
                      <StatusBadge tone={l.tone}>{t(`voiceSetup.states.value.${s.value}`)}</StatusBadge>
                    </div>
                    {s.at && s.value === "yes" && <p className="text-xs text-muted-foreground">{t("voiceSetup.states.verifiedAt", { date: fmt(s.at) })}</p>}
                    {s.value !== "yes" && HINTED.includes(s.id) && <p className="text-xs text-muted-foreground">{t(`voiceSetup.states.hint.${s.id}`)}</p>}
                    {s.id === "autoAttention" && s.value === "yes" && d.states.find((x) => x.id === "phoneTested")?.value !== "yes" && <p className="text-xs text-danger">{t("voiceSetup.states.hint.autoAttentionUnproven")}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
          {d.recordingOff === true && <p className="text-xs text-muted-foreground">{t("voiceSetup.states.recordingOff")}</p>}
          {d.recordingOff === false && <p role="alert" className="text-xs text-danger">{t("voiceSetup.states.recordingOn")}</p>}
          {!d.schema.checked && <p className="text-xs text-muted-foreground">{t("voiceSetup.states.schemaUnchecked")}</p>}
          {d.schema.checked && !d.schema.ok && <p role="alert" className="text-sm text-danger">{t("voiceSetup.states.schemaMissing", { missing: d.schema.missing.join(", ") })}</p>}
        </>
      )}
      <Button type="button" variant="outline" disabled={q.isFetching} onClick={() => q.refetch()}>{t("voiceSetup.states.refresh")}</Button>
    </FormSection>
  );
}
