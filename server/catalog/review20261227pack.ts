/**
 * Revisión del catálogo del 27/12/2026 — Elephant Connect (`connect-pack-communications`): de «En preparación» a
 * «Implantación acompañada» (bajo solicitud comercial asistida), por decisión definitiva de Dirección.
 *
 * Por qué: el estado «En preparación» es bloqueante en el cotizador (shared/studio/quoteEngine.ts, commercialQuote.ts y
 * quote.ts lo tratan como «not_available»), de modo que el pack no podía incluirse en un presupuesto asistido ni
 * solicitarse desde la web corporativa. El origen es el dato persistido del catálogo central (fijado por
 * review20261025.ts, «coming_soon» → «in_preparation») y la semilla (elephantSourceV1.ts), no el configurador.
 *
 * Solo cambia el estado comercial y el nivel de implantación (3 → 1: la regla de honestidad de checks.ts no admite
 * «bajo solicitud» con desarrollo nuevo de nivel 3). Sin precios (99 €/mes + IVA intactos), sin Stripe, sin Checkout
 * (`stripePrepared: false`), sin tocar contratos ni otros productos. La modalidad es solicitud asistida: «Solicitar
 * Elephant Connect» (shared/connectComms.ts); el equipo concede la licencia.
 *
 * Mecanismo y garantías: applyListingReview (review20261108fichas.ts): cada campo solo cambia desde su valor publicado de
 * partida; nunca un borrador ajeno; idempotente; simulación salvo --apply.
 */
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_27_PACK_CONNECT = "revision-catalogo-2026-12-27-pack-connect";

export const PACK_CONNECT_KEY = "connect-pack-communications";

export const PACK_CONNECT_2026_12_27: readonly ListingChange[] = [
  {
    key: PACK_CONNECT_KEY,
    evidence:
      "Decisión definitiva de Dirección (27/12/2026): Elephant Connect (Voice + Reception AI + WhatsApp AI) está disponible bajo solicitud comercial asistida por 99 €/mes + IVA (117 € por separado: ahorro de 18 € al mes y 216 € al año). Sin Checkout, cobro ni suscripción automáticos.",
    status: { from: "in_preparation", to: "on_request" },
    stripePrepared: false,
    implementationLevel: { from: 3, alsoFrom: [2], to: 1 },
    fields: {},
  },
];

/**
 * Segunda revisión del mismo día: solo el NOMBRE público. El dato persistido sigue llamándose «Paquete Communications»
 * (así lo sembró review20261109) mientras la ficha comercial, el menú y la orden de Dirección dicen «Elephant Connect».
 * Es solo texto: sin estado, sin precio, sin Stripe. Solo cambia desde ese valor de partida.
 */
export const REVIEW_ID_2026_12_27_PACK_CONNECT_NOMBRE = "revision-catalogo-2026-12-27-pack-connect-nombre";

export const PACK_CONNECT_NOMBRE_2026_12_27: readonly ListingChange[] = [
  {
    key: PACK_CONNECT_KEY,
    fields: {},
    product: { name: { from: "Paquete Communications", to: "Elephant Connect" } },
  },
];
