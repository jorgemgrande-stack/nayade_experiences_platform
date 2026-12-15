/**
 * Panel de telefonía (/admin/atencion-comercial/telefonia). Lee la copia guardada en la empresa; solo consulta a Zadarma al
 * pulsar «Actualizar». Separa lo que factura Zadarma (saldo, tarifa, números, consumo) de las licencias de Big Elephant.
 */
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle, Loader2, PhoneCall, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { ACCOUNT_STATE_LABELS, NUMBERS_PATH, PBX_PATH, TELEPHONY_SETUP_PATH } from "@shared/zadarma";
import { UPGRADE_PATH } from "@shared/adminNav";
import { NumberStatusBadge, SimulatedBanner, money, when } from "./telefoniaUi";

type Panel = inferRouterOutputs<AppRouter>["zadarma"]["panel"];

const MISSING: Record<"never" | "no_permission" | "unavailable" | "ok", string> = {
  never: "Sin consultar todavía",
  no_permission: "Pendiente de permiso",
  unavailable: "Zadarma no respondió",
  ok: "—",
};

function Stat({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <dt className="text-xs uppercase text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold text-foreground">{value}</dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

function Block({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {help && <p className="text-sm text-muted-foreground">{help}</p>}
      </div>
      {children}
    </section>
  );
}

function Threshold({ current, currency }: { current: number | null; currency: string }) {
  const utils = trpc.useUtils();
  const [value, setValue] = useState<string | null>(null);
  const save = trpc.zadarma.setLowBalanceThreshold.useMutation({ onSuccess: () => { toast.success("Aviso guardado"); setValue(null); void utils.zadarma.panel.invalidate(); }, onError: (e) => toastError(e) });
  const text = value ?? (current == null ? "" : String(current));
  const n = text.trim() === "" ? null : Number(text.replace(",", "."));
  return (
    <div className="flex flex-wrap items-end gap-2 text-sm">
      <label className="space-y-1">
        <span className="block font-medium text-foreground">Avisarme si el saldo baja de ({currency})</span>
        <Input className="w-40" inputMode="decimal" value={text} onChange={(e) => setValue(e.target.value)} placeholder="Sin aviso" />
      </label>
      <Button size="sm" variant="outline" disabled={value === null || save.isPending || (n !== null && !(n >= 0))} onClick={() => save.mutate({ value: n })}>Guardar aviso</Button>
    </div>
  );
}

function Content({ d }: { d: Panel }) {
  const u = d.usage.value;
  const usage = (v: ReactNode) => (u ? v : MISSING[d.usage.status]);
  const t = d.tariff.value;
  return (
    <>
      {d.incidents.length > 0 && (
        <Block title="Incidencias de configuración">
          <ul className="space-y-1 text-sm">{d.incidents.map((i) => <li key={i.message} className={`flex gap-2 ${i.severity === "danger" ? "text-danger" : "text-warning"}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{i.message}</li>)}</ul>
        </Block>
      )}
      <Block title="Lo que factura Zadarma" help="Saldo, tarifa, números y consumo se pagan directamente a Zadarma. Big Elephant no los cobra.">
        <dl className="grid gap-2 sm:grid-cols-3">
          <Stat label="Saldo disponible" value={d.balance.amount == null ? MISSING[d.balance.status] : money(d.balance.amount, d.balance.currency)} note={d.balance.low ? "Por debajo de tu aviso: recarga en Zadarma." : "Se recarga en Zadarma."} />
          <Stat label="Tarifa actual" value={t ? t.name : MISSING[d.tariff.status]} note={t?.monthlyFee != null ? `${money(t.monthlyFee, t.currency)} al mes` : undefined} />
          <Stat label="Consumo del mes" value={usage(u?.cost.length ? u.cost.map((c) => money(c.amount, c.currency)).join(" + ") : "Sin consumo")} />
        </dl>
        <Threshold current={d.balance.threshold} currency={d.balance.currency} />
      </Block>
      <Block title="Licencias de Big Elephant" help="Van en tu suscripción de Big Elephant, aparte de lo que pagas a Zadarma.">
        <ul className="grid gap-1 text-sm sm:grid-cols-2">{d.licences.map((l) => <li key={l.module} className="flex justify-between gap-2 rounded-md border border-border p-2"><span>{l.label}</span><span className={l.licensed ? "text-success" : "text-muted-foreground"}>{l.licensed ? "Incluido" : "No incluido"}</span></li>)}</ul>
        <Button asChild size="sm" variant="outline"><Link href={UPGRADE_PATH}>Ver módulos y ampliaciones</Link></Button>
      </Block>
      <Block title="Llamadas y mensajes de este mes">
        <dl className="grid gap-2 sm:grid-cols-4">
          <Stat label="Entrantes" value={usage(u?.inbound)} />
          <Stat label="Salientes" value={usage(u?.outbound)} />
          <Stat label="Perdidas" value={usage(u?.missed)} />
          <Stat label="SMS enviados" value={d.sms ? d.sms.sent : "No incluido"} note={d.sms ? `Desde Elephant${d.sms.failed ? ` · ${d.sms.failed} rechazados` : ""}` : undefined} />
        </dl>
        {u && u.recent.length > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {u.recent.map((c) => <li key={c.id}>{when(c.startedAt)} · {c.direction === "in" ? "Entrante" : c.direction === "out" ? "Saliente" : "Interna"} · {c.from} → {c.to} · {c.disposition === "answered" ? `${c.seconds} s` : c.disposition === "missed" ? "perdida" : c.disposition === "busy" ? "ocupado" : "fallida"}</li>)}
          </ul>
        )}
      </Block>
      <Block title="Números contratados y sus servicios">
        {d.numbers.length === 0 ? <p className="text-sm text-muted-foreground">Aún no hay ningún número detectado.</p> : (
          <ul className="space-y-2">
            {d.numbers.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                <div>
                  <p className="font-medium text-foreground">{n.e164} <span className="font-normal text-muted-foreground">{n.destination ?? ""}</span></p>
                  <p className="text-muted-foreground">{n.services.length ? n.services.join(", ") : "Sin servicios"} · {money(n.monthlyFee, n.currency)}/mes en Zadarma{n.paidUntil ? ` · pagado hasta ${when(n.paidUntil)}` : ""}</p>
                </div>
                <NumberStatusBadge status={n.status} />
              </li>
            ))}
          </ul>
        )}
        <Button asChild size="sm" variant="outline"><Link href={NUMBERS_PATH}>Gestionar mis números</Link></Button>
      </Block>
      {d.pbx && (
        <Block title="Centralita">
          <p className="text-sm text-muted-foreground">{!d.pbx.configured ? "Sin configurar." : `${d.pbx.extensions} ${d.pbx.extensions === 1 ? "extensión" : "extensiones"} y ${d.pbx.groups} ${d.pbx.groups === 1 ? "grupo" : "grupos"}. ${d.pbx.appliedAt ? `Aplicada el ${when(d.pbx.appliedAt)}.` : "Hay cambios sin aplicar."}`}</p>
          <Button asChild size="sm" variant="outline"><Link href={PBX_PATH}>Abrir la centralita</Link></Button>
        </Block>
      )}
    </>
  );
}

export default function TelefoniaPanel() {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.panel.useQuery(undefined, { retry: false });
  const refresh = trpc.zadarma.refreshPanel.useMutation({ onSuccess: () => void utils.zadarma.invalidate(), onError: (e) => toastError(e) });
  const d = q.data;
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title="Telefonía" description="Cuenta, saldo, números, llamadas y servicios de teléfono de tu empresa." />
        {q.isLoading ? <PanelLoading /> : q.isError || !d ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <SimulatedBanner mode={d.mode} />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4 text-sm">
              <div>
                <p className="font-semibold text-foreground">{ACCOUNT_STATE_LABELS[d.connection.state]}</p>
                <p className="text-muted-foreground">{d.syncedAt ? `Última actualización: ${when(d.syncedAt)}` : "Aún no se ha consultado a Zadarma."}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant={d.connection.connected ? "outline" : "default"}><Link href={TELEPHONY_SETUP_PATH}>{d.connection.connected ? "Asistente de telefonía" : "Conectar la cuenta"}</Link></Button>
                <Button size="sm" variant="outline" disabled={!d.connection.connected || refresh.isPending} onClick={() => refresh.mutate()}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Actualizar</Button>
              </div>
            </div>
            <Content d={d} />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
