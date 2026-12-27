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
  /**
   * Para el inspector: por qué no hay precio. «Retirado» (el catálogo está sano y el plan ya no se ofrece) y «sin datos fiables»
   * (fallo técnico, importe no válido o referencia ilegible) son cosas distintas aunque la web pública diga lo mismo («No disponible»).
   */
  diagnostic: { kind: "retired" | "unavailable"; reason: "catalog_error" | "invalid_price" | "invalid_ref" | "unresolved" | null } | null;
}

type Defaults = { month: string; year: string; excluded: string; included: string; on_request: string; coming_soon: string; in_preparation: string; retired: string; unavailable: string };
/** Mismos textos y periodos que el cliente de Studio (`PRICE_STATUS_TEXT`, `PERIOD` y `TAX` de #1442). */
const T: Record<string, Defaults> = {
  es: { month: "/ mes", year: "/ año", excluded: "+ IVA", included: "IVA incluido", on_request: "Consultar precio", coming_soon: "Próximamente", in_preparation: "En preparación", retired: "No disponible", unavailable: "No disponible" },
  de: { month: "/ Monat", year: "/ Jahr", excluded: "zzgl. MwSt.", included: "inkl. MwSt.", on_request: "Preis auf Anfrage", coming_soon: "Demnächst verfügbar", in_preparation: "In Vorbereitung", retired: "Nicht verfügbar", unavailable: "Nicht verfügbar" },
  en: { month: "/ month", year: "/ year", excluded: "+ VAT", included: "VAT included", on_request: "Price on request", coming_soon: "Coming soon", in_preparation: "In preparation", retired: "Not available", unavailable: "Not available" },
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
  if (!ref) return { mode: "manual", text: manual.price ?? null, periodText: manual.period ?? null, taxNote: manual.note ?? null, message: null, contract: "enabled", state: null, diagnostic: null };
  if (!state) {
    // Con referencia y sin estado resuelto: nunca el texto manual ni contratar; se dice «No disponible» como Studio con un error
    return { mode: "hidden", text: null, periodText: null, taxNote: null, message: clean(texts.unavailable) || tr(locale).unavailable, contract: "disabled", state: "unresolved", diagnostic: { kind: "unavailable", reason: "unresolved" } };
  }
  if (state.state === "available") {
    const t = tr(locale);
    return { mode: "catalog", text: formatCents(state.amountCents, state.currency, locale), periodText: state.period === "month" ? t.month : t.year, taxNote: state.tax.treatment === "excluded" ? t.excluded : t.included, message: null, contract: "enabled", state: "available", diagnostic: null };
  }
  const t = tr(locale);
  // La alternativa configurada por la empresa manda; si no hay, el texto de serie del idioma. Nunca el precio manual.
  const dflt: Record<string, string> = { on_request: t.on_request, coming_soon: t.coming_soon, in_preparation: t.in_preparation, retired: t.retired, unavailable: t.unavailable };
  const message = clean(texts[state.state as keyof StateTexts]) || dflt[state.state] || null;
  const mode: PriceMode = state.state === "on_request" ? "consult" : "hidden";
  const diagnostic: PriceView["diagnostic"] = state.state === "retired" ? { kind: "retired", reason: null } : state.state === "unavailable" ? { kind: "unavailable", reason: state.reason } : null;
  return { mode, text: null, periodText: null, taxNote: null, message, contract: "disabled", state: state.state, diagnostic };
}

/** Etiquetas del inspector (español) para distinguir «retirado» de «sin datos fiables». */
export function diagnosticLabel(d: PriceView["diagnostic"]): string | null {
  if (!d) return null;
  if (d.kind === "retired") return "Retirado del catálogo: el plan ya no se ofrece";
  const why: Record<string, string> = { catalog_error: "el catálogo no responde", invalid_price: "el importe publicado no es válido", invalid_ref: "la referencia no es legible", unresolved: "sin respuesta del catálogo" };
  return "Sin datos fiables: " + (d.reason ? why[d.reason] : "motivo desconocido");
}

/**
 * Lo que la ruta pública devolverá al cliente de Studio por referencia: solo estado e importe público (`PriceProjection` de #1442).
 * Ningún dato interno ni el precio manual.
 */
export function toPublicProjection(state: PriceState | null): { state: PriceState["state"]; amountMinor?: number; currency?: string; taxIncluded?: boolean } {
  if (!state) return { state: "unavailable" };
  if (state.state !== "available") return { state: state.state };
  return { state: "available", amountMinor: state.amountCents, currency: state.currency, taxIncluded: state.tax.treatment === "included" };
}
