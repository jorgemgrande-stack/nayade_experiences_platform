/** Resumen compacto de clientes. Los pedidos por preparar ya están en «Requiere atención»; Academy tiene el suyo. */
import { Link } from "wouter";
import { ArrowRight, Users, type LucideIcon } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { HomePeriod, HomeSummary } from "@shared/coreHomeSummary";

function Compact({ icon: Icon, label, value, detail, href }: { icon: LucideIcon; label: string; value: string; detail: string; href: string }) {
  return (
    <Link href={href} className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-4 shadow-sm hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Icon className="h-5 w-5 shrink-0 text-info" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
      <span className="shrink-0 text-2xl font-bold tabular-nums text-foreground">{value}</span>
      <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
    </Link>
  );
}

export function ModuleSummaries({ days, summary, can }: { days: HomePeriod; summary: HomeSummary; can: { clients: boolean } }) {
  const { t, format: f } = useI18n();
  const value = (s: { data: { count: number } | null }) => (s.data ? f.number(s.data.count) : t("home.source.unavailable"));
  const items = [
    can.clients && summary.newClients && <Compact key="c" icon={Users} label={t("home.summary.newClients")} detail={t("home.kpi.lastDays", { days })} value={value(summary.newClients)} href="/admin/crm/clientes" />,
  ].filter(Boolean);
  if (!items.length) return null;
  return <div data-be="home-resumen" className="grid gap-3 sm:grid-cols-2">{items}</div>;
}
