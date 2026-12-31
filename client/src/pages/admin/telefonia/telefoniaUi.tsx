/**
 * Piezas comunes de las pantallas de telefonía (Mis números, Voice, WhatsApp, Centralita y SMS): una sola forma de mostrar el
 * modo de prueba, el estado de un número y los formularios, para que todo se sienta como Elephant Connect.
 */
import type { ReactNode } from "react";
import { FlaskConical } from "lucide-react";
import { StatusBadge } from "@/components/admin/PanelUi";
import { type NumberStatus } from "@shared/zadarma";
import { LOCALE_META } from "@shared/i18n/core";
import { useI18n } from "@/i18n/I18nProvider";
import { getCurrentLocale } from "@/i18n/standalone";

export const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export const sectionClass = "space-y-4 rounded-xl border border-border bg-card p-4";

export function Section({ icon, title, help, children, id }: { icon?: ReactNode; title: string; help?: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className={sectionClass}>
      <div className="flex items-start gap-3">
        {icon && <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">{icon}</span>}
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {help && <p className="text-sm text-muted-foreground">{help}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm font-medium text-foreground">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Aviso permanente cuando Zadarma está simulado: nada de lo que se ve se ha contratado ni cobrado de verdad. */
export function SimulatedBanner({ mode }: { mode: "simulated" | "live" | undefined }) {
  const { t } = useI18n();
  if (mode !== "simulated") return null;
  return (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <p><span className="font-medium">{t("telefoniaA.ui.simulatedTitle")}</span> {t("telefoniaA.ui.simulatedText")}</p>
    </div>
  );
}

const TONES: Record<NumberStatus, "success" | "warning" | "danger" | "info" | "neutral"> = {
  active: "success", reserved: "info", pending_activation: "info", requested: "info", docs_pending: "warning", suspended: "danger", failed: "danger", released: "neutral",
};
export function NumberStatusBadge({ status }: { status: NumberStatus }) {
  const { t } = useI18n();
  return <StatusBadge tone={TONES[status]}>{t(`telefoniaA.numberStatus.${status}`)}</StatusBadge>;
}

// El proveedor puede entregar una moneda vacía o una fecha ilegible: se muestra lo que hay, sin lanzar (Intl lanza y tumba la página).
export function money(v: number | null | undefined, currency: string | null = "EUR"): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const tag = LOCALE_META[getCurrentLocale()].tag;
  try {
    return new Intl.NumberFormat(tag, { style: "currency", currency: currency ?? "" }).format(v);
  } catch {
    return [new Intl.NumberFormat(tag, { maximumFractionDigits: 4 }).format(v), currency].filter(Boolean).join(" ");
  }
}
export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(LOCALE_META[getCurrentLocale()].tag, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}
