/**
 * Paso «Explorar numeración y tarifas»: consulta y comparación de solo lectura del catálogo del proveedor antes de decidir.
 * No se contrata nada desde aquí: la contratación la hace la propia empresa en el proveedor. Siempre se indica de dónde salen
 * los datos y que son orientativos.
 */
import { useMemo, useState } from "react";
import { Globe2, Info, ListChecks, Loader2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelError } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { SetupNotice } from "@/components/admin/connect/ModuleSetupFlow";
import { cheapestMonthly, filterDestinations, type DestinationSort } from "@shared/zadarmaCatalog";
import { Field, Section, selectClass } from "./telefoniaUi";
import { useI18n } from "@/i18n/I18nProvider";

const SORTS: Array<[DestinationSort, string]> = [["name", "telefoniaB.catalog.sortName"], ["monthly_asc", "telefoniaB.catalog.sortMonthlyAsc"], ["monthly_desc", "telefoniaB.catalog.sortMonthlyDesc"], ["setup_asc", "telefoniaB.catalog.sortSetupAsc"]];

function Source({ meta }: { meta: { sourceLabel: string; notice: string; readAt: string } }) {
  const { t, format } = useI18n();
  return (
    <div className="space-y-1 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
      <p><span className="font-medium text-foreground">{t("telefoniaB.catalog.sourceLabel")}</span> {meta.sourceLabel}.</p>
      <p>{meta.notice}</p>
      <p>{t("telefoniaB.catalog.readAt", { date: format.dateTime(new Date(meta.readAt), { dateStyle: "short", timeStyle: "medium" }) })}</p>
    </div>
  );
}

