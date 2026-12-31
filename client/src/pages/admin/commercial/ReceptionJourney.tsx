/**
 * «Tu recorrido»: los seis pasos de la activación de Elephant Reception AI, calculados SOLO con datos reales que la pantalla ya
 * tiene (conexión de voz, perfil guardado y estados con evidencia). No crea otro asistente ni otra lógica: cada paso apunta a la
 * tarjeta que ya existe en esta misma pantalla o a «Conocimiento de mi empresa». Honesto: un paso solo figura hecho con evidencia;
 * «empezar a atender» es una decisión expresa y nunca se marca solo; no tener telefonía contratada no es una incidencia.
 */
import { Link } from "wouter";
import { CheckCircle2, Circle, Lock } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { assistantAvailability, availabilityKind, journeySteps, type JourneyStatus } from "@shared/receptionJourney";
import { FormSection } from "../accounting/shared/EconomyUi";
import { Button } from "@/components/ui/button";

const LOOK: Record<JourneyStatus, { icon: typeof Circle; tone: Tone; cls: string }> = {
  done: { icon: CheckCircle2, tone: "success", cls: "text-success" },
  todo: { icon: Circle, tone: "neutral", cls: "text-muted-foreground" },
  optional: { icon: Circle, tone: "neutral", cls: "text-muted-foreground" },
  blocked: { icon: Lock, tone: "neutral", cls: "text-muted-foreground" },
};

export function ReceptionJourney({ keyOk, assistantOk }: { keyOk: boolean; assistantOk: boolean }) {
  const { t } = useI18n();
  const prof = trpc.voiceSetup.profileGet.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const states = trpc.voiceSetup.receptionStates.useQuery(undefined, { enabled: keyOk && assistantOk, retry: false, refetchOnWindowFocus: false });
  const byId = new Map<string, "yes" | "no" | "unknown">((states.data?.states ?? []).map((s) => [s.id, s.value as "yes" | "no" | "unknown"]));
  const steps = journeySteps({
    keyOk, assistantOk,
    profileSaved: prof.data ? prof.data.managedInReception || prof.data.saved : null,
    state: (id) => byId.get(id) ?? "unknown",
  });
  const availability = assistantAvailability((id) => byId.get(id) ?? "unknown");
  return (
    <FormSection title={t("voiceSetup.journey.title")} description={t("voiceSetup.journey.help")}>
      <ol aria-label={t("voiceSetup.journey.title")} className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {steps.map((s, i) => {
          const l = LOOK[s.status];
          const Icon = l.icon;
          return (
            <li key={s.id} className="flex gap-3 rounded-xl border border-border bg-card p-4">
              <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${l.cls}`} aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">{i + 1}. {t(`voiceSetup.journey.step.${s.id}.title`)}</h3>
                  <StatusBadge tone={l.tone}>{t(`voiceSetup.journey.status.${s.status}`)}</StatusBadge>
                </div>
                <p className="text-sm text-muted-foreground">{s.id === "personalize" && prof.data?.managedInReception ? t("voiceSetup.profile.inReception") : t(`voiceSetup.journey.step.${s.id}.text`)}</p>
                {s.id === "knowledge" && (
                  <Button asChild variant="outline" size="sm" className="h-auto max-w-full whitespace-normal py-1.5 text-left"><Link href="/admin/conocimiento">{t("voiceSetup.journey.knowledgeLink")}</Link></Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="text-xs text-muted-foreground">{t("voiceSetup.journey.costs")}</p>
      {availabilityKind(availability) === "incident" && <p role="alert" className="text-sm font-medium text-danger">{t(`voiceSetup.journey.unavailable.${availability}`)}</p>}
      {availabilityKind(availability) === "info" && <p role="status" className="text-sm text-muted-foreground">{t(`voiceSetup.journey.unavailable.${availability}`)}</p>}
      <p className="text-xs text-muted-foreground">{t("voiceSetup.journey.noFallback")}</p>
    </FormSection>
  );
}
