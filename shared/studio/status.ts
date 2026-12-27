/**
 * Estados semánticos de oferta (CAP-22): disponible, por solicitud, próximamente… Un vocabulario CERRADO con color de tema, para
 * que una insignia diga lo mismo en todas las tarjetas, pestañas y cajas de precio. Los colores son tonos del tema (no CSS libre);
 * las clases viven en el cliente (Tailwind no rastrea shared/).
 */
export const SEMANTIC_STATES = ["available", "on_request", "coming_soon", "in_preparation", "limited", "new", "popular", "retired"] as const;
export type SemanticState = (typeof SEMANTIC_STATES)[number];
export type StateTone = "success" | "info" | "warning" | "muted" | "brand" | "danger";

export const STATE_TONE: Record<SemanticState, StateTone> = {
  available: "success",
  on_request: "info",
  coming_soon: "warning",
  in_preparation: "warning",
  limited: "danger",
  new: "brand",
  popular: "brand",
  retired: "muted",
};

type Lang = "es" | "de" | "en";
const lang = (l: string): Lang => { const x = (l ?? "").slice(0, 2).toLowerCase(); return x === "de" || x === "en" ? x : "es"; };

export const STATE_TEXT: Record<SemanticState, Record<Lang, string>> = {
  available: { es: "Disponible", de: "Verfügbar", en: "Available" },
  on_request: { es: "Bajo solicitud", de: "Auf Anfrage", en: "On request" },
  coming_soon: { es: "Próximamente", de: "Demnächst verfügbar", en: "Coming soon" },
  in_preparation: { es: "En preparación", de: "In Vorbereitung", en: "In preparation" },
  limited: { es: "Plazas limitadas", de: "Begrenzte Plätze", en: "Limited places" },
  new: { es: "Novedad", de: "Neu", en: "New" },
  popular: { es: "Más elegido", de: "Beliebteste Wahl", en: "Most popular" },
  retired: { es: "No disponible", de: "Nicht verfügbar", en: "Not available" },
};

/** Estado válido o `null` (vacío o desconocido = sin estado). */
export const parseState = (v: unknown): SemanticState | null => (typeof v === "string" && (SEMANTIC_STATES as readonly string[]).includes(v) ? (v as SemanticState) : null);

/** Texto de la insignia: el que escribe la empresa o, si no hay, el del estado en el idioma de la página. */
export function stateLabel(state: SemanticState, custom: string | undefined, locale: string): string {
  return (custom ?? "").trim() || STATE_TEXT[state][lang(locale)];
}

/** ¿Se ofrece el botón de acción? Solo con la oferta abierta (disponible, por solicitud, plazas limitadas, novedad, más elegido). */
export const stateAllowsAction = (state: SemanticState): boolean => state !== "coming_soon" && state !== "in_preparation" && state !== "retired";

/** Estado de una caja de precio enlazada, a partir del estado que publica el catálogo. */
export function stateFromPrice(priceState: string): SemanticState {
  switch (priceState) {
    case "available": return "available";
    case "on_request": return "on_request";
    case "coming_soon": return "coming_soon";
    case "in_preparation": return "in_preparation";
    default: return "retired";
  }
}

/** Periodicidad de una caja de precio escrita a mano. */
export const PERIODICITIES = ["none", "monthly", "yearly", "once"] as const;
export type Periodicity = (typeof PERIODICITIES)[number];
const PERIOD_TEXT: Record<Exclude<Periodicity, "none">, Record<Lang, string>> = {
  monthly: { es: "/ mes", de: "/ Monat", en: "/ month" },
  yearly: { es: "/ año", de: "/ Jahr", en: "/ year" },
  once: { es: "pago único", de: "einmalig", en: "one-off" },
};
export function periodicityText(p: Periodicity | string | undefined, custom: string | undefined, locale: string): string {
  if ((custom ?? "").trim()) return (custom ?? "").trim();
  return p && p !== "none" && p in PERIOD_TEXT ? PERIOD_TEXT[p as Exclude<Periodicity, "none">][lang(locale)] : "";
}
