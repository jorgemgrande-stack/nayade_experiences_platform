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
import { useI18n } from "@/i18n/I18nProvider";
import { PENDING_REAL_VALIDATION } from "@shared/zadarmaProcess";
import { MODULE_LABELS, PBX_PATH, SMS_PATH, TELEPHONY_PATH, TELEPHONY_SETUP_PATH, ZADARMA_MODULES, eligibleFor, type ZadarmaModule, type ZadarmaNumber } from "@shared/zadarma";
import { AccountPanel } from "./AccountPanel";
import { NumberOrder } from "./NumberOrder";
import { ExternalContract } from "./ExternalContract";
import { NumberStatusBadge, Section, SimulatedBanner } from "./telefoniaUi";

const CAP_KEYS: Array<keyof ZadarmaNumber["capabilities"]> = ["voiceIn", "voiceOut", "smsOut", "smsIn"];

/** Pantalla donde se gestiona cada módulo (esta ficha solo reparte el número; el resto se hace allí). */
const MODULE_PAGES: Record<ZadarmaModule, string> = {
  voice: "/admin/atencion-comercial/agente-ia/puesta-en-marcha",
  whatsapp: "/admin/atencion-comercial/whatsapp-business",
  pbx: PBX_PATH,
  sms: SMS_PATH,
};

function NumberCard({ n, allowed, simulated, readOnly, onChange }: { n: ZadarmaNumber; allowed: Record<ZadarmaModule, boolean>; simulated: boolean; readOnly?: boolean; onChange: () => void }) {
  const { t, format } = useI18n();
  const when = (iso: string | null | undefined) => format.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  // Sustituir la ruta de las llamadas entrantes (Voice ↔ centralita) nunca se hace sin avisar y sin confirmación
  const [replace, setReplace] = useState<{ module: ZadarmaModule; message: string } | null>(null);
  const assign = trpc.zadarma.assign.useMutation({
    onSuccess: () => { setReplace(null); onChange(); },
    onError: (e, v) => (e.data?.code === "CONFLICT" ? setReplace({ module: v.module, message: e.message }) : toastError(e)),
  });
  const unassign = trpc.zadarma.unassign.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  const autorenew = trpc.zadarma.setAutorenew.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  const mine = new Set(n.assignments.map((a) => a.module));
  return (
    <li className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold text-foreground">{n.e164}{simulated && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 align-middle text-xs font-medium text-warning">{t("telefoniaC.numbers.testNumber")}</span>}</p>
          <p className="text-sm text-muted-foreground">{n.destination ?? "—"} · {format.currency(n.monthlyFee, n.currency)}{t("telefoniaC.common.perMonth")}{n.paidUntil ? t("telefoniaC.numbers.paidUntil", { date: when(n.paidUntil) }) : ""}</p>
        </div>
        <NumberStatusBadge status={n.status} />
      </div>
      {n.documents.state === "missing" && <p className="rounded-md bg-warning/10 p-2 text-sm">{t("telefoniaC.numbers.docsMissing")}{n.documents.note ? `: ${n.documents.note}` : "."}</p>}
      {n.documents.state === "rejected" && <p className="rounded-md bg-destructive/10 p-2 text-sm">{t("telefoniaC.numbers.docsRejected")}{n.documents.note ? `: ${n.documents.note}` : "."}</p>}
      <ul className="flex flex-wrap gap-1.5 text-xs">
        {CAP_KEYS.map((k) => (
          <li key={k} className={n.capabilities[k] ? "rounded-full bg-success/10 px-2 py-0.5 text-success" : "rounded-full bg-muted px-2 py-0.5 text-muted-foreground line-through"}>{t(`telefoniaC.numbers.cap.${k}`)}</li>
        ))}
      </ul>
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">{t("telefoniaC.numbers.usedIn")} <span className="font-normal text-muted-foreground">{mine.size ? ZADARMA_MODULES.filter((m) => mine.has(m)).map((m) => MODULE_LABELS[m]).join(", ") : t("telefoniaC.numbers.noModuleYet")}</span></p>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("telefoniaC.numbers.modulesOf", { number: n.e164 })}>
          {ZADARMA_MODULES.filter((m) => allowed[m]).map((m) => {
            const el = eligibleFor(m, n);
            const on = mine.has(m);
            const blocked = !on && n.status === "active" && !el.ok;
            return (
              <Button key={m} size="sm" variant={on ? "default" : "outline"} aria-pressed={on} disabled={readOnly || blocked || assign.isPending || unassign.isPending} title={blocked && !el.ok ? el.reason : undefined}
                aria-label={on ? t("telefoniaC.numbers.ariaOn", { module: MODULE_LABELS[m] }) : blocked ? t("telefoniaC.numbers.ariaBlocked", { module: MODULE_LABELS[m] }) : t("telefoniaC.numbers.ariaAssign", { module: MODULE_LABELS[m] })}
                onClick={() => (on ? unassign.mutate({ numberId: n.id, module: m }) : assign.mutate({ numberId: n.id, module: m, target: null }))}>
                {on ? "✓ " : blocked ? "— " : "+ "}{MODULE_LABELS[m]}{on ? t("telefoniaC.numbers.inUse") : ""}
              </Button>
            );
          })}
        </div>
        {ZADARMA_MODULES.filter((m) => allowed[m] && !mine.has(m) && n.status === "active" && !eligibleFor(m, n).ok).map((m) => <p key={m} className="text-xs text-warning">{t("telefoniaC.numbers.moduleUnavailable", { module: MODULE_LABELS[m], reason: (eligibleFor(m, n) as { reason: string }).reason })}</p>)}
        {replace && (
          <div role="alertdialog" aria-label="Confirmar el cambio de ruta de llamadas" data-testid="confirmar-ruta" className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
            <p>{replace.message}</p>
            <div className="flex gap-2">
              <Button size="sm" disabled={assign.isPending} onClick={() => assign.mutate({ numberId: n.id, module: replace.module, target: null, confirmReplace: true })}>Confirmar el cambio</Button>
              <Button size="sm" variant="outline" onClick={() => setReplace(null)}>Cancelar</Button>
            </div>
          </div>
        )}
        {ZADARMA_MODULES.filter((m) => mine.has(m) && PENDING_REAL_VALIDATION[m]).map((m) => <p key={m} className="text-xs text-muted-foreground" data-testid="validacion-pendiente">{MODULE_LABELS[m]}: {PENDING_REAL_VALIDATION[m]}</p>)}
        {n.status !== "active" && <p className="text-xs text-muted-foreground">{t("telefoniaC.numbers.inProgress")}</p>}
        {mine.size > 0 && !readOnly && (
          <ul className="space-y-1 text-sm" aria-label={t("telefoniaC.numbers.manageOf", { number: n.e164 })}>
            {ZADARMA_MODULES.filter((m) => mine.has(m) && allowed[m]).map((m) => (
              <li key={m}><Link href={MODULE_PAGES[m]} className="font-medium text-primary underline">{t("telefoniaC.numbers.open", { module: MODULE_LABELS[m] })}</Link> <span className="text-muted-foreground">{t("telefoniaC.numbers.forWhat", { what: t(`telefoniaC.numbers.page.${m}`) })}</span></li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{t("telefoniaC.numbers.legend")}</p>
      </div>
      {n.status === "active" && !readOnly && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={n.autoRenew} onChange={(e) => autorenew.mutate({ numberId: n.id, on: e.target.checked })} />{t("telefoniaC.numbers.autorenew")}</label>
          <p className="text-xs text-muted-foreground">{t("telefoniaC.numbers.cardNote")}</p>
        </div>
      )}
    </li>
  );
}

function Matrix() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const q = trpc.zadarma.matrix.useQuery(undefined, { enabled: open, retry: false });
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {t("telefoniaC.numbers.matrix.title")} <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (q.isLoading ? <PanelLoading /> : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead><tr className="border-b text-muted-foreground"><th className="py-1 pr-2">{t("telefoniaC.numbers.matrix.service")}</th><th className="pr-2">{t("telefoniaC.numbers.matrix.state")}</th><th>{t("telefoniaC.numbers.matrix.note")}</th></tr></thead>
            <tbody>{q.data?.map((r) => <tr key={r.service} className="border-b align-top"><td className="py-1.5 pr-2 font-medium">{r.service}</td><td className="pr-2">{t(`telefoniaC.numbers.matrix.${r.readiness}`)}</td><td className="text-muted-foreground">{r.note}</td></tr>)}</tbody>
          </table>
        </div>
      ))}
    </section>
  );
}

