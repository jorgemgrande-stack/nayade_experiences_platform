/**
 * Reglas de presentación de una convocatoria en la tarjeta de la web pública (bloque «Próximas fechas» y ficha de
 * producto): qué línea de fechas se enseña según su precisión, qué insignia de estado y qué botón. Funciones puras,
 * sin React ni servidor; nunca inventan plazas, fechas ni estados: todo sale de los datos configurados.
 */
import { formatEditionDates, formatEditionPeriod, type EditionDatePrecision, type PublicEditionState } from "./editions";
import { offerModeOf, type OfferMode } from "./offerMode";
import type { SiteUiText } from "./siteUiText";

export type EditionBadgeKind = "open" | "waitlist" | "full" | "closed" | "by_request" | "dates_tbc" | "coming_soon";

/**
 * Línea previa del resumen sin la categoría que la tarjeta ya enseña como antetítulo:
 * «Quantum Healer Training · nivel 2.» con categoría «Quantum Healer Training» → «Nivel 2»; si no queda nada, null;
 * si no empieza por la categoría, tal cual.
 */
export function stripCategory(kicker: string | null | undefined, categoryName: string | null | undefined): string | null {
  const k = (kicker ?? "").trim();
  if (!k) return null;
  const c = (categoryName ?? "").trim();
  if (!c || !k.toLowerCase().startsWith(c.toLowerCase())) return k;
  const rest = k.slice(c.length).replace(/^[\s·•|,;:–—-]+/, "").replace(/[\s.]+$/, "").trim();
  if (!rest) return null;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

export interface EditionCardInput {
  state: PublicEditionState;
  datePrecision: EditionDatePrecision;
  /** Modo comercial del producto (ausente = precio fijo) */
  offerMode?: OfferMode | string | null;
  /** Plazas libres, solo si la empresa activó «mostrar plazas disponibles» */
  seatsLeft?: number | null;
}

/**
 * Insignia de estado. «Plazas abiertas» solo cuando hay evidencia: producto de precio fijo (se compra) o plazas
 * disponibles publicadas. Un producto por solicitud enseña «Por solicitud»; «Próximamente» si así está configurado;
 * sin fechas definitivas o con periodo orientativo, «Fechas por confirmar». Completa, lista de espera y cerrada
 * mandan sobre todo lo demás.
 */
export function editionBadgeKind(e: EditionCardInput): EditionBadgeKind {
  if (e.state !== "open") return e.state;
  const mode = offerModeOf({ offerMode: e.offerMode });
  if (mode === "coming_soon") return "coming_soon";
  if (e.datePrecision !== "exact") return "dates_tbc";
  if (mode === "fixed" || (e.seatsLeft != null && e.seatsLeft > 0)) return "open";
  return "by_request";
}

export function editionBadgeText(t: SiteUiText, kind: EditionBadgeKind): string {
  switch (kind) {
    case "open": return t.editionOpen;
    case "waitlist": return t.editionWaitlist;
    case "full": return t.editionFull;
    case "closed": return t.editionClosed;
    case "by_request": return t.byRequest;
    case "dates_tbc": return t.datesToConfirm;
    case "coming_soon": return t.comingSoon;
  }
}

/**
 * Texto del botón: cerrada → «Inscripción cerrada» (desactivado); completa o lista de espera → lista de espera;
 * abierta → el botón que la empresa escribió para el producto (solo productos por solicitud) o «Solicitar plaza».
 */
export function editionCtaText(t: SiteUiText, e: { state: PublicEditionState; offerMode?: OfferMode | string | null; requestCtaLabel?: string | null }): string {
  if (e.state === "closed") return t.editionClosed;
  if (e.state !== "open") return t.joinWaitlist;
  const custom = (e.requestCtaLabel ?? "").trim();
  return offerModeOf({ offerMode: e.offerMode }) !== "fixed" && custom ? custom : t.requestSeat;
}

/**
 * Línea principal de fechas según la precisión: confirmadas → fechas reales (con hora si procede); periodo
 * orientativo → solo meses más «fechas por confirmar»; sin fechas definitivas → «próximas fechas por anunciar».
 */
export function editionDateLine(
  t: SiteUiText,
  e: { startsAt: number; endsAt: number | null; timezone: string; datePrecision: EditionDatePrecision },
  opts: { locale: string; withTime: boolean },
): { text: string; tentative: boolean } {
  if (e.datePrecision === "tba") return { text: t.datesToBeAnnounced, tentative: true };
  if (e.datePrecision === "period") return { text: `${formatEditionPeriod(e.startsAt, e.endsAt, e.timezone, opts.locale)} · ${t.datesToConfirm}`, tentative: true };
  return { text: formatEditionDates(e.startsAt, e.endsAt, e.timezone, opts.withTime, opts.locale), tentative: false };
}
