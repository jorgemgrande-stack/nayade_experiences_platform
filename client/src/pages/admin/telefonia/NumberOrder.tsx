/**
 * «Contratar un número»: zona o destino, número disponible, coste inicial y periódico, requisitos del titular y estado de la
 * solicitud. Sirve igual desde «Mis números» y desde el paso de número de WhatsApp AI (`module`). Antes de pedir se avisa de lo
 * que ocurre después: el número puede quedar reservado o pendiente de documentos y eso se verá en «Mis números».
 */
import { useState } from "react";
import { Loader2, PhoneCall, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { MODULE_LABELS, type ZadarmaModule } from "@shared/zadarma";
import { useI18n } from "@/i18n/I18nProvider";
import { COUNTRY_NAMES } from "@shared/zadarmaPolicy";
import { Field, Section, selectClass } from "./telefoniaUi";
import { DocsWizard } from "./DocsWizard";

/** Solo para los países que la política del servidor permite contratar desde Elephant (nunca España). Sin ninguno, no existe. */
export function NumberOrder({ countries, module, closedReason, onDone }: { countries: string[]; module?: ZadarmaModule; closedReason?: string | null; onDone?: () => void }) {
  const { t, locale, format } = useI18n();
  const money = (v: number | null | undefined, currency?: string) => format.currency(v, currency);
  const countryName = (c: string) => { try { return new Intl.DisplayNames([locale], { type: "region" }).of(c) ?? COUNTRY_NAMES[c] ?? c; } catch { return COUNTRY_NAMES[c] ?? c; } };
  const [country, setCountry] = useState(countries[0] ?? "");
  const utils = trpc.useUtils();
  const [dir, setDir] = useState("");
  const [pick, setPick] = useState("");
  const [sms, setSms] = useState(false);
  const [docGroup, setDocGroup] = useState<number | null>(null);
  const dest = trpc.zadarma.destinations.useQuery({ country }, { enabled: !!country, retry: false });
  const avail = trpc.zadarma.availableNumbers.useQuery({ directionId: dir }, { enabled: !!dir, retry: false });
  const order = trpc.zadarma.orderNumber.useMutation({
    onSuccess: (r) => { toast.success(module === "whatsapp" && r.outcome === "ordered" ? t("telefoniaB.order.sentWhatsapp") : (["ordered", "already_yours", "in_progress", "uncertain", "not_found"].includes(r.outcome) ? t(`telefoniaB.order.outcome.${r.outcome}`) : t("telefoniaB.order.sent"))); setPick(""); setDocGroup(null); void utils.zadarma.docGroups.invalidate(); void utils.zadarma.overview.invalidate(); void utils.zadarma.whatsappStep.invalidate(); onDone?.(); },
    onError: (e) => toastError(e),
  });
  const d = dest.data?.find((x) => x.id === dir);
  const n = avail.data?.find((x) => x.id === pick);
  if (!countries.length) return null;
  return (
    <Section icon={<ShoppingBag />} title={t("telefoniaB.order.title")} help={module ? t("telefoniaB.order.helpModule", { module: MODULE_LABELS[module] }) : t("telefoniaB.order.helpGeneral")}>
      <div className="grid gap-3 sm:grid-cols-2">
        {countries.length > 1 && (
          <Field label={t("telefoniaB.order.country")}>
            <select className={selectClass} value={country} onChange={(e) => { setCountry(e.target.value); setDir(""); setPick(""); setDocGroup(null); }}>
              {countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
            </select>
          </Field>
        )}
        <Field label={t("telefoniaB.order.zone")}>
          <select className={selectClass} value={dir} onChange={(e) => { setDir(e.target.value); setPick(""); setDocGroup(null); }}>
            <option value="">{t("telefoniaB.order.chooseZone")}</option>
            {dest.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        <Field label={t("telefoniaB.order.availableNumber")} hint={dir && avail.data?.length === 0 ? t("telefoniaB.order.noFree") : undefined}>
          <select className={selectClass} value={pick} onChange={(e) => setPick(e.target.value)} disabled={!dir || avail.isLoading}>
            <option value="">{avail.isLoading ? t("telefoniaB.order.searching") : t("telefoniaB.order.chooseNumber")}</option>
            {avail.data?.map((x) => <option key={x.id} value={x.id}>{x.e164}</option>)}
          </select>
        </Field>
      </div>
      {d && (
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
          <p><span className="font-medium">{t("telefoniaB.order.setupCost")}</span> {money(d.setupFee, d.currency)} · <span className="font-medium">{t("telefoniaB.order.monthlyFee")}</span> {money(d.monthlyFee, d.currency)}</p>
          {d.restrictions.upload.length > 0 || d.restrictions.specify.length > 0 ? (
            <div>
              <p className="font-medium">{t("telefoniaB.order.holderReqs")}</p>
              <ul className="list-disc pl-5 text-muted-foreground">
                {[...d.restrictions.upload, ...d.restrictions.specify].map((r) => <li key={r}>{r}</li>)}
              </ul>
              <p className="mt-1 text-xs text-muted-foreground">{t("telefoniaB.order.prepareDocs")}</p>
            </div>
          ) : <p className="text-muted-foreground">{t("telefoniaB.order.noDocsNeeded")}</p>}
          {d.receiveSms ? (
            <label className="flex items-center gap-2"><input type="checkbox" checked={sms} onChange={(e) => setSms(e.target.checked)} />{t("telefoniaB.order.enableSms")}</label>
          ) : <p className="text-xs text-muted-foreground">{t("telefoniaB.order.noSms")}</p>}
        </div>
      )}
      {d && d.restrictions.upload.length > 0 && <DocsWizard country={country} directionId={dir} value={docGroup} onChange={setDocGroup} />}
      {d && d.restrictions.upload.length > 0 && !docGroup && <p className="text-xs text-muted-foreground">{t("telefoniaB.order.needGroup")}</p>}
      {closedReason && <p role="status" className="rounded-md bg-muted/50 p-2 text-sm text-muted-foreground">{closedReason}</p>}
      <Button disabled={!n || order.isPending || !!closedReason || (!!d && d.restrictions.upload.length > 0 && !docGroup)} onClick={() => n && order.mutate({ directionId: dir, numberId: n.id, e164: n.e164, receiveSms: sms || undefined, docGroupId: docGroup ?? undefined, module, country })}>
        {order.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PhoneCall className="mr-2 h-4 w-4" />}{t("telefoniaB.order.request")}
      </Button>
    </Section>
  );
}
