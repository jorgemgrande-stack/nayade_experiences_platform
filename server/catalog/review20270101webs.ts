/**
 * Revisión del catálogo del 01/01/2027 — varias webs: previstas, todavía no funcionan.
 *
 * Hoy una empresa tiene exactamente UNA web (no hay multisitio). Esta revisión deja el catálogo publicado diciendo lo
 * mismo, por el flujo normal del CRM (autor e historial):
 * - la capacidad `multi-websites` pasa de «partial» a «planned» (la web y el panel la muestran como prevista);
 * - la regla de capacidad de Essential deja de decir que subiendo de plan hay más webs;
 * - la ficha de Business deja de decir «varias webs y sedes».
 *
 * NO toca el cupo contractual `quotas.websites` ni los límites de ningún plan, ni precios, Stripe, licencias o contratos.
 * Cada cambio parte del valor que dejó la revisión o la ficha anterior; cualquier otra edición del CRM se respeta
 * (conflicto, sin cambios). Reversión: restaurar la versión anterior desde el CRM. Simulación salvo `apply`.
 */
import { PRODUCT_SPECS } from "./commercial/specs";
import { applyListingReview, type ListingChange } from "./review20261108fichas";
import { TPV_LISTINGS_2026_11_09 } from "./review20261109tpv";
import { capabilityDraft, productDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";

export const REVIEW_ID_2027_01_01_WEBS = "revision-catalogo-2027-01-01-webs";
export const WEBS_CAPABILITY = "multi-websites";

const essentialRules = TPV_LISTINGS_2026_11_09.find((c) => c.key === "essential")!.fields.capacityRules!.to as string[];
const businessFull = PRODUCT_SPECS.find((s) => s.key === "business")!.longDescription;
/**
 * La ficha de Business puede estar publicada entera o solo con su primera frase: la segunda anuncia inclusiones del plan y
 * no se publica sin la política comercial activa (server/catalog/commercial/importSpecs.ts).
 */
export const BUSINESS_LONG_DESCRIPTIONS: readonly string[] = [businessFull.split(/(?<=\.)\s+/)[0], businessFull];

/** Textos que cambian, partiendo de la variante de la ficha de Business que haya (`businessNow`). */
export function websTextos(businessNow?: string): readonly ListingChange[] {
  const from = BUSINESS_LONG_DESCRIPTIONS.find((v) => v === businessNow || v.replace("varias webs y sedes", "varias sedes") === businessNow) ?? BUSINESS_LONG_DESCRIPTIONS[0];
  return [
    {
      key: "essential",
      inDirectSale: true,
      fields: {
        capacityRules: { from: essentialRules, to: essentialRules.map((r) => r.replace("Contactos, pedidos y webs por encima del cupo", "Contactos y pedidos por encima del cupo")) },
      },
    },
    { key: "business", inDirectSale: true, fields: { longDescription: { from, to: from.replace("varias webs y sedes", "varias sedes") } } },
  ];
}

export async function applyWebsTextReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }) {
  const business = await store.getEntry("product", "business");
  const now = business ? productDraft.parse(business.draft).commercial?.longDescription : undefined;
  return applyListingReview(svc, store, { ...o, changes: websTextos(now) });
}

export interface WebsCapabilityReport {
  apply: boolean;
  changed: string[];
  already: string[];
  conflicts: string[];
}

export async function applyWebsCapabilityReview(svc: WebAdminService, store: WebStore, o: { apply?: boolean; author: string }): Promise<WebsCapabilityReport> {
  const r: WebsCapabilityReport = { apply: !!o.apply, changed: [], already: [], conflicts: [] };
  const cur = await store.getEntry("capability", WEBS_CAPABILITY);
  if (!cur) {
    r.conflicts.push(`${WEBS_CAPABILITY}: no existe en el catálogo`);
    return r;
  }
  if (cur.publication !== "published") {
    r.conflicts.push(`${WEBS_CAPABILITY}: no está publicada (${cur.publication}); se decide en el CRM`);
    return r;
  }
  const d = capabilityDraft.parse(cur.draft);
  const upToDate = cur.publishedVersion === cur.draftVersion;
  if (d.technicalStatus === "planned" && upToDate) {
    r.already.push(WEBS_CAPABILITY);
    return r;
  }
  // Borrador sin publicar: solo se retoma el que guardó esta misma revisión (ejecución interrumpida)
  if (!upToDate && !(d.technicalStatus === "planned" && cur.updatedBy === o.author)) {
    r.conflicts.push(`${WEBS_CAPABILITY}: tiene un borrador sin publicar; se deja como lo decidió el CRM`);
    return r;
  }
  if (d.technicalStatus === "available") {
    r.conflicts.push(`${WEBS_CAPABILITY}: estado técnico «available» (se esperaba «partial»); se deja como lo decidió el CRM`);
    return r;
  }
  r.changed.push(`${WEBS_CAPABILITY}: estado técnico → planned`);
  if (!o.apply) return r;
  const version = upToDate ? (await svc.save("capability", WEBS_CAPABILITY, { draft: { ...d, technicalStatus: "planned" }, expectedVersion: cur.draftVersion }, o.author)).draftVersion : cur.draftVersion;
  await svc.publish("capability", WEBS_CAPABILITY, version, o.author);
  return r;
}
