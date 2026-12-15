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
import { Field, Section, money, selectClass } from "./telefoniaUi";

const SORTS: Array<[DestinationSort, string]> = [["name", "Nombre"], ["monthly_asc", "Cuota mensual: de menor a mayor"], ["monthly_desc", "Cuota mensual: de mayor a menor"], ["setup_asc", "Alta: de menor a mayor"]];

function Source({ meta }: { meta: { sourceLabel: string; notice: string; readAt: string } }) {
  return (
    <div className="space-y-1 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
      <p><span className="font-medium text-foreground">Origen:</span> {meta.sourceLabel}.</p>
      <p>{meta.notice}</p>
      <p>Consultado: {new Date(meta.readAt).toLocaleString("es-ES")}</p>
    </div>
  );
}

function Destinations({ country }: { country: string }) {
  const q = trpc.zadarma.catalogDestinations.useQuery({ country }, { retry: false });
  const [f, setF] = useState({ text: "", smsOnly: false, hideToll: false, noDocuments: false, maxMonthly: "", sort: "name" as DestinationSort });
  const rows = useMemo(
    () => filterDestinations(q.data?.destinations ?? [], { text: f.text, smsOnly: f.smsOnly, hideToll: f.hideToll, noDocuments: f.noDocuments, maxMonthly: f.maxMonthly.trim() === "" ? null : Number(f.maxMonthly.replace(",", ".")), sort: f.sort }),
    [q.data, f],
  );
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Consultando el catálogo…</p>;
  if (q.isError || !q.data) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const cheapest = cheapestMonthly(q.data.destinations);
  return (
    <div className="space-y-3">
      <Source meta={q.data.meta} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Buscar por zona o prefijo"><Input value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder="Madrid, 91…" maxLength={40} /></Field>
        <Field label="Ordenar"><select className={selectClass} value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as DestinationSort })}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Cuota mensual máxima"><Input inputMode="decimal" value={f.maxMonthly} onChange={(e) => setF({ ...f, maxMonthly: e.target.value })} placeholder="Sin límite" maxLength={8} /></Field>
        <fieldset className="space-y-1 text-sm"><legend className="font-medium text-foreground">Mostrar solo</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.smsOnly} onChange={(e) => setF({ ...f, smsOnly: e.target.checked })} />Con SMS entrante</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.hideToll} onChange={(e) => setF({ ...f, hideToll: e.target.checked })} />Sin números de cobro revertido</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.noDocuments} onChange={(e) => setF({ ...f, noDocuments: e.target.checked })} />Sin documentación del titular</label>
        </fieldset>
      </div>
      <p className="text-sm text-muted-foreground" role="status">{rows.length} de {q.data.destinations.length} destinos{cheapest !== null ? ` · cuota mensual desde ${money(cheapest, q.data.destinations[0]?.currency)}` : ""}</p>
      {rows.length === 0 ? <SetupNotice>Ningún destino cumple los filtros.</SetupNotice> : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <caption className="sr-only">Destinos de numeración del país elegido</caption>
            <thead className="bg-muted/40 text-xs uppercase text-muted-foreground"><tr><th scope="col" className="p-2">Destino</th><th scope="col" className="p-2">Mensual</th><th scope="col" className="p-2">Alta</th><th scope="col" className="p-2">Qué incluye</th><th scope="col" className="p-2">Documentación</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id} className="border-t border-border align-top">
                  <th scope="row" className="p-2 font-medium text-foreground">{d.name}{d.areaCode ? <span className="font-normal text-muted-foreground"> · {d.areaCode}</span> : null}</th>
                  <td className="p-2">{money(d.monthlyFee, d.currency)}</td>
                  <td className="p-2">{money(d.setupFee, d.currency)}</td>
                  <td className="space-x-1 p-2">{d.receiveSms && <StatusBadge tone="info">SMS</StatusBadge>}{d.isToll && <StatusBadge tone="warning">Cobro revertido</StatusBadge>}{!d.receiveSms && !d.isToll && <span className="text-muted-foreground">Voz</span>}</td>
                  <td className="p-2 text-muted-foreground">{d.documents.length || d.data.length ? <ul className="list-disc pl-4">{[...d.documents, ...d.data].map((x) => <li key={x}>{x}</li>)}</ul> : "No pide"}</td>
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
  const q = trpc.zadarma.catalogTariffs.useQuery(undefined, { retry: false });
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Consultando las tarifas…</p>;
  if (q.isError || !q.data) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const { plans, packages, currency, meta } = q.data;
  return (
    <div className="space-y-3">
      <Source meta={meta} />
      <h3 className="text-sm font-semibold text-foreground">Tarifas ({plans.length})</h3>
      <ul className="grid gap-2 sm:grid-cols-2">{plans.map((p) => <li key={p.id} className="rounded-lg border border-border p-3 text-sm"><span className="font-medium text-foreground">{p.name}</span><span className="block text-muted-foreground">{p.monthlyFee === null ? "Cuota no informada" : p.monthlyFee === 0 ? "Sin cuota" : `${money(p.monthlyFee, currency)}${p.days ? ` cada ${p.days} días` : ""}`}</span></li>)}</ul>
      <h3 className="text-sm font-semibold text-foreground">Paquetes ({packages.length})</h3>
      <ul className="space-y-2">{packages.map((p) => (
        <li key={p.id} className="rounded-lg border border-border p-3 text-sm"><span className="font-medium text-foreground">{p.name}</span>
          <ul className="mt-1 divide-y divide-border">{p.plans.map((t) => <li key={t.id} className="flex flex-wrap justify-between gap-2 py-1"><span>{t.name}</span><span className="text-muted-foreground">{money(t.monthlyFee, currency)} al mes{t.annualFee !== null ? ` · ${money(t.annualFee, currency)} al año` : ""}</span></li>)}</ul>
        </li>
      ))}</ul>
    </div>
  );
}

