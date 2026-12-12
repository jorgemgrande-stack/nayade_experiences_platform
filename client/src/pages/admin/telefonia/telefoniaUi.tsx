/**
 * Piezas comunes de las pantallas de telefonía (Mis números, Voice, WhatsApp, Centralita y SMS): una sola forma de mostrar el
 * modo de prueba, el estado de un número y los formularios, para que todo se sienta como Elephant Connect.
 */
import type { ReactNode } from "react";
import { FlaskConical } from "lucide-react";
import { StatusBadge } from "@/components/admin/PanelUi";
import { NUMBER_STATUS_LABELS, type NumberStatus } from "@shared/zadarma";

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
  if (mode !== "simulated") return null;
  return (
    <div role="status" className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <p><span className="font-medium">Recorrido de prueba.</span> Zadarma está simulado: no se contrata ningún número, no se cobra, no se envía ningún SMS ni se hace ninguna llamada real.</p>
    </div>
  );
}

const TONES: Record<NumberStatus, "success" | "warning" | "danger" | "info" | "neutral"> = {
  active: "success", reserved: "info", pending_activation: "info", requested: "info", docs_pending: "warning", suspended: "danger", failed: "danger", released: "neutral",
};
export function NumberStatusBadge({ status }: { status: NumberStatus }) {
  return <StatusBadge tone={TONES[status]}>{NUMBER_STATUS_LABELS[status]}</StatusBadge>;
}

export const money = (v: number | null | undefined, currency = "EUR") => (v == null ? "—" : new Intl.NumberFormat("es-ES", { style: "currency", currency }).format(v));
export const when = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "—");
