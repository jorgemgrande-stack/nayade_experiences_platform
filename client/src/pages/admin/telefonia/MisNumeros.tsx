/**
 * Mis números (/admin/atencion-comercial/mis-numeros): el punto común de la numeración de la empresa. Consulta, contrata,
 * sigue el alta y asigna cada número a Voice, WhatsApp AI, Centralita o SMS. Quitar una asignación nunca libera el número ni
 * interrumpe los demás módulos.
 */
import { useState } from "react";
import { Link } from "wouter";
import { ChevronDown, Hash, Loader2, PhoneForwarded, RefreshCw } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { PanelEmpty, PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { MODULE_LABELS, ORDER_STATE_LABELS, PBX_PATH, SMS_PATH, TELEPHONY_PATH, TELEPHONY_SETUP_PATH, ZADARMA_MODULES, eligibleFor, type ZadarmaModule, type ZadarmaNumber } from "@shared/zadarma";
import { AccountPanel } from "./AccountPanel";
import { NumberOrder } from "./NumberOrder";
import { ExternalContract } from "./ExternalContract";
import { NumberStatusBadge, Section, SimulatedBanner, money, when } from "./telefoniaUi";

const CAP_LABELS: Array<[keyof ZadarmaNumber["capabilities"], string]> = [["voiceIn", "Recibe llamadas"], ["voiceOut", "Llama"], ["smsOut", "Envía SMS"], ["smsIn", "Recibe SMS"]];

/** Pantalla donde se gestiona cada módulo (esta ficha solo reparte el número; el resto se hace allí). */
const MODULE_PAGES: Record<ZadarmaModule, { path: string; what: string }> = {
  voice: { path: "/admin/atencion-comercial/agente-ia/puesta-en-marcha", what: "elegir a quién pasa la conversación y ver qué falta para recibir llamadas" },
  whatsapp: { path: "/admin/atencion-comercial/whatsapp-business", what: "ver el estado de la activación en Meta, que es un paso aparte" },
  pbx: { path: PBX_PATH, what: "extensiones, grupo de atención y a dónde irá una llamada" },
  sms: { path: SMS_PATH, what: "enviar mensajes y ver el historial" },
};

function NumberCard({ n, allowed, simulated, readOnly, onChange }: { n: ZadarmaNumber; allowed: Record<ZadarmaModule, boolean>; simulated: boolean; readOnly?: boolean; onChange: () => void }) {
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  const unassign = trpc.zadarma.unassign.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  const autorenew = trpc.zadarma.setAutorenew.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  const mine = new Set(n.assignments.map((a) => a.module));
  return (
    <li className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold text-foreground">{n.e164}{simulated && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 align-middle text-xs font-medium text-warning">Número de prueba</span>}</p>
          <p className="text-sm text-muted-foreground">{n.destination ?? "—"} · {money(n.monthlyFee, n.currency)}/mes{n.paidUntil ? ` · pagado hasta ${when(n.paidUntil)}` : ""}</p>
        </div>
        <NumberStatusBadge status={n.status} />
      </div>
      {n.documents.state === "missing" && <p className="rounded-md bg-warning/10 p-2 text-sm">Faltan documentos del titular. Zadarma no activará el número hasta recibirlos{n.documents.note ? `: ${n.documents.note}` : "."}</p>}
      {n.documents.state === "rejected" && <p className="rounded-md bg-destructive/10 p-2 text-sm">Zadarma ha rechazado la documentación{n.documents.note ? `: ${n.documents.note}` : "."}</p>}
      <ul className="flex flex-wrap gap-1.5 text-xs">
        {CAP_LABELS.map(([k, label]) => (
          <li key={k} className={n.capabilities[k] ? "rounded-full bg-success/10 px-2 py-0.5 text-success" : "rounded-full bg-muted px-2 py-0.5 text-muted-foreground line-through"}>{label}</li>
        ))}
      </ul>
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">Usado en: <span className="font-normal text-muted-foreground">{mine.size ? ZADARMA_MODULES.filter((m) => mine.has(m)).map((m) => MODULE_LABELS[m]).join(", ") : "ningún módulo todavía"}</span></p>
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Módulos de ${n.e164}`}>
          {ZADARMA_MODULES.filter((m) => allowed[m]).map((m) => {
            const el = eligibleFor(m, n);
            const on = mine.has(m);
            const blocked = !on && n.status === "active" && !el.ok;
            return (
              <Button key={m} size="sm" variant={on ? "default" : "outline"} aria-pressed={on} disabled={readOnly || blocked || assign.isPending || unassign.isPending} title={blocked && !el.ok ? el.reason : undefined}
                aria-label={on ? `${MODULE_LABELS[m]}: en uso. Pulsa para quitarlo de este número` : blocked ? `${MODULE_LABELS[m]}: no disponible para este número` : `Asignar este número a ${MODULE_LABELS[m]}`}
                onClick={() => (on ? unassign.mutate({ numberId: n.id, module: m }) : assign.mutate({ numberId: n.id, module: m, target: null }))}>
                {on ? "✓ " : blocked ? "— " : "+ "}{MODULE_LABELS[m]}{on ? " (en uso)" : ""}
              </Button>
            );
          })}
        </div>
        {ZADARMA_MODULES.filter((m) => allowed[m] && !mine.has(m) && n.status === "active" && !eligibleFor(m, n).ok).map((m) => <p key={m} className="text-xs text-warning">{MODULE_LABELS[m]} no está disponible en este número: {(eligibleFor(m, n) as { reason: string }).reason}</p>)}
        {n.status !== "active" && <p className="text-xs text-muted-foreground">El número está en trámite. Cuando esté activo podrás ver aquí qué módulos puede usar.</p>}
        {mine.size > 0 && !readOnly && (
          <ul className="space-y-1 text-sm" aria-label={`Qué puedes gestionar de ${n.e164}`}>
            {ZADARMA_MODULES.filter((m) => mine.has(m) && allowed[m]).map((m) => (
              <li key={m}><Link href={MODULE_PAGES[m].path} className="font-medium text-primary underline">Abrir {MODULE_LABELS[m]}</Link> <span className="text-muted-foreground">para {MODULE_PAGES[m].what}.</span></li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">«+» = disponible para asignar · «✓» = en uso · «—» = no compatible. Quitar un módulo no da de baja el número ni afecta a los demás.</p>
      </div>
      {n.status === "active" && !readOnly && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={n.autoRenew} onChange={(e) => autorenew.mutate({ numberId: n.id, on: e.target.checked })} />Renovar automáticamente</label>
          <p className="text-xs text-muted-foreground">Desde esta ficha: repartir el número entre módulos y activar la renovación. La baja del número y la recarga de saldo no están disponibles en el panel en esta fase.</p>
        </div>
      )}
    </li>
  );
}

function Matrix() {
  const [open, setOpen] = useState(false);
  const q = trpc.zadarma.matrix.useQuery(undefined, { enabled: open, retry: false });
  const READY: Record<string, string> = { implemented: "Implementado", simulated: "Probado con simulación", prepared: "Preparado", pending_validation: "Pendiente de validación real", out_of_scope: "Fuera de alcance" };
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        Qué ofrece Zadarma y en qué estado está cada servicio <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (q.isLoading ? <PanelLoading /> : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead><tr className="border-b text-muted-foreground"><th className="py-1 pr-2">Servicio</th><th className="pr-2">Estado</th><th>Nota</th></tr></thead>
            <tbody>{q.data?.map((r) => <tr key={r.service} className="border-b align-top"><td className="py-1.5 pr-2 font-medium">{r.service}</td><td className="pr-2">{READY[r.readiness]}</td><td className="text-muted-foreground">{r.note}</td></tr>)}</tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

export default function MisNumeros() {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const orders = trpc.zadarma.orders.useQuery(undefined, { retry: false, enabled: q.isSuccess });
  const sync = trpc.zadarma.syncNumbers.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const reconcile = trpc.zadarma.reconcileOrder.useMutation({ onSuccess: () => void refresh(), onError: (e) => toastError(e) });
  const refresh = async () => { await Promise.all([utils.zadarma.overview.invalidate(), utils.zadarma.orders.invalidate()]); };
  const d = q.data;
  const allowed = { voice: !!d?.access.voice.allowed, whatsapp: !!d?.access.whatsapp.allowed, pbx: !!d?.access.pbx.allowed, sms: !!d?.access.sms.allowed } as Record<ZadarmaModule, boolean>;
  const open = orders.data?.filter((o) => o.state === "uncertain" || o.state === "submitting") ?? [];
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <PanelPageHeader className="mb-0" icon={<Hash />} title="Mis números" description="Los números de teléfono de tu empresa, en un solo sitio. Un número puede servir a varios servicios; las llamadas entrantes las contesta uno solo: Voice o la Centralita." />
        {q.isLoading ? <PanelLoading /> : q.isError || !d ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <SimulatedBanner mode={d.mode} />
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm"><Link href={TELEPHONY_SETUP_PATH}>Asistente de telefonía</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={TELEPHONY_PATH}>Panel de telefonía</Link></Button>
            </div>
            <AccountPanel account={d.account} modalities={d.modalities} onChange={() => void refresh()} />
            {d.account.state === "disconnected" && (
              <>
                <h2 className="text-base font-semibold text-foreground">Tus números (cuenta desconectada)</h2>
                <p role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">Mientras la cuenta esté desconectada no se puede cambiar nada: tus números y sus asignaciones se conservan tal como estaban y volverán a gestionarse al reconectar.</p>
                {d.numbers.length > 0 && <ul className="space-y-3">{d.numbers.map((n) => <NumberCard key={n.id} n={n} allowed={allowed} simulated={d.mode === "simulated"} readOnly onChange={() => undefined} />)}</ul>}
              </>
            )}
            {d.account.state === "active" && (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-foreground">Tus números</h2>
                  <Button variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Actualizar desde Zadarma</Button>
                </div>
                {open.length > 0 && (
                  <Section icon={<PhoneForwarded />} title="Solicitudes por comprobar" help="Antes de repetir una compra se consulta tu cuenta de Zadarma.">
                    <ul className="space-y-2 text-sm">
                      {open.map((o) => (
                        <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span>{o.e164} · {ORDER_STATE_LABELS[o.state]}</span>
                          <Button size="sm" variant="outline" onClick={() => reconcile.mutate({ id: o.id })} disabled={reconcile.isPending}>Comprobar ahora</Button>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
                {d.numbers.length === 0 ? <PanelEmpty title="Aún no tienes números" description="Contrátalos como se explica abajo y actualiza desde Zadarma." /> : (
                  <ul className="space-y-3">{d.numbers.map((n) => <NumberCard key={n.id} n={n} allowed={allowed} simulated={d.mode === "simulated"} onChange={() => void refresh()} />)}</ul>
                )}
                <ExternalContract simulated={d.mode === "simulated"} onChange={() => void refresh()} />
                <NumberOrder countries={d.orderingCountries} closedReason={d.mode === "live" && !d.account.realActionsOpen ? "La contratación real de números está cerrada en esta fase." : null} onDone={() => void refresh()} />
              </>
            )}
            <Matrix />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
