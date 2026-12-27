/**
 * Recorrido de contratación en España visto desde la empresa: qué está hecho, qué toca ahora y a quién (tú en Elephant, tú
 * directamente en Zadarma, Big Elephant o Elephant en automático). Solo usa datos de ESTA empresa; lo que no se puede comprobar
 * se dice, no se supone.
 */
import { CheckCircle2, Circle, CircleDot } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { PanelLoading, toastError } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { Section, money } from "./telefoniaUi";

export default function SpainJourneyCard() {
  const { t, locale } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.zadarma.spainJourney.useQuery(undefined, { retry: false });
  const request = trpc.zadarma.requestConnect.useMutation({
    onSuccess: (r) => { toast.success(t(r.created ? "telefoniaA.socios.requestSent" : "telefoniaA.socios.requestExists")); void utils.zadarma.spainJourney.invalidate(); },
    onError: (e) => toastError(e),
  });
  if (q.isLoading) return <PanelLoading />;
  if (q.error || !q.data) return null;
  const d = q.data;
  return (
    <Section title={t("telefoniaA.socios.journeyTitle")} help={t("telefoniaA.socios.journeyHelp")}>
      <ol className="space-y-2">
        {d.steps.map((s) => (
          <li key={s.id} className="flex items-start gap-3 text-sm">
            {s.state === "done" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : s.state === "current" ? <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
              <p className="font-medium text-foreground">{s.n}. {t(`telefoniaA.socios.step.${s.id}`)}</p>
              <p className="text-xs text-muted-foreground">
                {t(`telefoniaA.socios.owner.${s.owner}`)} · {t(`telefoniaA.socios.verification.${s.verification}`)}
                {s.state !== "done" && !s.known ? ` · ${t("telefoniaA.socios.unknownStep")}` : ""}
              </p>
            </div>
            <StatusBadge tone={s.state === "done" ? "success" : s.state === "current" ? "info" : "neutral"}>{t(`telefoniaA.socios.state.${s.state}`)}</StatusBadge>
          </li>
        ))}
      </ol>
      {d.steps[0]?.state !== "done" && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{t("telefoniaA.socios.requestConnectHelp")}</p>
          <Button size="sm" disabled={request.isPending} onClick={() => request.mutate({ locale: locale === "de" ? "de" : "es" })}>{t("telefoniaA.socios.requestConnect")}</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t("telefoniaA.socios.numbersLine", { total: d.numbers.total, active: d.numbers.active })}
        {d.balance != null ? ` ${t("telefoniaA.socios.balanceLine", { amount: money(d.balance, d.currency ?? "EUR") })}` : ""}
      </p>
    </Section>
  );
}
