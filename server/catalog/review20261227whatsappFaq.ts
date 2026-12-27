/**
 * Revisión del catálogo del 27/12/2026 — preguntas frecuentes persistidas de Elephant WhatsApp AI.
 *
 * Decisión de Dirección General (27/12/2026): la ficha persistida debe reflejar lo realmente disponible (atención manual,
 * sugerencias, respuesta automática solo cuando esté disponible, configurada y habilitada, intervención humana, conocimiento
 * de empresa, créditos de IA compartidos, costes de Meta, independencia de Voice y Reception AI, inclusión en Elephant Connect).
 * El texto es el de la fuente de verdad comercial (shared/connectComms.ts), en español; el alemán lo traduce la propia fuente.
 *
 * NO activa respuestas automáticas ni envía mensajes: solo cambia las preguntas frecuentes de la ficha. Sin estado, precios,
 * Stripe, licencias ni contratos. Parte del valor que dejó la revisión del 15/12 (WHATSAPP_LISTING_2026_12_15) o, si esa no
 * llegó a aplicarse, del anterior; cualquier otro valor (p. ej. editado a mano en el CRM) se respeta y se informa como conflicto.
 * Reversión: restaurar la versión anterior de la ficha desde el CRM.
 */
import { COMMS_CONTENT, WHATSAPP_KEY } from "../../shared/connectComms";
import { WHATSAPP_LISTING_2026_12_15 } from "./review20261215whatsappIa";
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_27_WHATSAPP_FAQ = "revision-catalogo-2026-12-27-whatsapp-faq";

const KEY = "connect-whatsapp-ai";
const faq1215 = WHATSAPP_LISTING_2026_12_15[0].fields.faq!;

export const WHATSAPP_FAQ_2026_12_27: readonly ListingChange[] = [
  {
    key: KEY,
    inDirectSale: true,
    fields: {
      faq: { from: faq1215.to, alsoFrom: [faq1215.from], to: COMMS_CONTENT[WHATSAPP_KEY].faq.map((f) => ({ q: f.q, a: f.a })) },
    },
  },
];
