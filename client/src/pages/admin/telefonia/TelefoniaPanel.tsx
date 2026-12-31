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
import { useI18n } from "@/i18n/I18nProvider";
import { NUMBERS_PATH, PBX_PATH, TELEPHONY_SETUP_PATH, TELEPHONY_USAGE_PATH } from "@shared/zadarma";
import { UPGRADE_PATH } from "@shared/adminNav";
import { NumberStatusBadge, SimulatedBanner, money, when } from "./telefoniaUi";
import { forbiddenCause } from "./forbidden";
import { ForbiddenState } from "./ForbiddenState";
import SpainJourneyCard from "./SpainJourneyCard";

function PartnerProgramLink() {
  const { t } = useI18n();
  const q = trpc.zadarma.partnerAccess.useQuery(undefined, { retry: false });
  if (!q.data?.operator) return null;
  return <Button asChild size="sm" variant="outline"><Link href="/admin/atencion-comercial/telefonia/socios">{t("telefoniaA.socios.operatorLink")}</Link></Button>;
}

type Panel = inferRouterOutputs<AppRouter>["zadarma"]["panel"];

type MissingStatus = "never" | "no_permission" | "unavailable" | "ok";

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
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [value, setValue] = useState<string | null>(null);
  const save = trpc.zadarma.setLowBalanceThreshold.useMutation({ onSuccess: () => { toast.success(t("telefoniaA.panel.alertSaved")); setValue(null); void utils.zadarma.panel.invalidate(); }, onError: (e) => toastError(e) });
  const text = value ?? (current == null ? "" : String(current));
  const n = text.trim() === "" ? null : Number(text.replace(",", "."));
  return (
    <div className="flex flex-wrap items-end gap-2 text-sm">
      <label className="space-y-1">
        <span className="block font-medium text-foreground">{t("telefoniaA.panel.thresholdLabel", { currency })}</span>
        <Input className="w-40" inputMode="decimal" value={text} onChange={(e) => setValue(e.target.value)} placeholder={t("telefoniaA.panel.thresholdPlaceholder")} />
      </label>
      <Button size="sm" variant="outline" disabled={value === null || save.isPending || (n !== null && !(n >= 0))} onClick={() => save.mutate({ value: n })}>{t("telefoniaA.panel.saveAlert")}</Button>
    </div>
  );
}