function Destinations({ country }: { country: string }) {
  const { t, format } = useI18n();
  const money = (v: number | null | undefined, currency?: string) => format.currency(v, currency);
  const q = trpc.zadarma.catalogDestinations.useQuery({ country }, { retry: false });
  const [f, setF] = useState({ text: "", smsOnly: false, hideToll: false, noDocuments: false, maxMonthly: "", sort: "name" as DestinationSort });
  const rows = useMemo(
    () => filterDestinations(q.data?.destinations ?? [], { text: f.text, smsOnly: f.smsOnly, hideToll: f.hideToll, noDocuments: f.noDocuments, maxMonthly: f.maxMonthly.trim() === "" ? null : Number(f.maxMonthly.replace(",", ".")), sort: f.sort }),
    [q.data, f],
  );
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />{t("telefoniaB.catalog.loadingCatalog")}</p>;
  if (q.isError || !q.data) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const cheapest = cheapestMonthly(q.data.destinations);
  return (
    <div className="space-y-3">
      <Source meta={q.data.meta} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("telefoniaB.catalog.searchLabel")}><Input value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder={t("telefoniaB.catalog.searchPlaceholder")} maxLength={40} /></Field>
        <Field label={t("telefoniaB.catalog.sortLabel")}><select className={selectClass} value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as DestinationSort })}>{SORTS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></Field>
        <Field label={t("telefoniaB.catalog.maxMonthlyLabel")}><Input inputMode="decimal" value={f.maxMonthly} onChange={(e) => setF({ ...f, maxMonthly: e.target.value })} placeholder={t("telefoniaB.catalog.noLimit")} maxLength={8} /></Field>
        <fieldset className="space-y-1 text-sm"><legend className="font-medium text-foreground">{t("telefoniaB.catalog.showOnly")}</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.smsOnly} onChange={(e) => setF({ ...f, smsOnly: e.target.checked })} />{t("telefoniaB.catalog.smsOnly")}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.hideToll} onChange={(e) => setF({ ...f, hideToll: e.target.checked })} />{t("telefoniaB.catalog.hideToll")}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.noDocuments} onChange={(e) => setF({ ...f, noDocuments: e.target.checked })} />{t("telefoniaB.catalog.noDocuments")}</label>
        </fieldset>
      </div>
      <p className="text-sm text-muted-foreground" role="status">{t("telefoniaB.catalog.count", { shown: rows.length, total: q.data.destinations.length })}{cheapest !== null ? t("telefoniaB.catalog.cheapestFrom", { price: money(cheapest, q.data.destinations[0]?.currency) }) : ""}</p>
      {rows.length === 0 ? <SetupNotice>{t("telefoniaB.catalog.noMatch")}</SetupNotice> : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <caption className="sr-only">{t("telefoniaB.catalog.tableCaption")}</caption>
            <thead className="bg-muted/40 text-xs uppercase text-muted-foreground"><tr><th scope="col" className="p-2">{t("telefoniaB.catalog.colDestination")}</th><th scope="col" className="p-2">{t("telefoniaB.catalog.colMonthly")}</th><th scope="col" className="p-2">{t("telefoniaB.catalog.colSetup")}</th><th scope="col" className="p-2">{t("telefoniaB.catalog.colIncludes")}</th><th scope="col" className="p-2">{t("telefoniaB.catalog.colDocuments")}</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="border-t border-border align-top">
                  <th scope="row" className="p-2 font-medium text-foreground">{d.name}{d.areaCode ? <span className="font-normal text-muted-foreground"> · {d.areaCode}</span> : null}</th>
                  <td className="p-2">{money(d.monthlyFee, d.currency)}</td>
                  <td className="p-2">{money(d.setupFee, d.currency)}</td>
                  <td className="space-x-1 p-2">{d.receiveSms && <StatusBadge tone="info">{t("telefoniaB.catalog.badgeSms")}</StatusBadge>}{d.isToll && <StatusBadge tone="warning">{t("telefoniaB.catalog.badgeToll")}</StatusBadge>}{!d.receiveSms && !d.isToll && <span className="text-muted-foreground">{t("telefoniaB.catalog.voice")}</span>}</td>
                  <td className="p-2 text-muted-foreground">{d.documents.length || d.data.length ? <ul className="list-disc pl-4">{[...d.documents, ...d.data].map((x) => <li key={x}>{x}</li>)}</ul> : t("telefoniaB.catalog.noneRequired")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Tariffs() {
  const { t, format } = useI18n();
  const q = trpc.zadarma.catalogTariffs.useQuery(undefined, { retry: false });
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />{t("telefoniaB.catalog.loadingTariffs")}</p>;
  if (q.isError || !q.data) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const { plans, packages, currency, meta } = q.data;
  const money = (v: number | null | undefined, cur?: string) => format.currency(v, cur);
  return (
    <div className="space-y-3">
      <Source meta={meta} />
      <h3 className="text-sm font-semibold text-foreground">{t("telefoniaB.catalog.tariffsTitle", { n: plans.length })}</h3>
      <ul className="grid gap-2 sm:grid-cols-2">{plans.map((p) => <li key={p.id} className="rounded-lg border border-border p-3 text-sm"><span className="font-medium text-foreground">{p.name}</span><span className="block text-muted-foreground">{p.monthlyFee === null ? t("telefoniaB.catalog.feeUnknown") : p.monthlyFee === 0 ? t("telefoniaB.catalog.feeNone") : p.days ? t("telefoniaB.catalog.everyDays", { price: money(p.monthlyFee, currency), days: p.days }) : money(p.monthlyFee, currency)}</span></li>)}</ul>
      <h3 className="text-sm font-semibold text-foreground">{t("telefoniaB.catalog.packagesTitle", { n: packages.length })}</h3>
      <ul className="space-y-2">{packages.map((p) => (
        <li key={p.id} className="rounded-lg border border-border p-3 text-sm"><span className="font-medium text-foreground">{p.name}</span>
          <ul className="mt-1 divide-y divide-border">{p.plans.map((pl) => <li key={pl.id} className="flex flex-wrap justify-between gap-2 py-1"><span>{pl.name}</span><span className="text-muted-foreground">{t("telefoniaB.catalog.perMonth", { price: money(pl.monthlyFee, currency) })}{pl.annualFee !== null ? t("telefoniaB.catalog.perYear", { price: money(pl.annualFee, currency) }) : ""}</span></li>)}</ul>
        </li>
      ))}</ul>
    </div>
  );
}

export function Catalogo({ onSeen, seen }: { onSeen: () => void; seen: boolean }) {
  const { t } = useI18n();
  const countries = trpc.zadarma.catalogCountries.useQuery(undefined, { retry: false });
  const [tab, setTab] = useState<"numeracion" | "tarifas">("numeracion");
  const [country, setCountry] = useState("");
  const list = countries.data?.countries ?? [];
  const chosen = list.find((c) => c.iso === country);
  return (
    <div className="space-y-3">
      <SetupNotice title={t("telefoniaB.catalog.noticeTitle")}>{t("telefoniaB.catalog.noticeBody")}</SetupNotice>
      <div role="tablist" aria-label={t("telefoniaB.catalog.tablistLabel")} className="flex gap-2">
        {([["numeracion", t("telefoniaB.catalog.tabNumbering"), <Globe2 key="g" className="mr-2 h-4 w-4" />], ["tarifas", t("telefoniaB.catalog.tabTariffs"), <ListChecks key="l" className="mr-2 h-4 w-4" />]] as const).map(([id, label, icon]) => (
          <Button key={id} role="tab" aria-selected={tab === id} size="sm" variant={tab === id ? "default" : "outline"} onClick={() => setTab(id)}>{icon}{label}</Button>
        ))}
      </div>
      {tab === "tarifas" ? <Tariffs /> : countries.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />{t("telefoniaB.catalog.loadingCountries")}</p> : countries.isError ? <PanelError error={countries.error} onRetry={() => countries.refetch()} /> : (
        <Section icon={<Info />} title={t("telefoniaB.catalog.chooseCountryTitle")} help={t("telefoniaB.catalog.countriesHelp", { n: list.length })}>
          <Field label={t("telefoniaB.catalog.countryLabel")}><select className={selectClass} value={country} onChange={(e) => setCountry(e.target.value)}><option value="">{t("telefoniaB.catalog.chooseCountryTitle")}</option>{list.map((c) => <option key={c.iso} value={c.iso}>{c.name} (+{c.dialCode})</option>)}</select></Field>
          {chosen?.directContractNote && <SetupNotice title={chosen.name}>{chosen.directContractNote}</SetupNotice>}
          {country && <Destinations key={country} country={country} />}
        </Section>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={seen ? "outline" : "default"} onClick={onSeen}>{seen ? t("telefoniaB.catalog.seen") : t("telefoniaB.catalog.seeAndContinue")}</Button>
        {!seen && <Button size="sm" variant="ghost" onClick={onSeen}>{t("telefoniaB.catalog.skip")}</Button>}
      </div>
    </div>
  );
}
