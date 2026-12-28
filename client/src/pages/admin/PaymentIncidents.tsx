/** Cobros con incidencia (/admin/pagos/incidencias): solo lectura, para la administración de la empresa. */
import AdminLayout from "@/components/AdminLayout";
import { useFormat, useI18n } from "@/i18n/I18nProvider";
import { useMoney } from "@/lib/useMoney";
import { trpc } from "@/lib/trpc";

export default function PaymentIncidents() {
  const { t } = useI18n();
  const money = useMoney();
  const format = useFormat();
  const { data, isLoading, isError } = trpc.notifications.paymentIncidentList.useQuery(undefined, { refetchInterval: 60_000 });
  const columns = ["company", "date", "order", "amount", "gateway", "type", "state", "attempts", "lastError", "action"] as const;

  return (
    <AdminLayout>
      <div className="space-y-4 p-4 md:p-6">
        <header>
          <h1 className="text-2xl font-semibold">{t("paymentIncidents.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("paymentIncidents.intro")}</p>
        </header>
        {isLoading && <p>{t("paymentIncidents.loading")}</p>}
        {isError && <p role="alert">{t("paymentIncidents.error")}</p>}
        {data && data.length === 0 && <p>{t("paymentIncidents.empty")}</p>}
        {data && data.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  {columns.map((c) => <th key={c} scope="col" className="p-2 font-medium">{t(`paymentIncidents.col.${c}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.map((i) => (
                  <tr key={i.id} className="border-b align-top last:border-0">
                    <td className="p-2">{i.company}</td>
                    <td className="whitespace-nowrap p-2">{format.date(new Date(i.date))}</td>
                    <td className="p-2 font-mono">{i.order}</td>
                    <td className="whitespace-nowrap p-2">{i.amountCents == null ? "—" : money.eur(i.amountCents / 100)}</td>
                    <td className="p-2">{i.gateway === "stripe" ? "Stripe" : i.gateway === "redsys" ? "Redsys" : "—"}</td>
                    <td className={`p-2 ${i.priority <= 3 ? "font-semibold text-destructive" : ""}`}>{t(`paymentIncidents.type.${i.type}`)}</td>
                    <td className="p-2">{t(`paymentIncidents.state.${i.state}`)}</td>
                    <td className="p-2">{i.attempts ?? "—"}</td>
                    <td className="max-w-xs break-words p-2">{i.lastError ?? "—"}</td>
                    <td className="max-w-xs p-2">{t(`paymentIncidents.action.${i.type}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
