/**
 * Revisión del catálogo del 15/12/2026 — Elephant WhatsApp AI vuelve a contar que la IA responde: con Elephant IA activada y
 * créditos disponibles, WhatsApp AI puede responder automáticamente y cada respuesta consume créditos del saldo mensual.
 * Solo textos de la ficha (lo que no se puede usar o no se consume, no se anuncia): no cambia estado, venta ni precios.
 *
 * Parte de lo que dejó publicado la revisión del 11/12/2026 (cada campo solo cambia desde ese valor, applyListingReview).
 */
import { WHATSAPP_LISTING_2026_12_11 } from "./review20261211whatsapp";
import { WHATSAPP_SALE_COPY } from "./review20261212whatsappSale";
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_15_WHATSAPP_IA = "revision-catalogo-2026-12-15-whatsapp-ia";

const KEY = "connect-whatsapp-ai";
const before = WHATSAPP_LISTING_2026_12_11[0].fields;

const EXCLUDES_FROM = before.excludes!.to as string[];
/** Preguntas tal como las dejó la venta del 12/12 (applyWhatsappSale): las suyas primero y, detrás, las del 11/12 que no sean de implantación acompañada. */
const FAQ_1211 = before.faq!.to as Array<{ q: string; a: string }>;
const FAQ_FROM = [
  ...WHATSAPP_SALE_COPY.faq.map((x) => ({ ...x })),
  ...FAQ_1211.filter((f) => !WHATSAPP_SALE_COPY.faq.some((s) => s.q === f.q) && !/implantaci[óo]n acompa|solicitud/i.test(`${f.q} ${f.a}`)),
];

const STALE_EXCLUDE = "Respuestas con IA: todavía no están disponibles";
const QUESTION = "¿Responde la inteligencia artificial?";
const ANSWER =
  "Sí. Si tu empresa tiene activada Elephant IA y dispone de créditos, WhatsApp AI puede responder automáticamente. Cada respuesta consume créditos del saldo mensual de tu empresa";

export const WHATSAPP_LISTING_2026_12_15: readonly ListingChange[] = [
  {
    key: KEY,
    // Ya está en venta directa (29 € + IVA): la revisión solo toca textos y se lo aplica igualmente
    inDirectSale: true,
    fields: {
      excludes: { from: EXCLUDES_FROM, to: EXCLUDES_FROM.filter((x) => x !== STALE_EXCLUDE) },
      faq: { from: FAQ_FROM, to: FAQ_FROM.map((f) => (f.q === QUESTION ? { q: f.q, a: ANSWER } : f)) },
    },
  },
];
