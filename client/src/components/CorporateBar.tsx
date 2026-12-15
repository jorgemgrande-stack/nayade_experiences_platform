/**
 * Barra del acceso corporativo (Mi Big Elephant). Aparece solo cuando el empleado ha entrado desde el CRM central
 * (cookie de contexto firmada en /_corp/enter): identidad del empleado y «Volver al CRM» en la MISMA pestaña.
 * No concede nada: la sesión y los permisos son los habituales del panel. No es el modo soporte (sin caducidad ni vetos).
 */
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";

interface Ctx { corporate: boolean; returnUrl?: string; name?: string }

export function CorporateBar() {
  const { t } = useI18n();
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/_corp/context", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Ctx>) : null))
      .then((c) => live && c?.corporate && setCtx(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!ctx?.corporate || !ctx.returnUrl) return null;
  const back = async () => {
    setError(false);
    try {
      const r = await fetch("/_corp/exit", { method: "POST", credentials: "same-origin" });
      const j = (await r.json()) as { returnUrl?: string | null };
      if (!j.returnUrl) return setError(true);
      window.location.assign(j.returnUrl);
    } catch {
      setError(true);
    }
  };
  return (
    <div role="navigation" aria-label="Mi Big Elephant" data-corporate-bar className="relative flex items-center gap-3 bg-slate-900 px-4 py-1.5 text-sm text-white">
      <button type="button" onClick={back} title={t("corporateBar.backTitle")} className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1 font-medium hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t("corporateBar.back")}
      </button>
      <span className="min-w-0 flex-1 truncate text-white/80">{t("corporateBar.label", { name: ctx.name || "" })}</span>
      {error && <span role="alert" className="text-xs text-amber-300">{t("corporateBar.error")}</span>}
    </div>
  );
}
