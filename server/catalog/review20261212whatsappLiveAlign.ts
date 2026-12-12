/**
 * Alineación de la ficha de Elephant WhatsApp AI en el entorno de pruebas (live), 12/12/2026.
 *
 * El catálogo sembrado de live deja la ficha «En preparación», con nivel de implantación 3 y textos de partida distintos de los
 * de production, así que las revisiones del 09/11 y del 11/12 (cuyos «from» son los publicados en production) no le aplican.
 * Esta revisión lleva la ficha, SOLO si nadie la ha tocado desde la siembra, al mismo estado final que tiene en production
 * (Bajo solicitud, nivel 1, los textos del 11/12 y la salvedad de costes de terceros): valores de partida los que tenga ahora,
 * valores de llegada los de las dos revisiones. Después, la venta del 12/12 (applyWhatsappSale) hace su parte con el Price de Stripe.
 *
 * Mismas garantías que el resto: por el flujo normal del CRM (autor e historial), nunca un borrador ajeno ni una ficha editada
 * en el CRM, sin tocar precios ni otros productos. Simulación salvo `apply`. Idempotente.
 */
import { productDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";
import { applyListingReview, type ListingChange, type ListingReport } from "./review20261108fichas";
import { WHATSAPP_LISTING_2026_11_09 } from "./review20261109whatsapp";
import { WHATSAPP_LISTING_2026_12_11 } from "./review20261211whatsapp";

export const REVIEW_ID_2026_12_12_WHATSAPP_ALIGN = "revision-catalogo-2026-12-12-whatsapp-alineacion-live";
const KEY = "connect-whatsapp-ai";

export async function alignWhatsappSeed(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }): Promise<ListingReport> {
  const cur = await store.getEntry("product", KEY);
  if (!cur) return { apply: !!o.apply, changed: [], already: [], conflicts: [`${KEY}: no existe en el catálogo`] };
  const d = productDraft.parse(cur.draft);
  const status = d.catalog.commercialStatus;
  if (status === "on_request" || status === "available") return { apply: !!o.apply, changed: [], already: [KEY], conflicts: [] };
  if (status !== "in_preparation" || !cur.updatedBy.startsWith("catalogo:")) {
    return { apply: !!o.apply, changed: [], already: [], conflicts: [`${KEY}: la ficha ya no es la sembrada (estado «${status}», última edición de «${cur.updatedBy}»); se decide en el CRM`] };
  }
  const a = WHATSAPP_LISTING_2026_11_09[0];
  const b = WHATSAPP_LISTING_2026_12_11[0];
  const commercial = (d.commercial ?? {}) as Record<string, unknown>;
  type FieldKey = keyof ListingChange["fields"];
  const keys = (Object.keys(a.fields) as FieldKey[]).concat((Object.keys(b.fields) as FieldKey[]).filter((k) => !(k in a.fields)));
  const fields: ListingChange["fields"] = {};
  for (const f of keys) {
    const to = (b.fields[f] ?? a.fields[f])!.to;
    fields[f] = { from: commercial[f], to };
  }
  const change: ListingChange = {
    key: KEY,
    evidence: a.evidence,
    status: { from: status, to: "on_request" },
    functionalGrade: "in_use",
    implementationLevel: { from: d.catalog.implementationLevel, to: 1 },
    thirdPartyCosts: { from: d.thirdPartyCosts ?? null, to: b.thirdPartyCosts!.to },
    product: { tagline: { from: d.tagline, to: b.product!.tagline!.to } },
    fields,
  };
  return applyListingReview(svc, store, { apply: o.apply, author: o.author, changes: [change] });
}
