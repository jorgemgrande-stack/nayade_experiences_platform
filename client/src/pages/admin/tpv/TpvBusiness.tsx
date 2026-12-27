/**
 * Caja de Business y Enterprise (estrategia TPV 09/11/2026): operadores por caja, devoluciones y anulaciones
 * autorizadas, supervisión centralizada e informes consolidados por establecimiento. Todo lo decide el servidor; si
 * el plan no lo incluye, cada bloque se explica UNA vez con su vía de ampliación (sin candados repetidos).
 */
import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { formatEur } from "@shared/creditNoteForm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorToastMessage, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { selectClass } from "@/components/admin/crm/CrmParts";
import { Building2, CheckCircle, ShieldCheck, Undo2, Users, XCircle } from "lucide-react";
import { newAttemptKey } from "./tpvKeys";

function UpgradeNote({ text }: { text: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      {text} <Link href="/admin/suscripcion" className="underline text-foreground">Ver planes</Link>
    </p>
  );
}

const ROLE_LABELS: Record<string, string> = { operator: "Operador", supervisor: "Supervisor" };

/** Operadores asignados a una caja (Business; supervisores por caja con Enterprise). */
export function TpvOperatorsEditor({ registerId, registerName }: { registerId: number; registerName: string }) {
  const utils = trpc.useUtils();
  const plan = trpc.tpv.planInfo.useQuery(undefined, { retry: false });
  const enabled = plan.data?.plan?.features.registerOperators ?? true;
  const advanced = plan.data?.plan?.features.advancedPermissions ?? true;
  const opsQ = trpc.tpv.registerOperators.useQuery({ registerId }, { enabled });
  const usersQ = trpc.tpv.assignableOperators.useQuery(undefined, { enabled });
  const [adding, setAdding] = useState("");
  const saved = (fallback: string) => ({
    onSuccess: () => { toast.success(`Operadores de «${registerName}» guardados`); },
    onError: (e: unknown) => { toast.error(errorToastMessage(e, fallback)); },
    onSettled: () => utils.tpv.registerOperators.invalidate(),
  });
  const add = trpc.tpv.addRegisterOperator.useMutation(saved("No se ha podido añadir al operador."));
  const setRole = trpc.tpv.setRegisterOperatorRole.useMutation(saved("No se ha podido cambiar el permiso."));
  const remove = trpc.tpv.removeRegisterOperator.useMutation(saved("No se ha podido quitar al operador."));
  if (!enabled) return null;
  if (opsQ.isError && !opsQ.data) return <div className="mt-2"><PanelError error={opsQ.error} onRetry={() => { void opsQ.refetch(); }} /></div>;
  const ops = opsQ.data ?? [];
  const busy = add.isPending || setRole.isPending || remove.isPending;
  const askRemove = async (userId: number, name: string) => {
    if (await confirmAction({ title: "Quitar operador", description: `¿Quitar a «${name}» de la caja «${registerName}»?`, confirmLabel: "Quitar", destructive: true })) remove.mutate({ registerId, userId });
  };
  const free = (usersQ.data ?? []).filter((u) => !ops.some((o) => o.userId === u.id));
  return (
    <div className="mt-2 space-y-1">
      <p className="text-xs text-muted-foreground flex items-center gap-1"><Users className="w-3 h-3" aria-hidden="true" />{ops.length ? "Solo estos operadores usan la caja:" : "Cualquier persona con acceso al TPV usa esta caja."}</p>
      {ops.map((o) => (
        <div key={o.userId} className="flex flex-wrap items-center justify-between gap-1 text-xs">
          <span className="min-w-0 break-words text-foreground">{o.name ?? o.email}</span>
          <span className="flex items-center gap-1">
            {advanced ? (
              <select
                aria-label={`Permiso de ${o.name ?? o.email} en ${registerName}`}
                className="bg-transparent border border-border rounded px-1 py-0.5 text-xs"
                value={o.role}
                disabled={busy}
                onChange={(e) => setRole.mutate({ registerId, userId: o.userId, role: e.target.value as "operator" | "supervisor" })}
              >
                <option value="operator">Operador</option>
                <option value="supervisor">Supervisor</option>
              </select>
            ) : (
              <span className="text-muted-foreground">{ROLE_LABELS[o.role]}</span>
            )}
            <Button size="sm" variant="ghost" className="h-6 px-1 text-xs" disabled={busy || ops.length === 1} aria-describedby={ops.length === 1 ? `op-last-${registerId}` : undefined} onClick={() => askRemove(o.userId, o.name ?? o.email ?? `usuario ${o.userId}`)} aria-label={`Quitar a ${o.name ?? o.email} de ${registerName}`}>Quitar</Button>
          </span>
        </div>
      ))}
      {ops.length === 1 && <p id={`op-last-${registerId}`} className="text-xs text-muted-foreground">Para quitarlo, asigna primero a otra persona: la caja sigue restringida.</p>}
      {free.length > 0 && (
        <div className="flex items-center gap-1">
          <label htmlFor={`op-${registerId}`} className="sr-only">Añadir operador a {registerName}</label>
          <select id={`op-${registerId}`} className={`${selectClass} h-7 text-xs`} value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">Añadir operador…</option>
            {free.map((u) => <option key={u.id} value={u.id}>{u.name ?? u.email}</option>)}
          </select>
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={!adding || busy} aria-label={`Añadir el operador elegido a ${registerName}`} onClick={() => { add.mutate({ registerId, userId: Number(adding) }); setAdding(""); }}>Añadir</Button>
        </div>
      )}
    </div>
  );
}

