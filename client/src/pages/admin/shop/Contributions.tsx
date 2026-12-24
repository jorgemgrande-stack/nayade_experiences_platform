/**
 * Aportaciones voluntarias (/admin/tienda/aportaciones): las que han llegado por la landing «Aportación voluntaria», en sus dos
 * modalidades: puntual y mensual (suscripción de Stripe). Solo constan como recibidas las confirmadas por Stripe. No son reservas
 * ni pedidos: no tienen plazas ni accesos y no generan factura.
 */
import { useState } from "react";
import { Loader2, HeartHandshake } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { trpc } from "@/lib/trpc";
import { toastError } from "@/lib/errorMessage";
import { PanelDataList, StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { CompactEmpty } from "@/components/admin/SalesFamilyShell";
import { PanelError } from "@/components/admin/PanelStates";
import { useFormat } from "@/i18n/I18nProvider";
import { usePanelText } from "@/i18n/usePanelText";

type Status = "pending" | "paid" | "expired" | "failed";
const LABEL: Record<Status, string> = { pending: "Pendiente de pago", paid: "Recibida", expired: "Caducada", failed: "Fallida" };
const TONE: Record<Status, Tone> = { pending: "warning", paid: "success", expired: "neutral", failed: "danger" };

type SubStatus = "active" | "past_due" | "canceled";
const SUB_LABEL: Record<SubStatus, string> = { active: "Activa", past_due: "Con impago", canceled: "Cancelada" };
const SUB_TONE: Record<SubStatus, Tone> = { active: "success", past_due: "danger", canceled: "neutral" };
const PAY_LABEL: Record<string, string> = { paid: "Cobrado", partially_refunded: "Devuelto en parte", refunded: "Devuelto", disputed: "En disputa", dispute_lost: "Disputa perdida" };
const PAY_TONE: Record<string, Tone> = { paid: "success", partially_refunded: "warning", refunded: "neutral", disputed: "warning", dispute_lost: "danger" };

export default function Contributions() {
  const f = useFormat();
  const p = usePanelText();
  const utils = trpc.useUtils();
  const [status, setStatus] = useState<Status | "all">("all");
  const [search, setSearch] = useState("");
  const [subFilter, setSubFilter] = useState<"open" | "canceled" | "all">("open");
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [cancelRef, setCancelRef] = useState<{ reference: string; name: string } | null>(null);
  const q = trpc.reservations.contributions.useQuery({ status, search: search.trim() || undefined, limit: 100, offset: 0 }, { retry: false });
  const s = trpc.reservations.contributionsSummary.useQuery(undefined, { retry: false });
  const ms = trpc.reservations.contributionsMonthlySetting.useQuery(undefined, { retry: false });
  const subs = trpc.reservations.contributionSubscriptions.useQuery({ status: subFilter, limit: 100, offset: 0 }, { retry: false });
  const subSummary = trpc.reservations.contributionSubscriptionsSummary.useQuery(undefined, { retry: false });
  const pays = trpc.reservations.contributionSubscriptionPayments.useQuery({ limit: 100, offset: 0 }, { retry: false });
  const totals = trpc.reservations.contributionTotals.useQuery({ period }, { retry: false });
  const setMonthly = trpc.reservations.contributionsMonthlySet.useMutation({
    onSuccess: () => utils.reservations.contributionsMonthlySetting.invalidate(),
    onError: (e) => toastError(e),
  });
  const cancel = trpc.reservations.contributionSubscriptionCancel.useMutation({
    onSuccess: () => {
      toast.success(p("Cancelación registrada"));
      setCancelRef(null);
      void utils.reservations.contributionSubscriptions.invalidate();
      void utils.reservations.contributionSubscriptionsSummary.invalidate();
    },
    onError: (e) => toastError(e),
  });
  const eur = (cents: number) => f.currency(cents / 100);
  const date = (ms: number | null) => (ms ? f.dateTime(ms, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
  const day = (ms: number | null) => (ms ? f.dateTime(ms, { day: "2-digit", month: "short", year: "numeric" }) : "—");
  const lang = (l: string) => (l === "de" ? p("Alemán") : p("Español"));

  return (
    <AdminLayout title={p("Aportaciones voluntarias")}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{p("Aportaciones voluntarias")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{p("Importes libres recibidos por la landing, puntuales o mensuales. Solo cuentan como recibidas las confirmadas por Stripe. No son reservas ni compras, no ocupan plazas ni dan accesos y no generan factura: el tratamiento fiscal lo decide la empresa.")}</p>
        </div>

        <div className="flex items-start justify-between gap-4 rounded-xl border border-border bg-card p-4">
          <div className="min-w-0">
            <div className="font-medium text-foreground">{p("Aportación mensual (suscripción)")}</div>
            <p className="mt-1 text-sm text-muted-foreground">{p("Apagada por defecto. Con ella encendida, los módulos de aportación que ofrezcan la modalidad mensual dejan elegir «Cada mes»; apagarla no cancela las suscripciones ya activas.")}</p>
          </div>
          <Switch checked={!!ms.data?.enabled} disabled={ms.isLoading || setMonthly.isPending} onCheckedChange={(v) => setMonthly.mutate({ enabled: v })} aria-label={p("Aportación mensual (suscripción)")} />
        </div>

        <section className="space-y-3" aria-label={p("Total recibido por periodo")}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-foreground">{p("Total recibido por periodo")}</h2>
            <Select value={period} onValueChange={(v) => setPeriod(v as "month" | "year")}>
              <SelectTrigger className="h-9 w-40 bg-card text-sm" aria-label={p("Periodo")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="month">{p("Por mes")}</SelectItem>
                <SelectItem value="year">{p("Por año")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {!totals.data?.length ? (
            <p className="text-sm text-muted-foreground">{p("Todavía no hay cobros que sumar.")}</p>
          ) : (
            <PanelDataList
              tableFrom="lg"
              caption={p("Total recibido por periodo")}
              rows={totals.data}
              rowKey={(r) => r.period}
              columns={[
                { key: "periodo", header: p("Periodo"), cell: (r) => <span className="font-medium">{r.period}</span> },
                { key: "puntual", header: p("Puntuales"), align: "right", mobile: "body", cell: (r) => <span className="tabular-nums">{eur(r.oneTimeCents)} · {r.oneTimeCount}</span> },
                { key: "mensual", header: p("Mensuales"), align: "right", mobile: "body", cell: (r) => <span className="tabular-nums">{eur(r.monthlyCents)} · {r.monthlyCount}</span> },
                { key: "dev", header: p("Devuelto (mensuales)"), align: "right", mobile: "body", cell: (r) => <span className="tabular-nums text-muted-foreground">{eur(r.refundedCents)}</span> },
                { key: "total", header: p("Total"), align: "right", mobile: "amount", cell: (r) => <span className="font-medium tabular-nums">{eur(r.oneTimeCents + r.monthlyCents)}</span> },
              ]}
            />
          )}
        </section>

        <section className="space-y-3" aria-label={p("Aportaciones puntuales")}>
          <h2 className="text-lg font-semibold text-foreground">{p("Aportaciones puntuales")}</h2>
          <div className="grid gap-3 sm:grid-cols-3" aria-live="polite">
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Recibidas")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{s.data?.paidCount ?? 0}</div></div>
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Total recibido")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{eur(s.data?.paidCents ?? 0)}</div></div>
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Pendientes de pago")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{s.data?.pendingCount ?? 0}</div></div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={p("Buscar por nombre, correo o referencia")} aria-label={p("Buscar aportaciones")} className="sm:max-w-sm" />
            <Select value={status} onValueChange={(v) => setStatus(v as Status | "all")}>
              <SelectTrigger className="h-9 w-full bg-card text-sm sm:w-56" aria-label={p("Filtrar por estado")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{p("Todas")}</SelectItem>
                {(Object.keys(LABEL) as Status[]).map((k) => <SelectItem key={k} value={k}>{p(LABEL[k])}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {q.isLoading ? (
            <div className="flex justify-center rounded-xl border border-border bg-card py-12" role="status" aria-label={p("Cargando")}><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
          ) : q.error ? (
            <PanelError error={q.error} onRetry={() => q.refetch()} title={p("No se han podido cargar las aportaciones")} />
          ) : !q.data?.items.length ? (
            <CompactEmpty icon={<HeartHandshake />} title={p("Todavía no hay aportaciones")} description={p("Cuando alguien aporte desde la landing, aparecerá aquí.")} />
          ) : (
            <PanelDataList
              tableFrom="lg"
              caption={p("Aportaciones voluntarias")}
              rows={q.data.items}
              rowKey={(c) => c.reference}
              columns={[
                { key: "persona", header: p("Persona"), cell: (c) => <div className="min-w-0"><div className="truncate font-medium text-foreground">{c.name}</div><div className="truncate text-sm text-muted-foreground">{c.email}</div></div> },
                { key: "modalidad", header: p("Modalidad"), mobile: "body", cell: () => <span className="text-sm text-muted-foreground">{p("Puntual")}</span> },
                { key: "fecha", header: p("Fecha"), mobile: "footer", cell: (c) => <span className="whitespace-nowrap text-muted-foreground">{date(c.createdAt)}</span> },
                { key: "mensaje", header: p("Mensaje"), mobile: "body", cell: (c) => <span className="line-clamp-2 max-w-xs text-sm text-muted-foreground">{c.message || "—"}</span> },
                { key: "idioma", header: p("Idioma"), mobile: "body", cell: (c) => <span className="text-sm text-muted-foreground">{lang(c.locale)}</span> },
                { key: "importe", header: p("Importe"), align: "right", mobile: "amount", cell: (c) => <span className="font-medium tabular-nums">{eur(c.amountCents)}</span> },
                { key: "estado", header: p("Estado"), mobile: "footer", cell: (c) => <StatusBadge tone={TONE[c.status as Status]}>{p(LABEL[c.status as Status])}</StatusBadge> },
                { key: "ref", header: p("Referencia"), hideOnMobile: true, cell: (c) => <span className="font-mono text-xs text-muted-foreground">{c.reference}</span> },
              ]}
            />
          )}
        </section>

        <section className="space-y-3" aria-label={p("Suscripciones mensuales")}>
          <h2 className="text-lg font-semibold text-foreground">{p("Suscripciones mensuales")}</h2>
          <div className="grid gap-3 sm:grid-cols-4" aria-live="polite">
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Activas")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{subSummary.data?.activeCount ?? 0}</div></div>
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Con impago")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{subSummary.data?.pastDueCount ?? 0}</div></div>
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Canceladas")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{subSummary.data?.canceledCount ?? 0}</div></div>
            <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">{p("Importe mensual vigente")}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{eur(subSummary.data?.monthlyCents ?? 0)}</div></div>
          </div>
          <Select value={subFilter} onValueChange={(v) => setSubFilter(v as "open" | "canceled" | "all")}>
            <SelectTrigger className="h-9 w-full bg-card text-sm sm:w-56" aria-label={p("Filtrar por estado")}><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">{p("Activas y con impago")}</SelectItem>
              <SelectItem value="canceled">{p("Canceladas")}</SelectItem>
              <SelectItem value="all">{p("Todas")}</SelectItem>
            </SelectContent>
          </Select>
          {subs.error ? (
            <PanelError error={subs.error} onRetry={() => subs.refetch()} title={p("No se han podido cargar las suscripciones")} />
          ) : !subs.data?.items.length ? (
            <CompactEmpty icon={<HeartHandshake />} title={p("Todavía no hay suscripciones")} description={p("Cuando alguien elija aportar cada mes, aparecerá aquí.")} />
          ) : (
            <PanelDataList
              tableFrom="lg"
              caption={p("Suscripciones mensuales")}
              rows={subs.data.items}
              rowKey={(c) => c.reference}
              columns={[
                { key: "persona", header: p("Persona"), cell: (c) => <div className="min-w-0"><div className="truncate font-medium text-foreground">{c.name}</div><div className="truncate text-sm text-muted-foreground">{c.email}</div></div> },
                { key: "modalidad", header: p("Modalidad"), mobile: "body", cell: () => <span className="text-sm text-muted-foreground">{p("Mensual")}</span> },
                { key: "alta", header: p("Alta"), mobile: "footer", cell: (c) => <span className="whitespace-nowrap text-muted-foreground">{day(c.activatedAt ?? c.createdAt)}</span> },
                { key: "cobros", header: p("Cobros"), mobile: "body", cell: (c) => <span className="text-sm tabular-nums text-muted-foreground">{c.paymentsCount ?? 0} · {eur(c.paidCents ?? 0)}{c.refundedCents ? ` · ${p("Devuelto")} ${eur(c.refundedCents)}` : ""}</span> },
                { key: "proximo", header: p("Vigente hasta"), mobile: "body", cell: (c) => <span className="text-sm text-muted-foreground">{c.status === "canceled" ? `${p("Cancelada")} ${day(c.canceledAt)}` : c.cancelAtPeriodEnd ? `${p("Cancelación programada")} · ${day(c.currentPeriodEnd)}` : day(c.currentPeriodEnd)}</span> },
                { key: "importe", header: p("Importe al mes"), align: "right", mobile: "amount", cell: (c) => <span className="font-medium tabular-nums">{eur(c.amountCents)}</span> },
                { key: "estado", header: p("Estado"), mobile: "footer", cell: (c) => <StatusBadge tone={SUB_TONE[c.status as SubStatus] ?? "neutral"}>{p(SUB_LABEL[c.status as SubStatus] ?? c.status)}</StatusBadge> },
                { key: "ref", header: p("Referencia de Stripe"), hideOnMobile: true, cell: (c) => <span className="font-mono text-xs text-muted-foreground">{c.stripeSubscriptionId ?? c.reference}</span> },
                { key: "acc", header: "", headerClassName: "w-px whitespace-nowrap", cell: (c) => (c.status === "active" || c.status === "past_due") && !c.cancelAtPeriodEnd ? <Button size="sm" variant="outline" onClick={() => setCancelRef({ reference: c.reference, name: c.name })}>{p("Cancelar suscripción")}</Button> : null },
              ]}
            />
          )}
        </section>

        <section className="space-y-3" aria-label={p("Cobros de suscripciones")}>
          <h2 className="text-lg font-semibold text-foreground">{p("Cobros de suscripciones")}</h2>
          {!pays.data?.items.length ? (
            <p className="text-sm text-muted-foreground">{p("Todavía no hay cobros de suscripciones.")}</p>
          ) : (
            <PanelDataList
              tableFrom="lg"
              caption={p("Cobros de suscripciones")}
              rows={pays.data.items}
              rowKey={(c) => c.invoiceId}
              columns={[
                { key: "persona", header: p("Persona"), cell: (c) => <div className="min-w-0"><div className="truncate font-medium text-foreground">{c.name}</div><div className="truncate text-sm text-muted-foreground">{c.email}</div></div> },
                { key: "fecha", header: p("Fecha"), mobile: "footer", cell: (c) => <span className="whitespace-nowrap text-muted-foreground">{date(c.paidAt)}</span> },
                { key: "modalidad", header: p("Modalidad"), mobile: "body", cell: () => <span className="text-sm text-muted-foreground">{p("Mensual")}</span> },
                { key: "devuelto", header: p("Devuelto"), align: "right", mobile: "body", cell: (c) => <span className="tabular-nums text-muted-foreground">{c.refundedCents ? eur(c.refundedCents) : "—"}</span> },
                { key: "importe", header: p("Importe"), align: "right", mobile: "amount", cell: (c) => <span className="font-medium tabular-nums">{eur(c.amountCents)}</span> },
                { key: "estado", header: p("Estado"), mobile: "footer", cell: (c) => <StatusBadge tone={PAY_TONE[c.status] ?? "neutral"}>{p(PAY_LABEL[c.status] ?? c.status)}</StatusBadge> },
                { key: "ref", header: p("Referencia de Stripe"), hideOnMobile: true, cell: (c) => <span className="font-mono text-xs text-muted-foreground">{c.invoiceId}</span> },
              ]}
            />
          )}
        </section>
      </div>

      <AlertDialog open={!!cancelRef} onOpenChange={(o) => { if (!o) setCancelRef(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{p("Cancelar suscripción")}</AlertDialogTitle>
            <AlertDialogDescription>{`${cancelRef?.name ?? ""}. ${p("Puedes cancelarla al final del periodo ya pagado o ahora mismo. La persona recibirá un correo de confirmación. No se devuelve ningún importe.")}`}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{p("Volver")}</AlertDialogCancel>
            <AlertDialogAction disabled={cancel.isPending} onClick={(e) => { e.preventDefault(); if (cancelRef) cancel.mutate({ reference: cancelRef.reference, atPeriodEnd: true }); }}>{p("Al final del periodo")}</AlertDialogAction>
            <AlertDialogAction disabled={cancel.isPending} onClick={(e) => { e.preventDefault(); if (cancelRef) cancel.mutate({ reference: cancelRef.reference, atPeriodEnd: false }); }}>{p("Ahora mismo")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
