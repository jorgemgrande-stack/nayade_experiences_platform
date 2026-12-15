import { useState } from "react";
import { Loader2, SearchCheck } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { trpc } from "@/lib/trpc";
import { AUDIT_SCENARIOS, type AuditScenario, type AuditScenarioId } from "@shared/cookieAudit";

export default function CookieCheck() {
  const { t, locale } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.cookieAudit.last.useQuery(undefined, { refetchInterval: (query) => (query.state.data?.running ? 3000 : false) });
  const start = trpc.cookieAudit.start.useMutation({ onSuccess: () => utils.cookieAudit.last.invalidate(), onError: (e) => toast.error(e.message) });
  const [tab, setTab] = useState<AuditScenarioId>("antes");
  const report = q.data?.report ?? null;
  const running = q.data?.running ?? null;
  const scenario = report?.scenarios.find((s) => s.id === tab);
  return (
    <AdminLayout>
      <div className="space-y-4">
        <PanelPageHeader title={t("settingsGeneral.cookieCheck.title")} description={t("settingsGeneral.cookieCheck.subtitle")} />
        {q.isLoading ? (
          <PanelLoading />
        ) : q.error ? (
          <PanelError error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => start.mutate()} disabled={!q.data?.host || !!running || start.isPending}>
                {running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <SearchCheck className="mr-2 h-4 w-4" aria-hidden />}
                {t("settingsGeneral.cookieCheck.run")}
              </Button>
              <p className="text-sm text-muted-foreground" role="status">
                {!q.data?.host
                  ? t("settingsGeneral.cookieCheck.noDomain")
                  : running
                    ? t("settingsGeneral.cookieCheck.running", { n: Math.min(running.done + 1, running.total), total: running.total })
                    : report
                      ? t("settingsGeneral.cookieCheck.checked", { date: new Date(report.finishedAt).toLocaleString(locale), host: report.host, pages: report.pages.join(", ") })
                      : ""}
              </p>
            </div>
            {q.data?.error && <p className="text-sm text-danger" role="alert">{q.data.error}</p>}
            {!report ? (
              <PanelEmpty title={t("settingsGeneral.cookieCheck.never")} />
            ) : (
              <>
                <div role="tablist" className="flex flex-wrap gap-2">
                  {AUDIT_SCENARIOS.map((s) => {
                    const r = report.scenarios.find((x) => x.id === s.id);
                    return (
                      <Button key={s.id} role="tab" aria-selected={tab === s.id} data-scenario={s.id} size="sm" variant={tab === s.id ? "default" : "outline"} onClick={() => setTab(s.id)}>
                        {s.label}
                        {r && <span className="ml-2 text-xs opacity-75">{r.cookies.length} · {r.requests.length}</span>}
                      </Button>
                    );
                  })}
                </div>
                {scenario && <Scenario s={scenario} />}
                <details className="rounded-xl border border-border/60 p-4 text-sm text-muted-foreground">
                  <summary className="cursor-pointer font-medium text-foreground">{t("settingsGeneral.cookieCheck.limits")}</summary>
                  <ul className="mt-2 list-disc space-y-1 pl-5">{report.limits.map((l) => <li key={l}>{l}</li>)}</ul>
                </details>
              </>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  );
}

function Scenario({ s }: { s: AuditScenario }) {
  const { t } = useI18n();
  const status = s.status === "medido" ? "measured" : s.status === "no-aplica" ? "notApplicable" : "incomplete";
  const th = "py-2 pr-4 text-left font-medium text-muted-foreground";
  const td = "py-2 pr-4 align-top break-all";
  return (
    <div className="space-y-4" role="tabpanel">
      <p className="text-sm">
        <span className="font-semibold">{t(`settingsGeneral.cookieCheck.${status}`)}</span>
        {s.notes.map((n) => <span key={n} className="block text-muted-foreground">{n}</span>)}
      </p>
      <section className="rounded-xl border border-border/60 p-4">
        <h2 className="mb-2 font-semibold">{t("settingsGeneral.cookieCheck.cookies")}</h2>
        {!s.cookies.length ? (
          <p className="text-sm text-muted-foreground">{t("settingsGeneral.cookieCheck.noCookies")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th className={th}>{t("settingsGeneral.cookieCheck.name")}</th><th className={th}>{t("settingsGeneral.cookieCheck.domain")}</th><th className={th}>{t("settingsGeneral.cookieCheck.duration")}</th><th className={th}>{t("settingsGeneral.cookieCheck.integration")}</th></tr></thead>
              <tbody>
                {s.cookies.map((c) => (
                  <tr key={`${c.name}|${c.domain}`} className="border-t border-border/40">
                    <td className={td}>{c.name}</td>
                    <td className={td}>{c.domain} <span className="text-xs text-muted-foreground">({t(`settingsGeneral.cookieCheck.${c.thirdParty ? "third" : "own"}`)})</span></td>
                    <td className={td}>{c.days === null ? t("settingsGeneral.cookieCheck.session") : t("settingsGeneral.cookieCheck.days", { n: c.days })}</td>
                    <td className={td}>{c.integration ?? t("settingsGeneral.cookieCheck.unknown")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="rounded-xl border border-border/60 p-4">
        <h2 className="mb-2 font-semibold">{t("settingsGeneral.cookieCheck.requests")}</h2>
        {!s.requests.length ? (
          <p className="text-sm text-muted-foreground">{t("settingsGeneral.cookieCheck.noRequests")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th className={th}>{t("settingsGeneral.cookieCheck.destination")}</th><th className={th}>{t("settingsGeneral.cookieCheck.integration")}</th><th className={th}>{t("settingsGeneral.cookieCheck.times")}</th></tr></thead>
              <tbody>
                {s.requests.map((r) => (
                  <tr key={r.host + r.path} className="border-t border-border/40">
                    <td className={td}>{r.host}{r.path}{r.blocked && <span className="block text-xs text-muted-foreground">{t("settingsGeneral.cookieCheck.blocked")}</span>}</td>
                    <td className={td}>{r.integration ?? t("settingsGeneral.cookieCheck.unknown")}</td>
                    <td className={td}>{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