/** Botón para pedir la devolución o anulación de una venta cobrada (Business). */
export function TpvReturnRequestButton({ saleId, ticketNumber }: { saleId: number; ticketNumber: string }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<"cancel" | "refund">("cancel");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState(newAttemptKey);
  const req = trpc.tpv.requestReturn.useMutation({
    onSuccess: () => { utils.tpv.listReturnRequests.invalidate(); setOpen(false); setReason(""); setKey(newAttemptKey()); toast.success(`Solicitud enviada para el ticket ${ticketNumber}. La tiene que autorizar un supervisor.`); },
    onError: (e) => toast.error(errorToastMessage(e, "No se ha podido enviar la solicitud.")),
  });
  if (!open) return <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setOpen(true)}><Undo2 className="w-3 h-3 mr-1" aria-hidden="true" />Devolver o anular</Button>;
  return (
    <form className="mt-2 grid gap-2 sm:grid-cols-[auto_1fr_auto]" onSubmit={(e) => { e.preventDefault(); req.mutate({ saleId, action, reason: reason.trim(), idempotencyKey: key }); }}>
      <select aria-label="Qué se pide" className={`${selectClass} h-8 text-xs`} value={action} onChange={(e) => setAction(e.target.value as "cancel" | "refund")}>
        <option value="cancel">Anular la venta</option>
        <option value="refund">Devolver el importe</option>
      </select>
      <Input aria-label="Motivo" className="h-8 text-xs" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motivo (lo verá quien autoriza)" />
      <div className="flex gap-1">
        <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => setOpen(false)}>Cancelar</Button>
        <Button type="submit" size="sm" className="h-8 text-xs" disabled={reason.trim().length < 5 || req.isPending}>Pedir autorización</Button>
      </div>
    </form>
  );
}

