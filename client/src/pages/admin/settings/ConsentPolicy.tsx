import { useEffect, useState } from "react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n/I18nProvider";
import { errorToastMessage } from "@/lib/errorMessage";
import { trpc } from "@/lib/trpc";

/** CAP-07: política del registro de consentimientos (conservación sin decidir y destinos cerrados de serie). Guardar exige permiso de administración. */
export default function ConsentPolicy() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.crm.leads.consentPolicy.useQuery();
  const save = trpc.crm.leads.setConsentPolicy.useMutation({
    onSuccess: () => {
      toast.success(t("crmLeads.consentPolGuardada"));
      void utils.crm.leads.consentPolicy.invalidate();
    },
    onError: (e) => toast.error(errorToastMessage(e)),
  });
  const [months, setMonths] = useState("");
  const [newsletter, setNewsletter] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    setMonths(q.data.retentionMonths === null ? "" : String(q.data.retentionMonths));
    setNewsletter(q.data.destinations.newsletter);
    setAnalytics(q.data.destinations.analytics);
  }, [q.data]);
  return (
    <AdminLayout>
      <div className="space-y-4">
        <PanelPageHeader title={t("crmLeads.consentPolTitulo")} description={t("crmLeads.consentPolDesc")} />
        {q.isLoading ? (
          <PanelLoading />
        ) : q.error ? (
          <PanelError error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <div data-be="cfg-consent" className="max-w-xl space-y-4">
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t("crmLeads.consentPolRetencion")}</span>
              <Input type="number" min={1} max={240} value={months} onChange={(e) => setMonths(e.target.value)} />
              <span className="block text-xs text-muted-foreground">{t("crmLeads.consentPolRetencionAyuda")}</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={newsletter} onChange={(e) => setNewsletter(e.target.checked)} />
              <span>{t("crmLeads.consentPolNewsletter")}</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" checked={analytics} onChange={(e) => setAnalytics(e.target.checked)} />
              <span>{t("crmLeads.consentPolAnalytics")}</span>
            </label>
            <Button disabled={save.isPending} onClick={() => save.mutate({ retentionMonths: months.trim() === "" ? null : Number(months), destinations: { newsletter, analytics } })}>
              {t("crmLeads.consentPolGuardar")}
            </Button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
