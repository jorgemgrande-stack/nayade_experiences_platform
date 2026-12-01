/**
 * Bloque «Gestionar suscripción» del centro de suscripción: el ÚNICO punto desde el que la empresa cambia de plan o da de
 * baja su suscripción (la cabecera enlaza aquí con #gestionar; #sub-cancel apunta a la tarjeta de baja).
 *
 * Solo presenta lo que calcula el servidor: la fecha efectiva, el acceso que se conserva, la política de solo lectura y la
 * disponibilidad vienen de `subscription.cancellationStatus` / `planChangeStatus` / `manageRequests`; aquí no se calcula
 * ninguna fecha ni importe. Conceptos que NO se mezclan: baja PROGRAMADA (fecha fijada en el sistema de cobros) y baja
 * SOLICITADA (la tramita el equipo comercial; la suscripción sigue como estaba).
 *
 * Con autoservicio, se reutilizan `CancellationCard` (baja y «Mantener mi suscripción») y `PlanChangeSection` (comparador,
 * importe y fecha de efecto antes de confirmar). Sin él (contrato personalizado, gestión manual, interruptor apagado o un
 * cambio ya programado) se ofrece «Solicitar baja» y «Solicitar cambio de plan», con acuse y estado visibles.
 */
import { useState } from "react";
import { CalendarClock, Repeat2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { CancellationCard, PlanChangeSection, planChangeSelfServe, usePlanChangeStatus } from "./SelfServiceSection";
import type { TenantBillingCenter } from "@shared/billingCenter";
import type { ManagementRequestKind, ManagementRequestStatus, ManagementRequestView } from "@shared/subscriptionManagement";

const STATUS_TONE: Record<ManagementRequestStatus, Tone> = { received: "info", in_progress: "warning", completed: "success", closed: "neutral" };
const isOpen = (r: ManagementRequestView | null | undefined) => !!r && (r.status === "received" || r.status === "in_progress");

/** Solicitud de baja o de cambio de plan: contexto actual, mensaje opcional y acuse con referencia. */
function RequestDialog({ kind, center, onClose }: { kind: ManagementRequestKind; center: TenantBillingCenter; onClose: () => void }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<{ outcome: "created" | "duplicate"; request: ManagementRequestView; related: ManagementRequestView | null } | null>(null);
  const send = trpc.subscription.manageRequest.useMutation({
    onSuccess: (r) => {
      setResult(r as NonNullable<typeof result>);
      toast.success(t("subscription.manage.request.toast", { ref: (r as { request: ManagementRequestView }).request.reference }));
      void utils.subscription.manageRequests.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const cancel = kind === "cancel";
  const planName = center.contracted?.planName ?? null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{cancel ? t("subscription.manage.request.cancelTitle") : t("subscription.manage.request.changeTitle")}</DialogTitle>
          <DialogDescription>{cancel ? t("subscription.manage.request.cancelText") : t("subscription.manage.request.changeText")}</DialogDescription>
        </DialogHeader>
        {!result ? (
          <div className="space-y-4 text-sm">
            {(planName || center.included.length > 0) && (
              <dl className="space-y-2 rounded-xl bg-muted/50 p-3">
                {planName && (
                  <div>
                    <dt className="text-xs text-muted-foreground">{t("subscription.manage.request.currentPlan")}</dt>
                    <dd className="font-medium text-foreground">{planName}</dd>
                  </div>
                )}
                {center.included.length > 0 && (
                  <div>
                    <dt className="text-xs text-muted-foreground">{t("subscription.manage.request.includes")}</dt>
                    <dd className="text-foreground">{center.included.join(", ")}</dd>
                  </div>
                )}
              </dl>
            )}
            <div className="space-y-1.5">
              <label className="font-medium" htmlFor="manage-request-message">
                {t("subscription.manage.request.message")}
              </label>
              <Textarea
                id="manage-request-message"
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={cancel ? t("subscription.manage.request.messagePlaceholderCancel") : t("subscription.manage.request.messagePlaceholderChange")}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2 text-sm" role="status">
            <p className="font-semibold text-foreground">{t("subscription.manage.request.received")}</p>
            <p className="text-foreground">{t("subscription.manage.request.referenceLine", { ref: result.request.reference })}</p>
            {result.outcome === "duplicate" && <p className="text-muted-foreground">{t("subscription.manage.request.duplicate", { ref: result.request.reference })}</p>}
            {cancel && <p className="text-muted-foreground">{t("subscription.manage.request.notScheduled")}</p>}
            {result.related && <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground">{t(cancel ? "subscription.manage.request.relatedChange" : "subscription.manage.request.relatedCancel", { ref: result.related.reference })}</p>}
          </div>
        )}
        <DialogFooter>
          {!result ? (
            <>
              <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>
                {t("subscription.manage.confirm.back")}
              </Button>
              <Button type="button" disabled={send.isPending} onClick={() => !send.isPending && send.mutate({ kind, ...(message.trim() ? { message: message.trim() } : {}) })}>
                {send.isPending ? t("subscription.manage.request.sending") : t("subscription.manage.request.send")}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" onClick={onClose}>
              {t("subscription.manage.request.close")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ManageSubscription({ center }: { center: TenantBillingCenter }) {
  const { t, format: f } = useI18n();
  const access = trpc.subscription.manageAccess.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const requests = trpc.subscription.manageRequests.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const change = usePlanChangeStatus();
  const [asking, setAsking] = useState<ManagementRequestKind | null>(null);
  const [plansOpen, setPlansOpen] = useState(false);
  const list = (requests.data?.requests ?? []) as ManagementRequestView[];
  // Solicitudes asistidas: control propio + piloto, decididos en el servidor (con el control apagado la API también las rechaza)
  const assisted = requests.data?.enabled === true;
  // Última de cada tipo: la que importa para el estado visible (las anteriores completadas o cerradas se ven en la lista)
  const lastOf = (k: ManagementRequestKind) => list.find((r) => r.kind === k) ?? null;
  const cancelReq = lastOf("cancel");
  const changeReq = lastOf("plan_change");
  const scheduled = !!center.cancellation;
  const selfChange = planChangeSelfServe(change.data) && !scheduled;
  const openChange = isOpen(changeReq) ? changeReq : null;
  const date = (ms: number) => f.date(ms, { day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="space-y-5" data-testid="manage-subscription">
      <p className="text-sm text-muted-foreground">{t("subscription.manage.text")}</p>
      <div className="grid gap-4 md:grid-cols-2">
        {/* Cambiar de plan */}
        <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-background/40 p-5" data-testid="manage-change">
          <div className="flex items-start gap-3">
            <span className="bc-chip inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl [&_svg]:h-5 [&_svg]:w-5" aria-hidden="true">
              <Repeat2 />
            </span>
            <h3 className="text-base font-semibold text-foreground">{t("subscription.manage.change.title")}</h3>
          </div>
          <p className="text-sm text-muted-foreground">{selfChange ? t("subscription.manage.change.textSelf") : t("subscription.manage.change.textAssisted")}</p>
          {scheduled && <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground">{t("subscription.manage.change.withCancel")}</p>}
          {access.data && !access.data.admin ? (
            <p className="text-xs text-muted-foreground">{t("subscription.manage.change.adminOnly")}</p>
          ) : selfChange ? (
            <>
              <div>
                <Button type="button" variant="outline" aria-expanded={plansOpen} aria-controls="manage-plans" onClick={() => setPlansOpen((v) => !v)}>
                  {plansOpen ? t("subscription.manage.change.hideBtn") : t("subscription.manage.change.btn")}
                </Button>
              </div>
              {plansOpen && (
                <div id="manage-plans">
                  <PlanChangeSection embedded />
                </div>
              )}
            </>
          ) : (
            <>
              {openChange && (
                <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-foreground" role="status">
                  {t(`subscription.manage.requests.status_${openChange.status}`)} · {openChange.reference}
                </p>
              )}
              <div>
                {assisted ? (
                  <Button type="button" variant="outline" disabled={!!openChange} onClick={() => setAsking("plan_change")}>
                    {openChange ? t("subscription.manage.requests.sentBtn") : t("subscription.manage.change.requestBtn")}
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">{t("subscription.manage.requests.unavailable")}</p>
                )}
              </div>
            </>
          )}
        </div>

        {/* Dar de baja */}
        <CancellationCard
          owner={access.data?.owner}
          centerScheduled={scheduled}
          centerEnd={center.cancellation?.effectiveAt ?? null}
          request={cancelReq}
          onRequest={() => setAsking("cancel")}
          assisted={assisted}
        />
      </div>

      {list.length > 0 && (
        <section aria-labelledby="manage-requests-h" className="space-y-2 border-t border-border pt-4">
          <h3 id="manage-requests-h" className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
            {t("subscription.manage.requests.title")}
          </h3>
          <ul className="space-y-2">
            {list.map((r) => (
              <li key={`${r.kind}-${r.reference}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-foreground">{t(`subscription.manage.requests.kind_${r.kind}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t("subscription.manage.requests.line", { ref: r.reference, date: date(r.createdAt) })}</span>
                </span>
                <StatusBadge tone={STATUS_TONE[r.status]}>{t(`subscription.manage.requests.status_${r.status}`)}</StatusBadge>
              </li>
            ))}
          </ul>
        </section>
      )}
      {asking && <RequestDialog kind={asking} center={center} onClose={() => setAsking(null)} />}
    </div>
  );
}