export function Catalogo({ onSeen, seen }: { onSeen: () => void; seen: boolean }) {
  const countries = trpc.zadarma.catalogCountries.useQuery(undefined, { retry: false });
  const [tab, setTab] = useState<"numeracion" | "tarifas">("numeracion");
  const [country, setCountry] = useState("");
  const list = countries.data?.countries ?? [];
  const chosen = list.find((c) => c.iso === country);
  return (
    <div className="space-y-3">
      <SetupNotice title="Solo consulta">Aquí no se contrata nada. Comparas, decides y contratas tú directamente en la web del proveedor.</SetupNotice>
      <div role="tablist" aria-label="Catálogo" className="flex gap-2">
        {([["numeracion", "Numeración por país", <Globe2 key="g" className="mr-2 h-4 w-4" />], ["tarifas", "Tarifas y paquetes", <ListChecks key="l" className="mr-2 h-4 w-4" />]] as const).map(([id, label, icon]) => (
          <Button key={id} role="tab" aria-selected={tab === id} size="sm" variant={tab === id ? "default" : "outline"} onClick={() => setTab(id)}>{icon}{label}</Button>
        ))}
      </div>
      {tab === "tarifas" ? <Tariffs /> : countries.isLoading ? <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" />Consultando países…</p> : countries.isError ? <PanelError error={countries.error} onRetry={() => countries.refetch()} /> : (
        <Section icon={<Info />} title="Elige un país" help={`${list.length} países con numeración.`}>
          <Field label="País"><select className={selectClass} value={country} onChange={(e) => setCountry(e.target.value)}><option value="">Elige un país</option>{list.map((c) => <option key={c.iso} value={c.iso}>{c.name} (+{c.dialCode})</option>)}</select></Field>
          {chosen?.directContractNote && <SetupNotice title={chosen.name}>{chosen.directContractNote}</SetupNotice>}
          {country && <Destinations key={country} country={country} />}
        </Section>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={seen ? "outline" : "default"} onClick={onSeen}>{seen ? "Catálogo visto" : "He visto el catálogo: continuar"}</Button>
        {!seen && <Button size="sm" variant="ghost" onClick={onSeen}>Saltar este paso</Button>}
      </div>
    </div>
  );
}