/** Solicitudes de devolución y anulación: quien autoriza las aprueba o rechaza; el resto ve las suyas. */
export function TpvReturnRequests() {
  const utils = trpc.useUtils();
  const q = trpc.tpv.listReturnRequests.useQuery({ status: "pending" });
  const decide = trpc.tpv.decideReturn.useMutation({
    onSuccess: (r) => { utils.tpv.listReturnRequests.invalidate(); utils.tpv.getBackoffice.invalidate(); utils.tpv.getSessionSummary.invalidate(); toast.success(r.status === "approved" ? `Autorizado: ticket ${r.ticketNumber ?? r.saleId} ${r.action === "refund" ? "devuelto" : "anulado"}` : "Solicitud rechazada"); },
    onError: (e) => toast.error(errorToastMessage(e, "No se ha podido resolver la solicitud.")),
    // Tras una negativa (p. ej. le han retirado la caja) la lista deja de ofrecer lo que ya no puede resolver
    onSettled: () => utils.tpv.listReturnRequests.invalidate(),
  });
  if (q.isError && !q.data) return <PanelError error={q.error} onRetry={() => { void q.refetch(); }} />;
  if (!q.data) return null;
  if (!q.data.enabled) return null;
  const list = q.data.requests;
  if (!list.length) return null;
  return (
    <section aria-labelledby="tpv-devoluciones" className="rounded-xl border border-border bg-card p-4 space-y-2">
      <h2 id="tpv-devoluciones" className="text-base font-semibold text-foreground flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" /> Devoluciones y anulaciones por autorizar</h2>
      <ul className="space-y-2">
        {list.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-sm">
            <span>
              <span className="font-mono text-primary">{r.ticketNumber ?? `#${r.saleId}`}</span> · {r.action === "refund" ? "Devolución" : "Anulación"} de {formatEur(r.amount)} · {r.reason}
              <span className="block text-xs text-muted-foreground">Pedida por {r.requestedByName ?? "—"} el {new Date(r.createdAt).toLocaleString("es-ES")}</span>
            </span>
            {r.canDecide ? (
              <span className="flex gap-1">
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={decide.isPending} aria-label={`Rechazar: ticket ${r.ticketNumber ?? r.saleId}`} onClick={() => decide.mutate({ id: r.id, approve: false })}><XCircle className="w-3 h-3 mr-1" aria-hidden="true" />Rechazar</Button>
                <Button size="sm" className="h-7 text-xs" disabled={decide.isPending} aria-label={`Autorizar: ticket ${r.ticketNumber ?? r.saleId}`} onClick={() => decide.mutate({ id: r.id, approve: true })}><CheckCircle className="w-3 h-3 mr-1" aria-hidden="true" />Autorizar</Button>
              </span>
            ) : (
              <span className="flex flex-col items-end gap-1">
                <Badge variant="outline" className="text-xs">Pendiente</Badge>
                {r.blockedReason && <span className="max-w-xs text-right text-xs text-muted-foreground">{r.blockedReason}</span>}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Supervisión centralizada de todos los establecimientos (Enterprise). */
export function TpvSupervision() {
  const plan = trpc.tpv.planInfo.useQuery(undefined, { retry: false });
  const on = plan.data?.plan?.features.centralSupervision ?? false;
  const q = trpc.tpv.supervision.useQuery(undefined, { enabled: on, refetchInterval: 60_000 });
  if (!on) return null;
  if (q.isLoading) return <PanelLoading label="Cargando la supervisión…" className="py-4" />;
  if (q.isError) return <PanelError error={q.error} onRetry={() => q.refetch()} title="No se ha podido cargar la supervisión" />;
  const sites = q.data?.sites ?? [];
  return (
    <section aria-labelledby="tpv-supervision" className="rounded-xl border border-border bg-card p-4 space-y-3">
      <h2 id="tpv-supervision" className="text-base font-semibold text-foreground flex items-center gap-2"><Building2 className="w-4 h-4 text-primary" aria-hidden="true" /> Todos los establecimientos, hoy</h2>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {sites.map((s) => (
          <div key={s.siteId} className="rounded-lg border border-border p-3 space-y-1">
            <p className="text-sm font-semibold text-foreground">{s.siteName}</p>
            <p className="text-xs text-muted-foreground">{s.todayTickets} ventas · {formatEur(s.todaySales)}</p>
            <ul className="text-xs space-y-0.5">
              {s.registers.filter((r) => r.isActive || r.openSession).map((r) => (
                <li key={r.id} className="flex justify-between gap-2">
                  <span>{r.name}</span>
                  <span className={r.openSession ? "text-success" : "text-muted-foreground"}>{r.openSession ? `Abierta · ${r.openSession.cashierName}` : "Cerrada"}</span>
                </li>
              ))}
            </ul>
            {(s.pendingReturns > 0 || s.closuresWithDifference > 0) && (
              <p className="text-xs text-warning">{s.pendingReturns > 0 ? `${s.pendingReturns} por autorizar` : ""}{s.pendingReturns > 0 && s.closuresWithDifference > 0 ? " · " : ""}{s.closuresWithDifference > 0 ? `${s.closuresWithDifference} cierres con descuadre` : ""}</p>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Informe consolidado por establecimiento (Enterprise). */
export function TpvConsolidated({ dateFrom, dateTo }: { dateFrom: string; dateTo: string }) {
  const q = trpc.tpv.reports.consolidated.useQuery({ dateFrom, dateTo }, { retry: false });
  if (q.isError && !q.data) return <PanelError error={q.error} onRetry={() => { void q.refetch(); }} />;
  if (!q.data) return null;
  return (
    <section aria-labelledby="tpv-consolidado" className="rounded-xl border border-border bg-card">
      <h2 id="tpv-consolidado" className="text-sm font-semibold text-foreground px-4 py-3 border-b border-border">Consolidado por establecimiento</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted-foreground"><th className="px-4 py-2 font-medium">Establecimiento</th><th className="px-4 py-2 font-medium text-right">Sesiones</th><th className="px-4 py-2 font-medium text-right">Ventas</th><th className="px-4 py-2 font-medium text-right">Cobrado</th><th className="px-4 py-2 font-medium text-right">Descuadre</th></tr></thead>
          <tbody>
            {q.data.sites.map((s) => (
              <tr key={s.siteId} className="border-t border-border"><td className="px-4 py-2">{s.siteName}</td><td className="px-4 py-2 text-right">{s.sessions}</td><td className="px-4 py-2 text-right">{s.tickets}</td><td className="px-4 py-2 text-right">{formatEur(s.total)}</td><td className="px-4 py-2 text-right">{formatEur(s.difference)}</td></tr>
            ))}
            <tr className="border-t border-border font-semibold"><td className="px-4 py-2">Total</td><td /><td className="px-4 py-2 text-right">{q.data.tickets}</td><td className="px-4 py-2 text-right">{formatEur(q.data.total)}</td><td /></tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

export { UpgradeNote };

/**
 * En la pantalla de venta (Business): ventas de la caja abierta con «Devolver o anular», que pide autorización a un
 * supervisor. Sin la función en el plan no se muestra.
 */
export function TpvSessionReturns({ sessionId }: { sessionId: number }) {
  const [open, setOpen] = useState(false);
  const plan = trpc.tpv.planInfo.useQuery(undefined, { retry: false });
  const on = plan.data?.plan?.features.authorizedReturns ?? false;
  const sales = trpc.tpv.getSessionSales.useQuery({ sessionId }, { enabled: on && open });
  const reqs = trpc.tpv.listReturnRequests.useQuery(undefined, { enabled: on && open });
  if (!on) return null;
  const pendingSale = new Set((reqs.data?.requests ?? []).filter((r) => r.status === "pending").map((r) => r.saleId));
  return (
    <>
      <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-white h-11 px-2 text-xs" onClick={() => setOpen(true)}>
        Ventas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="dark bg-gray-900 border-gray-700 text-white max-w-lg">
          <DialogHeader><DialogTitle className="text-white">Ventas de esta caja</DialogTitle></DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto space-y-2">
            {/* Quien autoriza (permiso o supervisor de la caja) resuelve aquí mismo las solicitudes */}
            {sales.isError && !sales.data && <PanelError error={sales.error} onRetry={() => { void sales.refetch(); }} />}
            {reqs.isError && !reqs.data && <PanelError error={reqs.error} onRetry={() => { void reqs.refetch(); }} />}
            {reqs.data?.canAuthorize && <div className="rounded-lg bg-background text-foreground"><TpvReturnRequests /></div>}
            {(sales.data ?? []).map((s) => (
              <div key={s.id} className="rounded-lg border border-gray-700 p-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-mono text-primary">{s.ticketNumber}</span>
                  <span>{formatEur(Number(s.total))}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-gray-400">
                  <span>{new Date(s.createdAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })}{s.customerName ? ` · ${s.customerName}` : ""}</span>
                  {s.status === "paid" ? (pendingSale.has(s.id) ? <span>Pendiente de autorizar</span> : null) : <span>{s.status === "cancelled" ? "Anulada" : s.status === "refunded" ? "Devuelta" : s.status}</span>}
                </div>
                {s.status === "paid" && !pendingSale.has(s.id) && <TpvReturnRequestButton saleId={s.id} ticketNumber={s.ticketNumber} />}
              </div>
            ))}
            {sales.data && sales.data.length === 0 && <p className="text-sm text-gray-400">Todavía no hay ventas en esta caja.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
