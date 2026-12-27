/**
 * Numeración española: la contrata la propia empresa en Zadarma, a su nombre. Aquí se explica qué hacer y Elephant la detecta
 * y la configura después. No se piden ni se suben documentos, y no hay enlaces al área privada del proveedor.
 */
import { CheckCircle2, FlaskConical, Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { useI18n } from "@/i18n/I18nProvider";
import { Section } from "./telefoniaUi";

export function ExternalContract({ simulated, onChange }: { simulated: boolean; onChange?: () => void }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const done = () => { void utils.zadarma.invalidate(); onChange?.(); };
  const save = trpc.zadarma.saveOnboarding.useMutation({ onError: (e) => toastError(e) });
  const sync = trpc.zadarma.syncNumbers.useMutation({ onSuccess: (r) => { toast.success(r.updated ? t("telefoniaA.external.foundNumbers", { n: r.updated }) : t("telefoniaA.external.noNumbersYet")); done(); }, onError: (e) => toastError(e) });
  const refresh = trpc.zadarma.refreshPanel.useMutation({ onSuccess: () => { toast.success(t("telefoniaA.external.refreshed")); done(); }, onError: (e) => toastError(e) });
  const simulate = trpc.zadarma.simulateExternalContract.useMutation({ onSuccess: (r) => { toast.success(t("telefoniaA.external.simulated", { number: r.e164 })); done(); }, onError: (e) => toastError(e) });
  const busy = sync.isPending || refresh.isPending || simulate.isPending;
  return (
    <Section icon={<Search />} title={t("telefoniaA.external.title")} help={t("telefoniaA.external.help")}>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>{t("telefoniaA.external.i1")}</li>
        <li>{t("telefoniaA.external.i2")}</li>
        <li>{t("telefoniaA.external.i3")}</li>
        <li>{t("telefoniaA.external.i4")}</li>
        <li>{t("telefoniaA.external.i5")}</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => { save.mutate({ waitingForNumber: true }); sync.mutate(); }}><CheckCircle2 className="mr-2 h-4 w-4" />{t(simulated ? "telefoniaA.external.contractedSim" : "telefoniaA.external.contracted")}</Button>
        <Button variant="outline" disabled={busy} onClick={() => sync.mutate()}>{sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}{t("telefoniaA.external.check")}</Button>
        <Button variant="outline" disabled={busy} onClick={() => refresh.mutate()}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaA.external.refresh")}</Button>
      </div>
      {simulated && (
        <div className="space-y-2 rounded-lg border border-dashed border-warning/60 p-3 text-sm">
          <p className="text-muted-foreground"><span className="font-medium text-foreground">{t("telefoniaA.external.onlyTestTitle")}</span> {t("telefoniaA.external.onlyTestText")}</p>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => simulate.mutate()}><FlaskConical className="mr-2 h-4 w-4" />{t("telefoniaA.external.simulate")}</Button>
        </div>
      )}
    </Section>
  );
}
