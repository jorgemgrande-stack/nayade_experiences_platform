/**
 * HRDashboard — Dashboard del módulo Personal / RRHH.
 *
 * Todos los indicadores muestran datos reales (plantilla, tiempos,
 * vacaciones, coste laboral y control fiscal). Sin placeholders.
 */
import { Link } from "wouter";
import {
  Users, UserCheck, UserX, FileText, Clock, CalendarOff,
  Briefcase, Euro, AlertCircle, Banknote, Receipt, TrendingUp,
} from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { KpiCard } from "@/components/KpiCard";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import PeopleFirstSteps from "@/components/people/PeopleFirstSteps";

export default function HRDashboard() {
  const { t } = useI18n();
  const { data: counters, isLoading } = trpc.hr.employees.counters.useQuery();
  const { data: timeSummary } = trpc.hr.timeClock.summary.useQuery();
  const { data: fiscalSummary } = trpc.hr.fiscal.summary.useQuery();
  const { data: bonusSummary } = trpc.hr.bonus.summary.useQuery();
  const { data: quarterSummary } = trpc.hr.fiscal.quarterSummary.useQuery({ year: new Date().getFullYear() });
  // Quien no trabaja en todas las sedes no recibe estas cifras: las tarjetas se ocultan en vez de mostrar ceros
  const { data: laborExpenses, isError: laborHidden } = trpc.hr.fiscal.laborExpensesSummary.useQuery(undefined, { retry: false });
  const { data: leavesSummary } = trpc.hr.leaves.summary.useQuery();

  const total = counters?.total ?? 0;
  const active = counters?.active ?? 0;
  const inactive = counters?.inactive ?? 0;

  return (
    <AdminLayout title={t("hr.title")}>
      <div data-be="hr-page" className="min-h-screen bg-background text-foreground">
        {/* Header */}
        <div className="pt-4 sm:pt-6">
          <PanelPageHeader
            icon={<Briefcase />}
            title={t("hr.title")}
            description={t("hr.description")}
            actions={
              <>
                <Link
                  href="/admin/personal/empleados"
                  className="text-xs px-3 py-2 rounded-lg bg-primary/10 border border-primary/30 text-primary hover:bg-primary/20 transition-colors"
                >
                  {t("hr.viewEmployees")}
                </Link>
              </>
            }
          />
        </div>

        <div className="pt-5 empty:hidden">
          <PeopleFirstSteps />
        </div>

        {/* Sección 1: Plantilla */}
        <div className="py-5">
          <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/50 mb-3 flex items-center gap-2">
            <Users className="w-3.5 h-3.5" /> {t("hr.secStaff")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <KpiCard
              label={t("hr.active")}
              value={active}
              icon={UserCheck}
              color="emerald"
              subLabel={isLoading ? t("hr.loading") : t("hr.ofTotal", { n: total })}
              href="/admin/personal/empleados"
            />
            <KpiCard
              label={t("hr.inactive")}
              value={inactive}
              icon={UserX}
              color="rose"
              subLabel={t("hr.inactiveSub")}
            />
            <KpiCard
              label={t("hr.totalReg")}
              value={total}
              icon={Users}
              color="blue"
              subLabel={t("hr.totalRegSub")}
            />
            <KpiCard
              label={t("hr.portal")}
              value={counters?.withPortalAccess ?? 0}
              icon={UserCheck}
              color="violet"
              subLabel={t("hr.ofEmployees", { n: total })}
              href="/admin/personal/empleados"
            />
          </div>
        </div>

        {/* Sección 2: Tiempos y vacaciones */}
        <div className="py-5 border-t border-foreground/[0.05]">
          <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/50 mb-3 flex items-center gap-2">
            <Clock className="w-3.5 h-3.5" /> {t("hr.secTime")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <KpiCard
              label={t("hr.workingNow")}
              value={timeSummary?.workingNowCount ?? 0}
              icon={UserCheck}
              color="emerald"
              subLabel={
                timeSummary && timeSummary.workingNowCount > 0
                  ? timeSummary.workingNow.slice(0, 3).map(w => w.employeeName).filter(Boolean).join(", ")
                  : t("hr.nobodyClocked")
              }
              href="/admin/personal/fichajes"
            />
            <KpiCard
              label={t("hr.monthHours")}
              value={Math.round(timeSummary?.hoursMonth ?? 0)}
              suffix=" h"
              icon={Clock}
              color="blue"
              subLabel={t("hr.monthHoursSub")}
              href="/admin/personal/fichajes"
            />
            <KpiCard
              label={t("hr.incomplete")}
              value={timeSummary?.incompleteCount ?? 0}
              icon={AlertCircle}
              color={timeSummary && timeSummary.incompleteCount > 0 ? "rose" : "violet"}
              subLabel={t("hr.incompleteSub")}
              href="/admin/personal/fichajes?status=incomplete"
            />
            <KpiCard
              label={t("hr.pendingReq")}
              value={leavesSummary?.pendingCount ?? 0}
              icon={CalendarOff}
              color={leavesSummary && leavesSummary.pendingCount > 0 ? "amber" : "violet"}
              subLabel={
                leavesSummary && leavesSummary.pendingCount > 0
                  ? t("hr.daysToApprove", { n: leavesSummary.pendingDays })
                  : t("hr.noPendingReq")
              }
              href="/admin/personal/vacaciones"
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
            <KpiCard
              label={t("hr.vacApproved")}
              value={leavesSummary?.vacationsApprovedCount ?? 0}
              icon={CalendarOff}
              color="emerald"
              subLabel={t("hr.daysGranted", { n: leavesSummary?.vacationsApprovedDays ?? 0 })}
              href="/admin/personal/vacaciones"
            />
            <KpiCard
              label={t("hr.leavesGranted")}
              value={leavesSummary?.permitsApprovedCount ?? 0}
              icon={CalendarOff}
              color="blue"
              subLabel={t("hr.leavesGrantedSub")}
              href="/admin/personal/vacaciones"
            />
            <KpiCard
              label={t("hr.vacPending")}
              value={leavesSummary?.pendingDays ?? 0}
              icon={Clock}
              color="amber"
              subLabel={t("hr.awaitingDecision")}
              href="/admin/personal/vacaciones"
            />
          </div>
        </div>

        {/* Sección 3: Coste laboral */}
        <div className="py-5 border-t border-foreground/[0.05]">
          <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/50 mb-3 flex items-center gap-2">
            <Euro className="w-3.5 h-3.5" /> {t("hr.secCost")} · {fiscalSummary?.period ?? "–"}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <KpiCard
              label={t("hr.payrolls")}
              value={Math.round(fiscalSummary?.totalGross ?? 0)}
              suffix=" €"
              icon={FileText}
              color="orange"
              subLabel={t("hr.payrollsSub", { n: fiscalSummary?.payslipCount ?? 0 })}
              href="/admin/personal/nominas"
            />
            <KpiCard
              label={t("hr.ssEst")}
              value={Math.round(fiscalSummary?.totalSsCompanyEstimated ?? 0)}
              suffix=" €"
              icon={Banknote}
              color="violet"
              subLabel={
                fiscalSummary?.totalSsCompanyReal != null
                  ? t("hr.ssReal", { n: fiscalSummary.totalSsCompanyReal.toFixed(0) })
                  : t("hr.ssPending")
              }
              href="/admin/personal/remesas"
            />
            <KpiCard
              label={t("hr.irpf")}
              value={Math.round(fiscalSummary?.totalIrpf ?? 0)}
              suffix=" €"
              icon={Receipt}
              color="blue"
              subLabel={t("hr.monthSum")}
              href="/admin/personal/nominas"
            />
            <KpiCard
              label={t("hr.annualCost")}
              value={Math.round(fiscalSummary?.yearTotalCost ?? 0)}
              suffix=" €"
              icon={TrendingUp}
              color="emerald"
              subLabel={t("hr.annualCostSub")}
            />
          </div>
        </div>

        {/* Sección 3b: Bonus e Incentivos (Fase 6) */}
        <div className="py-5 border-t border-foreground/[0.05]">
          <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/50 mb-3 flex items-center gap-2">
            <TrendingUp className="w-3.5 h-3.5" /> {t("hr.secBonus")} · {bonusSummary?.period ?? "–"}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <KpiCard
              label={t("hr.bonusPaid")}
              value={Math.round(bonusSummary?.totalMonth ?? 0)}
              suffix=" €"
              icon={TrendingUp}
              color="emerald"
              subLabel={t("hr.bonusCount", { n: bonusSummary?.monthCount ?? 0 })}
              href="/admin/personal/bonus"
            />
            <KpiCard
              label={t("hr.cash")}
              value={Math.round(bonusSummary?.cashMonth ?? 0)}
              suffix=" €"
              icon={Euro}
              color="amber"
              subLabel={t("hr.cashSub")}
            />
            <KpiCard
              label={t("hr.toPay")}
              value={bonusSummary?.pendingCount ?? 0}
              icon={AlertCircle}
              color={bonusSummary && bonusSummary.pendingCount > 0 ? "rose" : "blue"}
              subLabel={bonusSummary?.pendingAmount ? t("hr.pendingAmount", { n: Math.round(bonusSummary.pendingAmount) }) : t("hr.noPending")}
              href="/admin/personal/bonus?status=pendiente"
            />
            <KpiCard
              label={t("hr.yearTotal")}
              value={Math.round(bonusSummary?.totalYear ?? 0)}
              suffix=" €"
              icon={TrendingUp}
              color="violet"
              subLabel={t("hr.yearAcc")}
            />
          </div>
        </div>

        {/* Sección 4: Control fiscal y alertas */}
        <div className="py-5 border-t border-foreground/[0.05]">
          <h2 className="text-xs font-bold uppercase tracking-widest text-foreground/50 mb-3 flex items-center gap-2">
            <Receipt className="w-3.5 h-3.5" /> {t("hr.secFiscal")}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <KpiCard
              label={t("hr.irpfYear")}
              value={Math.round(quarterSummary?.yearIrpfRetained ?? 0)}
              suffix=" €"
              icon={Receipt}
              color="blue"
              subLabel={t("hr.fiscalYearAcc")}
              href="/admin/personal/fiscal"
            />
            <KpiCard
              label={t("hr.ssYear")}
              value={Math.round(quarterSummary?.yearSsEstimated ?? 0)}
              suffix=" €"
              icon={Banknote}
              color="violet"
              subLabel={t("hr.ssYearSub")}
              href="/admin/personal/fiscal"
            />
            {!laborHidden && (
              <>
            <KpiCard
              label={t("hr.laborPending")}
              value={laborExpenses?.pendingCount ?? 0}
              icon={Euro}
              color={laborExpenses && laborExpenses.pendingCount > 0 ? "rose" : "emerald"}
              subLabel={
                laborExpenses && laborExpenses.pendingAmount > 0
                  ? t("hr.toReconcile", { n: Math.round(laborExpenses.pendingAmount) })
                  : t("hr.allReconciled")
              }
              href="/admin/contabilidad/gastos"
            />
            <KpiCard
              label={t("hr.laborPaid")}
              value={laborExpenses?.paidCount ?? 0}
              icon={Euro}
              color="emerald"
              subLabel={
                laborExpenses
                  ? t("hr.registered", { n: Math.round(laborExpenses.paidAmount) })
                  : "—"
              }
            />
              </>
            )}
          </div>
        </div>

      </div>
    </AdminLayout>
  );
}
