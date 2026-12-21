/**
 * Pasos «Registrarte», «Contratar» y «Volver»: la empresa se registra ELLA MISMA en el proveedor con el enlace de socio de Big
 * Elephant y contrata directamente. Elephant no crea la cuenta, no contrata, no recarga y el enlace no da permisos de API.
 */
import { useState } from "react";
import { ExternalLink, Loader2, UserPlus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { SetupNotice } from "@/components/admin/connect/ModuleSetupFlow";
import { useI18n } from "@/i18n/I18nProvider";

export function PartnerRegistration({ open, issuedAt, contracted, simulated, onChange }: { open: boolean; issuedAt: string | null; contracted: boolean; simulated: boolean; onChange: () => void }) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const issue = trpc.zadarma.partnerRegistrationLink.useMutation({
    onSuccess: (r) => {
      setUrl(r.url);
      // El navegador puede bloquear la ventana: por eso el enlace también queda visible debajo
      if (!simulated) window.open(r.url, "_blank", "noopener,noreferrer");
      onChange();
    },
    onError: (e) => toastError(e),
  });
  const save = trpc.zadarma.saveOnboarding.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  if (!open) {
    return <SetupNotice title={t("telefoniaA.partner.notOpenTitle")}>{t("telefoniaA.partner.notOpenText")}</SetupNotice>;
  }
  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li><span className="font-medium text-foreground">{t("telefoniaA.partner.s1Title")}</span> {t("telefoniaA.partner.s1Text")}</li>
        <li><span className="font-medium text-foreground">{t("telefoniaA.partner.s2Title")}</span> {t("telefoniaA.partner.s2Text")}</li>
        <li><span className="font-medium text-foreground">{t("telefoniaA.partner.s3Title")}</span> {t("telefoniaA.partner.s3Text")}</li>
      </ol>
      <SetupNotice tone="warning" title={t("telefoniaA.partner.meaningTitle")}>{t("telefoniaA.partner.meaningText")}</SetupNotice>
      <div className="flex flex-wrap gap-2">
        <Button disabled={issue.isPending} onClick={() => issue.mutate()}>{issue.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserPlus className="mr-2 h-4 w-4" />}{issuedAt ? t("telefoniaA.partner.openAgain") : t("telefoniaA.partner.register")}</Button>
        <Button variant={contracted ? "outline" : "default"} disabled={save.isPending || !issuedAt || contracted} onClick={() => save.mutate({ contractedOnProvider: true, accountPath: "create" })}>{contracted ? t("telefoniaA.partner.confirmed") : simulated ? t("telefoniaA.partner.confirmSim") : t("telefoniaA.partner.confirm")}</Button>
      </div>
      {!issuedAt && <p className="text-xs text-muted-foreground">{t("telefoniaA.partner.openFirst")}</p>}
      {url && (
        <p className="break-all text-sm" role="status">{simulated ? t("telefoniaA.partner.fakeLink") : t("telefoniaA.partner.useLink")} <a className="inline-flex items-center gap-1 text-primary underline" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3 w-3" aria-hidden="true" />{url}</a></p>
      )}
    </div>
  );
}