function Content({ d }: { d: Panel }) {
  const { t } = useI18n();
  const MISSING = (s: MissingStatus) => (s === "ok" ? "—" : t(`telefoniaA.panel.missing.${s}`));
  const licenceText = (l: { licensed: boolean; pendingSetup: boolean }) => (l.licensed ? t("telefoniaA.licence.included") : l.pendingSetup ? t("telefoniaA.licence.pendingSetup") : t("telefoniaA.licence.notIncluded"));
  const u = d.usage.value;
  const usage = (v: ReactNode) => (u ? v : MISSING(d.usage.status));
  const tar = d.tariff.value;
  // Copias guardadas antes podían traer un importe 0 sin moneda (llamadas sin coste casado): no es un importe informado.
  const priced = u?.cost.filter((c) => c.currency) ?? [];
  const costUnknown = !!u && (!!u.unpriced || u.cost.length > priced.length);
  const usageCost = priced.length ? priced.map((c) => money(c.amount, c.currency)).join(" + ") : t(costUnknown ? "telefoniaA.panel.costNotReported" : "telefoniaA.panel.noUsage");
  return (
    <>
      {d.incidents.length > 0 && (
        <Block title={t("telefoniaA.panel.incidentsTitle")}>
          <ul className="space-y-1 text-sm">{d.incidents.map((i) => <li key={i.message} className={`flex gap-2 ${i.severity === "danger" ? "text-danger" : "text-warning"}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{i.message}</li>)}</ul>
        </Block>
      )}
      <Block title={t("telefoniaA.panel.billsTitle")} help={t("telefoniaA.panel.billsHelp")}>
        <dl className="grid gap-2 sm:grid-cols-3">
          <Stat label={t("telefoniaA.panel.balance")} value={d.balance.amount == null ? MISSING(d.balance.status) : money(d.balance.amount, d.balance.currency)} note={d.balance.low ? t("telefoniaA.panel.balanceLow") : t("telefoniaA.panel.balanceTopUp")} />
          <Stat label={t("telefoniaA.panel.tariff")} value={tar ? tar.name : MISSING(d.tariff.status)} note={tar?.monthlyFee != null ? t("telefoniaA.panel.perMonth", { amount: money(tar.monthlyFee, tar.currency) }) : undefined} />
          <Stat label={t("telefoniaA.panel.usageMonth")} value={usage(usageCost)} note={priced.length && u?.unpriced ? t("telefoniaA.panel.costPartial", { n: u.unpriced }) : undefined} />
        </dl>
        <Threshold current={d.balance.threshold} currency={d.balance.currency} />
      </Block>
      <Block title={t("telefoniaA.panel.licencesTitle")} help={t("telefoniaA.panel.licencesHelp")}>
        <ul className="grid gap-1 text-sm sm:grid-cols-2">{d.licences.map((l) => <li key={l.module} className="flex justify-between gap-2 rounded-md border border-border p-2"><span>{t(`telefoniaA.moduleName.${l.module}`)}</span><span className={l.licensed ? "text-success" : "text-muted-foreground"}>{licenceText(l)}</span></li>)}</ul>
        <Button asChild size="sm" variant="outline"><Link href={UPGRADE_PATH}>{t("telefoniaA.panel.seeModules")}</Link></Button>
      </Block>
      <Block title={t("telefoniaA.panel.callsTitle")}>
        <dl className="grid gap-2 sm:grid-cols-4">
          <Stat label={t("telefoniaA.panel.inbound")} value={usage(u?.inbound)} />
          <Stat label={t("telefoniaA.panel.outbound")} value={usage(u?.outbound)} />
          <Stat label={t("telefoniaA.panel.missed")} value={usage(u?.missed)} />
          <Stat label={t("telefoniaA.panel.smsSent")} value={d.sms ? d.sms.sent : t("telefoniaA.licence.notIncluded")} note={d.sms ? (d.sms.failed ? t("telefoniaA.panel.smsFailed", { n: d.sms.failed }) : t("telefoniaA.panel.smsFromElephant")) : undefined} />
        </dl>
        {u && u.recent.length > 0 && (
          <ul className="space-y-1 text-sm text-muted-foreground">
            {u.recent.map((c) => <li key={c.id}>{when(c.startedAt)} · {c.direction === "in" ? t("telefoniaA.panel.dirIn") : c.direction === "out" ? t("telefoniaA.panel.dirOut") : t("telefoniaA.panel.dirInternal")} · {c.from} → {c.to} · {c.disposition === "answered" ? t("telefoniaA.panel.dispSeconds", { n: c.seconds }) : c.disposition === "missed" ? t("telefoniaA.panel.dispMissed") : c.disposition === "busy" ? t("telefoniaA.panel.dispBusy") : t("telefoniaA.panel.dispFailed")}</li>)}
          </ul>
        )}
      </Block>
      <Block title={t("telefoniaA.panel.numbersTitle")}>
        {d.numbers.length === 0 ? <p className="text-sm text-muted-foreground">{t("telefoniaA.panel.noNumbers")}</p> : (
          <ul className="space-y-2">
            {d.numbers.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                <div>
                  <p className="font-medium text-foreground">{n.e164} <span className="font-normal text-muted-foreground">{n.destination ?? ""}</span></p>
                  <p className="text-muted-foreground">{n.services.length ? n.services.join(", ") : t("telefoniaA.panel.noServices")} · {t("telefoniaA.panel.feePerMonth", { fee: money(n.monthlyFee, n.currency) })}{n.paidUntil ? t("telefoniaA.panel.paidUntil", { date: when(n.paidUntil) }) : ""}</p>
                </div>
                <NumberStatusBadge status={n.status} />
              </li>
            ))}
          </ul>
        )}
        <Button asChild size="sm" variant="outline"><Link href={NUMBERS_PATH}>{t("telefoniaA.panel.manageNumbers")}</Link></Button>
      </Block>
      {d.pbx && (
        <Block title={t("telefoniaA.panel.pbxTitle")}>
          <p className="text-sm text-muted-foreground">{!d.pbx.configured ? t("telefoniaA.panel.pbxNotConfigured") : `${t("telefoniaA.panel.pbxCounts", { ext: t("telefoniaA.panel.pbxExtensions", { n: d.pbx.extensions }), groups: t("telefoniaA.panel.pbxGroups", { n: d.pbx.groups }) })} ${d.pbx.appliedAt ? t("telefoniaA.panel.pbxApplied", { date: when(d.pbx.appliedAt) }) : t("telefoniaA.panel.pbxPending")}`}</p>
          <Button asChild size="sm" variant="outline"><Link href={PBX_PATH}>{t("telefoniaA.panel.openPbx")}</Link></Button>
        </Block>
      )}
    </>
  );
}

const DIAG_TONE: Record<string, string> = {
  operational: "bg-success/15 text-success",
  configured: "bg-primary/10 text-primary",
  pending: "bg-warning/15 text-warning",
  unknown: "bg-muted text-muted-foreground",
  stale: "bg-warning/15 text-warning",
  not_configured: "bg-muted text-muted-foreground",
  error: "bg-destructive/15 text-destructive",
  not_licensed: "bg-muted text-muted-foreground",
};

/** Acceso a la revisión de discrepancias del consumo de llamadas (solo se muestra si el módulo está en vigor para quien lo ve). */
export function UsageReviewLink() {
  const { t } = useI18n();
  const q = trpc.zadarma.usageConflicts.useQuery(undefined, { retry: false });
  if (q.isLoading) return null;
  // Sin permiso o sin el módulo: la tarjeta no aplica. Cualquier otro fallo se dice, no se oculta.
  if (q.isError && forbiddenCause(q.error)) return null;
  if (q.isError || !q.data) return <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{t("telefoniaA.panel.reviewLoadFailed")}</p>;
  const n = q.data.length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4 text-sm">
      <div>
        <p className="font-semibold text-foreground">{t("telefoniaConsumo.openFromPanel")} · {n === 0 ? t("telefoniaConsumo.openNone") : t("telefoniaConsumo.openCount", { count: n })}</p>
        <p className="text-muted-foreground">{t("telefoniaConsumo.openFromPanelHelp")}</p>
      </div>
      <Button asChild size="sm" variant={n === 0 ? "outline" : "default"}><Link href={TELEPHONY_USAGE_PATH}>{t("telefoniaConsumo.openFromPanel")}</Link></Button>
    </div>
  );
}

/** Qué funciona y qué falta, servicio a servicio: conexión, configuración y funcionamiento verificado por separado. */
export function Diagnosis() {
  const { t } = useI18n();
  const q = trpc.zadarma.diagnosis.useQuery(undefined, { retry: false });
  if (q.isLoading) return null;
  if (q.isError && forbiddenCause(q.error)) return null;
  if (q.isError || !q.data) return <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{t("telefoniaA.panel.diagLoadFailed")}</p>;
  const { items, voice, phone } = q.data;
  return (
    <Block title={t("telefoniaA.panel.diag.title")} help={t("telefoniaA.panel.diag.help")}>
      {phone ? (
        <div className="rounded-lg border border-border p-3" data-testid="diag-phone">
          <p className="text-sm font-semibold text-foreground">{t("telefoniaA.panel.diag.phone")} <span data-testid="diag-phone-estado">{phone.label}</span></p>
          <p className="text-sm text-muted-foreground">{phone.summary}</p>
        </div>
      ) : null}
      <div className="rounded-lg border border-border p-3" data-testid="diag-voice">
        <p className="text-sm font-semibold text-foreground">{t("telefoniaA.panel.diag.voice")} <span data-testid="diag-voice-estado">{voice.label}</span></p>
        <p className="text-sm text-muted-foreground">{voice.summary}</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {items.filter((i) => i.state !== "not_licensed").map((i) => (
          <li key={i.service} className="rounded-lg border border-border p-3" data-diag={i.service}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-foreground">{i.label}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${DIAG_TONE[i.state] ?? ""}`}>{i.stateLabel}</span>
            </div>
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {i.checks.map((c) => (
                <li key={c.label}>{c.status === "ok" ? "✓" : c.status === "unknown" ? "?" : "•"} {c.label}{c.hint ? ` — ${c.hint}` : ""}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Block>
  );
}

export default function TelefoniaPanel() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.zadarma.panel.useQuery(undefined, { retry: false });
  const refresh = trpc.zadarma.refreshPanel.useMutation({ onSuccess: () => void utils.zadarma.invalidate(), onError: (e) => toastError(e) });
  const d = q.data;
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title={t("telefoniaA.panel.title")} description={t("telefoniaA.panel.description")} />
        {q.isLoading ? <PanelLoading /> : forbiddenCause(q.error) ? <ForbiddenState cause={forbiddenCause(q.error)!} /> : q.isError || !d ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <SimulatedBanner mode={d.mode} />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4 text-sm">
              <div>
                <p className="font-semibold text-foreground">{t(`telefoniaA.accountState.${d.connection.state}`)}</p>
                <p className="text-muted-foreground">{d.syncedAt ? t("telefoniaA.panel.lastUpdate", { date: when(d.syncedAt) }) : t("telefoniaA.panel.neverQueried")}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant={d.connection.connected ? "outline" : "default"}><Link href={TELEPHONY_SETUP_PATH}>{d.connection.connected ? t("telefoniaA.panel.openAssistant") : t("telefoniaA.panel.connectAccount")}</Link></Button>
                <Button size="sm" variant="outline" disabled={!d.connection.connected || refresh.isPending} onClick={() => refresh.mutate()}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaA.panel.refresh")}</Button>
              </div>
            </div>
            <Diagnosis />
            <UsageReviewLink />
            <Content d={d} />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
