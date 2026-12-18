import { trpc } from "@/lib/trpc";
import { errorToastMessage } from "@/lib/errorMessage";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useI18n } from "@/i18n/I18nProvider";
import { DT_FULL } from "./shared/crmCommon";
import { CrmFormSection } from "./shared/ui/CrmUi";

type Purpose = "privacy" | "marketing_email" | "analytics";

/** CAP-07: consentimientos registrados de la solicitud (texto y versión, fecha, historial) con baja desde la ficha. */
export function LeadConsentsBlock({ leadId }: { leadId: number }) {
  const { t, format } = useI18n();
  const utils = trpc.useUtils();
  const { data } = trpc.crm.leads.consents.useQuery({ id: leadId });
  const withdraw = trpc.crm.leads.withdrawConsent.useMutation({
    onSuccess: (r) => {
      toast.success(t(r.explicitRefusal ? "crmLeads.consentOposicionOk" : "crmLeads.consentBajaOk"));
      utils.crm.leads.consents.invalidate({ id: leadId });
    },
    onError: (e) => toast.error(errorToastMessage(e)),
  });
  if (!data) return null;
  const label: Record<Purpose, string> = { privacy: t("crmLeads.consentPrivacy"), marketing_email: t("crmLeads.consentMarketing"), analytics: t("crmLeads.consentAnalytics") };
  const channel: Record<string, string> = { email_link: t("crmLeads.consentCanalEmail"), ficha: t("crmLeads.consentCanalFicha"), api: t("crmLeads.consentCanalApi") };
  return (
    <CrmFormSection title={t("crmLeads.consentimientos")} className="space-y-2">
      {!data.installed ? (
        <p className="text-sm text-muted-foreground">{t("crmLeads.consentNoInstalado")}</p>
      ) : (
        <>
          {data.records.length === 0 && <p className="text-sm text-muted-foreground">{t("crmLeads.consentSinRegistro")}</p>}
          <ul className="space-y-2">
            {data.records.map((r) => {
              const active = r.given && r.withdrawnAt === null;
              return (
                <li key={r.id} className="rounded-lg bg-foreground/[0.05] px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-foreground">{label[r.purpose as Purpose]}</span>
                    <span className={active ? "font-medium text-emerald-700" : "text-muted-foreground"}>
                      {r.withdrawnAt !== null ? t(r.given ? "crmLeads.consentRetirada" : "crmLeads.consentOposicionExpresa") : r.given ? t("crmLeads.consentDada") : t("crmLeads.consentNoDada")}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t("crmLeads.consentTexto", { v: r.textVersion })} · {format.dateTime(new Date(r.createdAt).toISOString(), DT_FULL)}
                    {r.withdrawnAt !== null && <> · {t(r.given ? "crmLeads.consentRetirada" : "crmLeads.consentOposicionExpresa")} {format.dateTime(new Date(r.withdrawnAt).toISOString(), DT_FULL)} ({channel[r.withdrawnChannel ?? "api"]})</>}
                  </div>
                  {active && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={withdraw.isPending} onClick={() => withdraw.mutate({ id: leadId, purpose: r.purpose as Purpose })}>{t("crmLeads.consentRetirar")}</Button>
                      {r.withdrawUrl && (
                        <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(r.withdrawUrl!).then(() => toast.success(t("crmLeads.consentEnlaceCopiado")))}>{t("crmLeads.consentCopiarEnlace")}</Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {(data.status.marketing_email === "none" || data.status.marketing_email === "not_ticked") && (
            <div className="rounded-lg border border-dashed px-3 py-2 text-sm">
              {data.status.marketing_email === "not_ticked" && <p className="text-xs text-muted-foreground">{t("crmLeads.consentSinMarcar")}</p>}
              <p className="text-xs text-muted-foreground">{t("crmLeads.consentOposicionAyuda")}</p>
              <Button className="mt-2" size="sm" variant="outline" disabled={withdraw.isPending} onClick={() => withdraw.mutate({ id: leadId, purpose: "marketing_email" })}>{t("crmLeads.consentOposicion")}</Button>
            </div>
          )}
          {data.records.length > 0 && <p className="text-xs text-muted-foreground">{t("crmLeads.consentPrueba")}</p>}
        </>
      )}
    </CrmFormSection>
  );
}
