/**
 * Acceso corporativo (Mi Big Elephant): navegación corporativa dentro del panel y regreso al CRM central.
 * El contexto es una cookie firmada y HttpOnly puesta en /_corp/enter; no concede nada (la sesión y los permisos son los
 * habituales del panel) y no es el modo soporte. Solo existe con esa cookie válida: las empresas comerciales no la ven.
 *  - `CorporateBar`: barra sobre las pantallas normales del panel (misma pestaña). Identifica a Big Elephant, lleva al CRM
 *    (Dashboard, Mi espacio, Elephant Connect, Mis recursos según los permisos del empleado) y enlaza directamente los
 *    módulos corporativos con licencia activa, sin volver al CRM para cambiar de uno a otro.
 *  - `CorporateBackButton`: el mismo regreso dentro de editores a pantalla completa (Elephant Studio).
 * Los destinos del CRM los resuelve y valida el servidor (lista cerrada); el navegador nunca elige una URL.
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Building2 } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { navLabel } from "@shared/i18n/navLabels";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { modulesWhere, type CrmTarget, type InternalModuleEntry } from "@shared/corporateNav";

export interface CorporateCtx {
  corporate: boolean;
  returnUrl?: string;
  name?: string;
  licenseClass?: string | null;
  /** Destinos del CRM ya resueltos por el servidor y permitidos para este empleado. */
  links?: Array<{ target: CrmTarget; href: string }>;
}

export function useCorporateContext(): CorporateCtx | null {
  const [ctx, setCtx] = useState<CorporateCtx | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/_corp/context", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<CorporateCtx>) : null))
      .then((c) => live && c?.corporate && c.returnUrl && setCtx(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return ctx;
}

/** Olvida el contexto corporativo y va al CRM (la sesión del panel no se cierra). Sin `to`, vuelve a donde estaba. Devuelve false si no pudo. */
export async function backToCrm(to?: CrmTarget): Promise<boolean> {
  try {
    const r = await fetch("/_corp/exit", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(to ? { to } : {}) });
    const j = (await r.json()) as { returnUrl?: string | null };
    if (!j.returnUrl) return false;
    window.location.assign(j.returnUrl);
    return true;
  } catch {
    return false;
  }
}


const linkCls = "inline-flex shrink-0 items-center rounded-md px-2.5 py-1 text-foreground/85 hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export interface CorporateBarViewProps {
  ctx: CorporateCtx;
  modules: InternalModuleEntry[];
  /** Ruta actual del panel (para marcar el módulo en el que se está). */
  location: string;
  error?: boolean;
  onBack: () => void;
  onCrm: (target: CrmTarget) => void;
}

/** Presentación pura de la barra (sin red ni enrutador propio): se prueba con datos fijos. */
export function CorporateBarView({ ctx, modules, location, error, onBack, onCrm }: CorporateBarViewProps) {
  const { t, locale } = useI18n();
  const links = ctx.links ?? [];
  return (
    <div role="navigation" aria-label={t("corporateBar.navLabel")} data-corporate-bar className="relative flex items-center gap-2 border-b border-border bg-card px-3 py-1.5 text-sm text-card-foreground sm:px-4">
      <span data-corporate-brand className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-foreground/10 px-2.5 py-1 font-semibold">
        <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
        {t("corporateBar.brand")}
      </span>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent)]">
        {links.length > 0 && (
          <ul data-corporate-crm className="flex shrink-0 items-center gap-1" aria-label={t("corporateBar.crmLinks")}>
            {links.map((l) => (
              <li key={l.target}>
                <a href={l.href} data-crm-target={l.target} className={linkCls} onClick={(e) => { e.preventDefault(); onCrm(l.target); }}>
                  {t(`corporateBar.link.${l.target}`)}
                </a>
              </li>
            ))}
          </ul>
        )}
        {modules.length > 0 && links.length > 0 && <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-foreground/25" />}
        {modules.length > 0 && (
          <ul data-corporate-modules className="flex shrink-0 items-center gap-1" aria-label={t("corporateBar.modulesLabel")}>
            {modules.map((m) => {
              const current = location === m.href || location.startsWith(m.href + "/") || location.startsWith(m.href + "?");
              return (
                <li key={m.id}>
                  <Link href={m.href} data-module={m.id} aria-current={current ? "page" : undefined} className={`${linkCls} ${current ? "bg-foreground/15 font-medium text-foreground" : ""}`}>
                    {navLabel(m.label, locale)}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <span className="hidden min-w-0 max-w-[14rem] truncate text-muted-foreground xl:inline" title={ctx.name}>{ctx.name}</span>
      {error && <span role="alert" className="text-xs text-amber-300">{t("corporateBar.error")}</span>}
      <button type="button" onClick={onBack} title={t("corporateBar.backTitle")} className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-foreground/10 px-3 py-1 font-medium hover:bg-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t("corporateBar.back")}
      </button>
    </div>
  );
}

export function CorporateBar() {
  const ctx = useCorporateContext();
  const sub = usePanelSubscription();
  const [location] = useLocation();
  const [error, setError] = useState(false);
  if (!ctx) return null;
  // Módulos con licencia activa de la propia empresa (capacidades reales); nada mientras carga o con error
  const modules = sub.mode === "tasks" ? modulesWhere((c) => sub.can(c)) : [];
  return <CorporateBarView ctx={ctx} modules={modules} location={location} error={error} onBack={async () => setError(!(await backToCrm()))} onCrm={async (to) => setError(!(await backToCrm(to)))} />;
}

/** Para editores a pantalla completa: botón compacto con el mismo regreso (solo aparece con contexto corporativo). */
export function CorporateBackButton({ className }: { className?: string }) {
  const { t } = useI18n();
  const ctx = useCorporateContext();
  if (!ctx) return null;
  return (
    <button type="button" data-corporate-back onClick={() => void backToCrm()} title={t("corporateBar.backTitle")} className={className ?? "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-medium text-card-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"}>
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{t("corporateBar.back")}</span>
    </button>
  );
}
