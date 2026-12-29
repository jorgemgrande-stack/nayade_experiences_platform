/**
 * Pantallas comerciales (suscripción, uso del plan, ampliar, marketplace) en la EMPRESA CORPORATIVA INTERNA.
 * La empresa propia de Big Elephant no está bajo ningún plan comercial: no hay contratación, renovaciones, vencimientos ni
 * ofertas de mejora. Estas pantallas se sustituyen por una vista de su licencia corporativa y de los módulos que tiene
 * activos (los mismos que salen de sus licencias reales). La señal la fija el servidor (`licenseClass` del resumen de
 * suscripción); nunca se decide en el cliente por heurística.
 */
import type { ComponentType } from "react";
import { Link } from "wouter";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { useCorporateContext } from "@/components/CorporateBar";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { useI18n } from "@/i18n/I18nProvider";
import { navLabel } from "@shared/i18n/navLabels";
import { modulesWhere, type CrmTarget, type InternalModuleEntry } from "@shared/corporateNav";

export interface CorporateLicenseViewProps {
  modules: InternalModuleEntry[];
  /** Enlace a Elephant Connect en el CRM, ya validado por el servidor; null si el empleado no puede o no hay contexto. */
  connectHref: string | null;
  onConnect?: () => void;
}

/** Presentación pura (se prueba sin red). */
export function CorporateLicenseView({ modules, connectHref, onConnect }: CorporateLicenseViewProps) {
  const { t, locale } = useI18n();
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6" data-corporate-license-page>
      <PanelPageHeader icon={<ShieldCheck />} title={t("corporateBar.page.heading")} description={t("corporateBar.page.text")} />
      <section aria-labelledby="corp-modules" className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
        <h2 id="corp-modules" className="font-semibold text-foreground">{t("corporateBar.page.modulesTitle")}</h2>
        {modules.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("corporateBar.page.modulesNone")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {modules.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="font-medium text-foreground">{navLabel(m.label, locale)}</span>
                <Link href={m.href} className="text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {t("corporateBar.page.open")}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {connectHref && (
          <p className="mt-4">
            <a href={connectHref} data-crm-target={"connect" satisfies CrmTarget} onClick={(e) => { if (onConnect) { e.preventDefault(); onConnect(); } }} className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
              {t("corporateBar.page.manage")} <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </p>
        )}
      </section>
    </div>
  );
}

export function CorporateLicensePage() {
  const sub = usePanelSubscription();
  const ctx = useCorporateContext();
  const modules = sub.mode === "tasks" ? modulesWhere((c) => sub.can(c)) : [];
  const connect = ctx?.links?.find((l) => l.target === "connect")?.href ?? null;
  return (
    <AdminLayout>
      <CorporateLicenseView modules={modules} connectHref={connect} />
    </AdminLayout>
  );
}

/** Envuelve una pantalla comercial: en la empresa corporativa se muestra su licencia en lugar de planes, compras o límites. */
export function withoutCommercialPlan<P extends object>(Page: ComponentType<P>): ComponentType<P> {
  function Guarded(props: P) {
    const sub = usePanelSubscription();
    if (sub.isCorporate) return <CorporateLicensePage />;
    return <Page {...props} />;
  }
  Guarded.displayName = `withoutCommercialPlan(${Page.displayName ?? Page.name ?? "Page"})`;
  return Guarded;
}
