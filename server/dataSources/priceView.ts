/**
 * D2 — Cómo se pinta un precio de un bloque (BORRADOR). Función pura entre lo que el bloque guarda y lo que la web muestra.
 *  - Sin referencia: texto manual, contratación como hoy (compatibilidad total con las páginas guardadas).
 *  - Con referencia: SOLO el catálogo. Si no hay estado resuelto, o está retirada/indisponible/no contratable online: NUNCA el texto
 *    manual (puede estar obsoleto) y nunca contratar.
 */
import type { PriceRef, PriceState } from "./planPriceRef";

export interface ManualPrice { price?: string; period?: string; note?: string }
export type PriceMode = "manual" | "catalog" | "consult" | "hidden";
/** Textos de estado configurables por empresa e idioma (Studio › Sitio). Lo que falte usa el texto por defecto del idioma. */
export type StateTexts = Partial<Record<"on_request" | "coming_soon" | "in_preparation" | "retired" | "unavailable", string>>;
export interface PriceView {
  mode: PriceMode;
  /** Texto de precio a pintar; null = no pintar precio. */
  text: string | null;
  periodText: string | null;
  taxNote: string | null;
  /** Aviso en lugar del precio (p. ej. «Consultar»); null = nada. Nunca el texto manual. */
  message: string | null;
  /** `enabled`: el botón de contratar puede salir (la contratación real siempre revalida en servidor). */
  contract: "enabled" | "disabled";
  state: PriceState["state"] | "unresolved" | null;
}

type Defaults = { month: string; year: string; excluded: string; included: string; on_request: string; coming_soon: string; in_preparation: string };
const T: Record<string, Defaults> = {
  es: { month: "/mes", year: "/año", excluded: "IVA no incluido", included: "IVA incluido", on_request: "Consultar precio", coming_soon: "Próximamente", in_preparation: "En preparación" },
  de: { month: "/Monat", year: "/Jahr", excluded: "zzgl. MwSt.", included: "inkl. MwSt.", on_request: "Preis auf Anfrage", coming_soon: "Demnächst verfügbar", in_preparation: "In Vorbereitung" },
  en: { month: "/month", year: "/year", excluded: "VAT not included", included: "VAT included", on_request: "Price on request", coming_soon: "Coming soon", in_preparation: "In preparation" },
};
const tr = (locale: string) => T[locale.slice(0, 2).toLowerCase()] ?? T.es;

export function formatCents(cents: number, currency: string, locale: string): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
}

/** Textos por idioma configurados por la empresa. El del idioma pedido; si falta, el del idioma principal; si falta, el de serie. */
export type StateTextsByLocale = Record<string, StateTexts>;
export function resolveStateTexts(byLocale: StateTextsByLocale | undefined, locale: string, defaultLocale: string): StateTexts {
  const pick = (l: string) => byLocale?.[l.slice(0, 2).toLowerCase()] ?? byLocale?.[l.toLowerCase()];
  return { ...(pick(defaultLocale) ?? {}), ...(pick(locale) ?? {}) };
}

const clean = (s: string | undefined) => (typeof s === "string" ? s.replace(/[<>]/g, "").trim().slice(0, 80) : "");

export function priceView(manual: ManualPrice, ref: PriceRef | null, state: PriceState | null, locale = "es", texts: StateTexts = {}): PriceView {
  if (!ref) return { mode: "manual", text: manual.price ?? null, periodText: manual.period ?? null, taxNote: manual.note ?? null, message: null, contract: "enabled", state: null };
  if (!state) return { mode: "hidden", text: null, periodText: null, taxNote: null, message: null, contract: "disabled", state: "unresolved" };
  if (state.state === "available") {
    const t = tr(locale);
    return { mode: "catalog", text: formatCents(state.amountCents, state.currency, locale), periodText: state.period === "month" ? t.month : t.year, taxNote: state.tax.treatment === "excluded" ? t.excluded : t.included, message: null, contract: "enabled", state: "available" };
  }
  const t = tr(locale);
  // Aviso configurable; retirada e indisponible no muestran nada por defecto (solo si la empresa escribe un texto neutro)
  const dflt: Partial<Record<string, string>> = { on_request: t.on_request, coming_soon: t.coming_soon, in_preparation: t.in_preparation };
  const message = clean(texts[state.state as keyof StateTexts]) || dflt[state.state] || null;
  const mode: PriceMode = state.state === "on_request" ? "consult" : "hidden";
  return { mode, text: null, periodText: null, taxNote: null, message, contract: "disabled", state: state.state };
}
