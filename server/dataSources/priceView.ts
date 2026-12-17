/**
 * D2 — Cómo se pinta un precio de un bloque (BORRADOR). Función pura entre lo que el bloque guarda y lo que la web muestra.
 *  - Sin referencia: texto manual, contratación como hoy (compatibilidad total con las páginas guardadas).
 *  - Con referencia: SOLO el catálogo. Si no hay estado resuelto, o está retirada/indisponible/no contratable online: NUNCA el texto
 *    manual (puede estar obsoleto) y nunca contratar.
 */
import type { PriceRef, PriceState } from "./planPriceRef";

export interface ManualPrice { price?: string; period?: string; note?: string }
export type PriceMode = "manual" | "catalog" | "consult" | "hidden";
export interface PriceView {
  mode: PriceMode;
  /** Texto de precio a pintar; null = no pintar precio. */
  text: string | null;
  periodText: string | null;
  taxNote: string | null;
  /** `enabled`: el botón de contratar puede salir (la contratación real siempre revalida en servidor). */
  contract: "enabled" | "disabled";
  state: PriceState["state"] | "unresolved" | null;
}

const T: Record<string, { month: string; year: string; excluded: string; included: string }> = {
  es: { month: "/mes", year: "/año", excluded: "IVA no incluido", included: "IVA incluido" },
  de: { month: "/Monat", year: "/Jahr", excluded: "zzgl. MwSt.", included: "inkl. MwSt." },
  en: { month: "/month", year: "/year", excluded: "VAT not included", included: "VAT included" },
};
const tr = (locale: string) => T[locale.slice(0, 2).toLowerCase()] ?? T.es;

export function formatCents(cents: number, currency: string, locale: string): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
}

export function priceView(manual: ManualPrice, ref: PriceRef | null, state: PriceState | null, locale = "es"): PriceView {
  if (!ref) return { mode: "manual", text: manual.price ?? null, periodText: manual.period ?? null, taxNote: manual.note ?? null, contract: "enabled", state: null };
  if (!state) return { mode: "hidden", text: null, periodText: null, taxNote: null, contract: "disabled", state: "unresolved" };
  if (state.state === "available") {
    const t = tr(locale);
    return { mode: "catalog", text: formatCents(state.amountCents, state.currency, locale), periodText: state.period === "month" ? t.month : t.year, taxNote: state.tax.treatment === "excluded" ? t.excluded : t.included, contract: "enabled", state: "available" };
  }
  if (state.state === "on_request") return { mode: "consult", text: null, periodText: null, taxNote: null, contract: "disabled", state: "on_request" };
  return { mode: "hidden", text: null, periodText: null, taxNote: null, contract: "disabled", state: state.state };
}
