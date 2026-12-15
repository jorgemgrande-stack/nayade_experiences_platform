/**
 * Acceso corporativo (Mi Big Elephant): contexto y regreso al CRM central. El contexto es una cookie firmada y HttpOnly
 * puesta en /_corp/enter; no concede nada (la sesión y los permisos son los habituales del panel) y no es el modo soporte.
 *  - `CorporateBar`: barra «Volver al CRM» sobre las pantallas normales del panel (en la misma pestaña).
 *  - `CorporateBackButton`: el mismo regreso dentro de editores a pantalla completa (Elephant Studio).
 */
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";

interface Ctx { corporate: boolean; returnUrl?: string; name?: string }

export function useCorporateContext(): Ctx | null {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/_corp/context", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Ctx>) : null))
      .then((c) => live && c?.corporate && c.returnUrl && setCtx(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return ctx;
}

/** Olvida el contexto corporativo y vuelve al CRM (la sesión del panel no se cierra). Devuelve false si no pudo. */
export async function backToCrm(): Promise<boolean> {
  try {
    const r = await fetch("/_corp/exit", { method: "POST", credentials: "same-origin" });
    const j = (await r.json()) as { returnUrl?: string | null };
    if (!j.returnUrl) return false;
    window.location.assign(j.returnUrl);
    return true;
  } catch {
    return false;
  }
}

export function CorporateBar() {
  const { t } = useI18n();
  const ctx = useCorporateContext();
  const [error, setError] = useState(false);
  if (!ctx) return null;
  return (
    <div role="navigation" aria-label="Mi Big Elephant" data-corporate-bar className="relative flex items-center gap-3 bg-slate-900 px-4 py-1.5 text-sm text-white">
      <button type="button" onClick={async () => setError(!(await backToCrm()))} title={t("corporateBar.backTitle")} className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1 font-medium hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t("corporateBar.back")}
      </button>
      <span className="min-w-0 flex-1 truncate text-white/80">{t("corporateBar.label", { name: ctx.name || "" })}</span>
      {error && <span role="alert" className="text-xs text-amber-300">{t("corporateBar.error")}</span>}
    </div>
  );
}

/** Para editores a pantalla completa: botón compacto con el mismo regreso (solo aparece con contexto corporativo). */
export function CorporateBackButton({ className }: { className?: string }) {
  const { t } = useI18n();
  const ctx = useCorporateContext();
  if (!ctx) return null;
  return (
    <button type="button" data-corporate-back onClick={() => void backToCrm()} title={t("corporateBar.backTitle")} className={className ?? "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"}>
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{t("corporateBar.back")}</span>
    </button>
  );
}