export default function MisNumeros() {
  const { t } = useI18n();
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
        <PanelPageHeader className="mb-0" icon={<Hash />} title={t("telefoniaC.numbers.title")} description={t("telefoniaC.numbers.description")} />
        {q.isLoading ? <PanelLoading /> : q.isError || !d ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <SimulatedBanner mode={d.mode} />
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm"><Link href={TELEPHONY_SETUP_PATH}>{t("telefoniaC.numbers.assistantLink")}</Link></Button>
              <Button asChild variant="outline" size="sm"><Link href={TELEPHONY_PATH}>{t("telefoniaC.numbers.panelLink")}</Link></Button>
            </div>
            <AccountPanel account={d.account} modalities={d.modalities} onChange={() => void refresh()} />
            {d.account.state === "disconnected" && (
              <>
                <h2 className="text-base font-semibold text-foreground">{t("telefoniaC.numbers.disconnectedTitle")}</h2>
                <p role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">{t("telefoniaC.numbers.disconnectedNote")}</p>
                {d.numbers.length > 0 && <ul className="space-y-3">{d.numbers.map((n) => <NumberCard key={n.id} n={n} allowed={allowed} simulated={d.mode === "simulated"} readOnly onChange={() => undefined} />)}</ul>}
              </>
            )}
            {d.account.state === "active" && (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-foreground">{t("telefoniaC.numbers.yourNumbers")}</h2>
                  <Button variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>{sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaC.numbers.syncFromZadarma")}</Button>
                </div>
                {open.length > 0 && (
                  <Section icon={<PhoneForwarded />} title={t("telefoniaC.numbers.pendingOrdersTitle")} help={t("telefoniaC.numbers.pendingOrdersHelp")}>
                    <ul className="space-y-2 text-sm">
                      {open.map((o) => (
                        <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span>{o.e164} · {t(`telefoniaC.numbers.orderState.${o.state}`)}</span>
                          <Button size="sm" variant="outline" onClick={() => reconcile.mutate({ id: o.id })} disabled={reconcile.isPending}>{t("telefoniaC.common.checkNow")}</Button>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
                {d.numbers.length === 0 ? <PanelEmpty title={t("telefoniaC.numbers.emptyTitle")} description={t("telefoniaC.numbers.emptyDescription")} /> : (
                  <ul className="space-y-3">{d.numbers.map((n) => <NumberCard key={n.id} n={n} allowed={allowed} simulated={d.mode === "simulated"} onChange={() => void refresh()} />)}</ul>
                )}
                <ExternalContract simulated={d.mode === "simulated"} onChange={() => void refresh()} />
                <NumberOrder countries={d.orderingCountries} closedReason={d.mode === "live" && !d.account.realActionsOpen ? t("telefoniaC.numbers.realOrdersClosed") : null} onDone={() => void refresh()} />
              </>
            )}
            <Matrix />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
