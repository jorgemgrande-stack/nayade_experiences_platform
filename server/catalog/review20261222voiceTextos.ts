/**
 * Revisión del catálogo del 22/12/2026 — Elephant Voice: la ficha persistida en la base de datos conservaba dos textos que
 * #1569 ya corrigió en el código (specs.ts) pero no en lo publicado:
 *  - el beneficio «Ninguna llamada sin atender» (no se puede prometer) pasa a «Atiende llamadas con un asistente de IA»;
 *  - «Netelip» sale de las integraciones («Se conecta con»): no se usa.
 * Solo esos dos campos de la ficha: ni precios, ni estado, ni condiciones, ni preguntas frecuentes. Cada campo solo cambia
 * desde su valor publicado de partida (applyListingReview): si el CRM ya los cambió, se informa de un conflicto y se respeta.
 * Reception AI no contiene ninguno de los dos textos (se comprobó), por lo que no se toca.
 *
 * El alemán no necesita entrada propia de catálogo: la ficha se traduce con el diccionario del panel (shared/i18n/panelTextDe.ts),
 * que lleva la traducción del beneficio nuevo.
 */
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_22_VOICE_TEXTOS = "revision-catalogo-2026-12-22-voice-textos";

export const VOICE_BENEFIT_OLD = "Ninguna llamada sin atender";
export const VOICE_BENEFIT_NEW = "Atiende llamadas con un asistente de IA";

export const VOICE_LISTING_2026_12_22: readonly ListingChange[] = [
  {
    key: "connect-voice",
    fields: {
      benefits: { from: [VOICE_BENEFIT_OLD, "Llamadas atendidas con IA"], to: [VOICE_BENEFIT_NEW, "Llamadas atendidas con IA"] },
      integrations: { from: ["VAPI", "Netelip"], to: ["VAPI"] },
    },
  },
];
