/**
 * D2 — Pantalla de «nueva confirmación» cuando, antes de pagar, cambian las condiciones o el importe del catálogo publicado.
 * Presentacional y SIN cablear: la recibe la capa de contratación cuando el servidor responde «reconfirm»
 * (server/stripe/catalogRevalidation.ts). No inicia ningún cobro; «Confirmar» solo avisa al padre, que debe crear de nuevo la
 * contratación con las condiciones vigentes. Importes siempre sin IVA, con el IVA aparte.
 */
import * as React from "react";

export interface TermsSnapshot {
  netCents: number;
  currency: string;
  catalogVersion: string;
  /** Periodicidad con la que se presentó. */
  interval: "month" | "year";
}
export interface ReconfirmCurrent extends TermsSnapshot {
  taxRateBp: number;
}
export interface ReconfirmTermsProps {
  previous: TermsSnapshot;
  current: ReconfirmCurrent;
  /** Qué cambió, ya redactado por el servidor (sin datos internos). */
  changes: string[];
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const formatMoney = (cents: number, currency: string, locale = "es-ES") =>
  new Intl.NumberFormat(locale, { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);

const period = (i: "month" | "year") => (i === "month" ? "al mes" : "al año");

export function ReconfirmTerms({ previous, current, changes, busy, onConfirm, onCancel }: ReconfirmTermsProps) {
  const vat = Math.round((current.netCents * current.taxRateBp) / 10_000);
  const amountChanged = previous.netCents !== current.netCents || previous.currency.toUpperCase() !== current.currency.toUpperCase();
  const delta = current.netCents - previous.netCents;
  return (
    <section role="alertdialog" aria-labelledby="reconfirm-title" aria-describedby="reconfirm-desc" data-testid="reconfirm-terms" className="mx-auto max-w-lg rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-slate-900">
      <h2 id="reconfirm-title" className="text-lg font-semibold">Las condiciones han cambiado</h2>
      <p id="reconfirm-desc" className="mt-1">Antes de pagar, revisa las condiciones vigentes. No se ha cobrado nada.</p>
      {amountChanged ? (
        <dl className="mt-3 grid grid-cols-2 gap-2" data-testid="reconfirm-amounts">
          <dt>Antes</dt>
          <dd className="text-right line-through" data-testid="reconfirm-before">{formatMoney(previous.netCents, previous.currency)} {period(previous.interval)}</dd>
          <dt className="font-semibold">Ahora</dt>
          <dd className="text-right font-semibold" data-testid="reconfirm-now">{formatMoney(current.netCents, current.currency)} {period(current.interval)}</dd>
          <dt>Diferencia</dt>
          <dd className="text-right" data-testid="reconfirm-delta">{delta > 0 ? "+" : ""}{formatMoney(delta, current.currency)}</dd>
          <dt>IVA ({(current.taxRateBp / 100).toLocaleString("es-ES")} %, aparte)</dt>
          <dd className="text-right" data-testid="reconfirm-vat">{formatMoney(vat, current.currency)}</dd>
        </dl>
      ) : (
        <p className="mt-3" data-testid="reconfirm-same-amount">El importe es el mismo ({formatMoney(current.netCents, current.currency)} {period(current.interval)}, sin IVA), pero han cambiado otras condiciones del catálogo.</p>
      )}
      {changes.length > 0 && (
        <ul className="mt-3 list-disc pl-5" data-testid="reconfirm-changes">
          {changes.map((c) => <li key={c}>{c}</li>)}
        </ul>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className="rounded-md border px-3 py-2" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="rounded-md bg-primary px-3 py-2 text-primary-foreground hover:bg-primary/90 disabled:opacity-50" onClick={onConfirm} disabled={busy} data-testid="reconfirm-accept">Confirmar las nuevas condiciones</button>
      </div>
    </section>
  );
}

/** Datos simulados para QA y pruebas (ningún pedido ni cliente reales). */
export const RECONFIRM_SAMPLE: Pick<ReconfirmTermsProps, "previous" | "current" | "changes"> = {
  previous: { netCents: 2900, currency: "EUR", catalogVersion: "qa-v1", interval: "month" },
  current: { netCents: 3100, currency: "EUR", catalogVersion: "qa-v2", interval: "month", taxRateBp: 2100 },
  changes: ["catálogo: qa-v1 → qa-v2", "importe (sin IVA, céntimos): 2900 → 3100"],
};
