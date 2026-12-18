/**
 * Revisión de discrepancias del consumo de llamadas (/admin/atencion-comercial/telefonia/consumo).
 * Cuando el proveedor da dos duraciones distintas de la misma llamada y no hay orden fiable, la persona administradora decide cuál cuenta:
 * ve las dos lecturas con su procedencia, indica el motivo (obligatorio) y queda el rastro. Consumo INFORMATIVO: no factura nada.
 */
import { useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, CheckCircle2, Loader2, PhoneCall, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PanelEmpty, PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { TELEPHONY_PATH } from "@shared/zadarma";
import { when } from "./telefoniaUi";

type Conflict = inferRouterOutputs<AppRouter>["zadarma"]["usageConflicts"][number];
type Review = inferRouterOutputs<AppRouter>["zadarma"]["usageReviews"][number];
const REASON_MIN = 8;

function Reading({ title, r, highlight }: { title: string; r: Conflict["accepted"]; highlight?: boolean }) {
  const { t } = useI18n();
  const source = r.source === "webhook" ? t("telefoniaConsumo.sourceWebhook") : r.source === "backfill" ? t("telefoniaConsumo.sourceBackfill") : t("telefoniaConsumo.sourceReview");
  return (
    <div className={`rounded-lg border p-3 ${highlight ? "border-primary/40 bg-primary/5" : "border-border"}`}>
      <p className="text-xs font-medium uppercase text-muted-foreground">{title}</p>
      <p className="mt-1 text-2xl font-semibold text-foreground" data-testid="reading-seconds">{r.seconds} s</p>
      <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        <dd>{r.version == null ? t("telefoniaConsumo.noVersion") : t("telefoniaConsumo.providerVersion", { version: r.version })}</dd>
        <dd>{t("telefoniaConsumo.provenance", { source })}{r.noticeRef ? ` · ${t("telefoniaConsumo.noticeRef", { ref: r.noticeRef })}` : ""}</dd>
        <dd>{t("telefoniaConsumo.receivedAt", { date: when(r.at) })}</dd>
      </dl>
    </div>
  );
}

function ConflictCard({ c, onDone }: { c: Conflict; onDone: () => void }) {
  const { t } = useI18n();
  const [choose, setChoose] = useState<"accepted" | "candidate">("candidate");
  const [reason, setReason] = useState("");
  const resolve = trpc.zadarma.usageResolve.useMutation({
    onSuccess: () => { toast.success(t("telefoniaConsumo.saved")); onDone(); },
    // «Ya resuelto» o «cambió»: se refresca la lista para ver el estado real
    onError: (e) => { toastError(e); onDone(); },
  });
  const direction = c.direction === "out" ? t("telefoniaConsumo.directionOut") : c.direction === "internal" ? t("telefoniaConsumo.directionInternal") : t("telefoniaConsumo.directionIn");
  const valid = reason.trim().length >= REASON_MIN;
  return (
    <article className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={`${t("telefoniaConsumo.call")} ${c.callKey}`}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{t("telefoniaConsumo.call")} <span className="font-mono">{c.callKey}</span></h3>
        <p className="text-xs text-muted-foreground">{direction} · {when(c.occurredAt)}</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2">
        <Reading title={t("telefoniaConsumo.current")} r={c.accepted} highlight />
        <Reading title={t("telefoniaConsumo.other")} r={c.candidate} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-foreground">{t("telefoniaConsumo.decision")}</legend>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name={`choose-${c.callKey}`} checked={choose === "accepted"} onChange={() => setChoose("accepted")} />{t("telefoniaConsumo.keepCurrent", { seconds: c.accepted.seconds })}</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name={`choose-${c.callKey}`} checked={choose === "candidate"} onChange={() => setChoose("candidate")} />{t("telefoniaConsumo.useOther", { seconds: c.candidate.seconds })}</label>
      </fieldset>
      <label className="block space-y-1">
        <span className="text-sm font-medium text-foreground">{t("telefoniaConsumo.reason")}</span>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={2} placeholder={t("telefoniaConsumo.reasonPlaceholder")} aria-describedby={`reason-help-${c.callKey}`} />
        <span id={`reason-help-${c.callKey}`} className="block text-xs text-muted-foreground">{t("telefoniaConsumo.reasonHelp", { min: REASON_MIN })}</span>
      </label>
      <div className="flex justify-end">
        <Button size="sm" disabled={!valid || resolve.isPending} onClick={() => resolve.mutate({ callKey: c.callKey, choose, reason: reason.trim(), expectedRevision: c.revision })}>
          {resolve.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />{t("telefoniaConsumo.resolving")}</> : t("telefoniaConsumo.resolve")}
        </Button>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">{t("telefoniaConsumo.historyTitle")}</summary>
        <ul className="mt-1 space-y-0.5">
          {c.history.map((h) => <li key={h.id}>{when(h.createdAt)} · {t(`telefoniaConsumo.outcome.${h.outcome}`)} · {h.seconds} s</li>)}
          {c.history.length === 0 && <li>{t("telefoniaConsumo.historyEmpty")}</li>}
        </ul>
      </details>
    </article>
  );
}

function Recent({ rows }: { rows: Review[] }) {
  const { t } = useI18n();
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t("telefoniaConsumo.recentEmpty")}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-muted-foreground"><tr><th className="py-1 pr-3">{t("telefoniaConsumo.colWhen")}</th><th className="pr-3">{t("telefoniaConsumo.colCall")}</th><th className="pr-3">{t("telefoniaConsumo.colResult")}</th><th className="pr-3">{t("telefoniaConsumo.colBy")}</th><th>{t("telefoniaConsumo.colReason")}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-border align-top">
              <td className="py-1.5 pr-3 whitespace-nowrap">{when(r.createdAt)}</td>
              <td className="pr-3 font-mono text-xs">{r.callKey}</td>
              <td className="pr-3">{r.deltaSeconds === 0 ? t("telefoniaConsumo.resultKept", { seconds: r.seconds }) : t("telefoniaConsumo.resultAdopted", { seconds: r.seconds, delta: `${r.deltaSeconds > 0 ? "+" : ""}${r.deltaSeconds}` })}</td>
              <td className="pr-3">{r.actorName ?? t("telefoniaConsumo.unknownUser")}</td>
              <td>{r.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ConsumoLlamadas() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const conflicts = trpc.zadarma.usageConflicts.useQuery(undefined, { retry: false });
  const reviews = trpc.zadarma.usageReviews.useQuery({ limit: 30 }, { retry: false });
  const [period, setPeriod] = useState<"month" | "last30" | "all">("month");
  const report = trpc.zadarma.usageReport.useQuery({ period }, { retry: false });
  const refetch = () => { void utils.zadarma.usageConflicts.invalidate(); void utils.zadarma.usageReviews.invalidate(); void utils.zadarma.usageReport.invalidate(); };
  return (
    <AdminLayout>
      <div className="mx-auto max-w-4xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title={t("telefoniaConsumo.title")} description={t("telefoniaConsumo.description")} />
        <div role="note" className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p><strong>{t("telefoniaConsumo.infoTitle")}</strong> {t("telefoniaConsumo.infoText")}</p>
        </div>
        {report.data && (
          <div data-testid="usage-registered" className="space-y-2 rounded-xl border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{t("telefoniaConsumo.registered")}</strong>
              <select aria-label={t("telefoniaConsumo.period")} className="rounded-md border border-border bg-background px-2 py-1" value={period} onChange={(e) => setPeriod(e.target.value as typeof period)}>
                <option value="month">{t("telefoniaConsumo.periodMonth")}</option>
                <option value="last30">{t("telefoniaConsumo.periodLast30")}</option>
                <option value="all">{t("telefoniaConsumo.periodAll")}</option>
              </select>
            </div>
            <p data-testid="usage-total">{t("telefoniaConsumo.registeredValue", { calls: report.data.calls, seconds: report.data.seconds, minutes: (Math.round((report.data.seconds / 60) * 10) / 10).toLocaleString() })}</p>
            <p className="text-muted-foreground" data-testid="usage-split">{t("telefoniaConsumo.splitValue", { inCalls: report.data.inbound.calls, inSeconds: report.data.inbound.seconds, outCalls: report.data.outbound.calls, outSeconds: report.data.outbound.seconds })}</p>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">{t("telefoniaConsumo.openTitle")}</h2>
          <div className="flex gap-2">
            <Button asChild size="sm" variant="ghost"><Link href={TELEPHONY_PATH}>←</Link></Button>
            <Button size="sm" variant="outline" onClick={refetch} disabled={conflicts.isFetching}><RefreshCw className="mr-2 h-4 w-4" />{t("telefoniaConsumo.refresh")}</Button>
          </div>
        </div>
        {conflicts.isLoading ? <PanelLoading /> : conflicts.isError || !conflicts.data ? <PanelError error={conflicts.error} onRetry={() => conflicts.refetch()} /> : conflicts.data.length === 0 ? (
          <PanelEmpty icon={<CheckCircle2 />} title={t("telefoniaConsumo.emptyTitle")} description={t("telefoniaConsumo.emptyText")} />
        ) : (
          <div className="space-y-3">{conflicts.data.map((c) => <ConflictCard key={`${c.callKey}-${c.revision}`} c={c} onDone={refetch} />)}</div>
        )}
        <section className="space-y-2 rounded-xl border border-border bg-card p-4">
          <h2 className="text-base font-semibold text-foreground">{t("telefoniaConsumo.recentTitle")}</h2>
          {reviews.isLoading ? <PanelLoading /> : reviews.isError ? <PanelError error={reviews.error} onRetry={() => reviews.refetch()} /> : <Recent rows={reviews.data ?? []} />}
        </section>
      </div>
    </AdminLayout>
  );
}
