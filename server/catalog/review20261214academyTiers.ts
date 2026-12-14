/**
 * Revisión del catálogo — Elephant Academy por cupo de alumnos (oferta propuesta por Dirección el 13/12/2026).
 *
 *   Academy Inicio 50 → 29 €/mes · Crecimiento 150 → 59 €/mes · Escala 500 → 119 €/mes. Sin IVA y sin cuota de alta.
 *
 * NO aprueba precios ni abre la venta por su cuenta:
 *  1. Crea (si faltan) los tres productos como «Próximamente», preparados para Stripe, con su precio en BORRADOR.
 *  2. Una persona aprueba cada precio en el CRM, crea su Price en Stripe y sincroniza el catálogo.
 *  3. Al repetirla, pasa a «Disponible» los tramos cuyo precio está aprobado y enlazado.
 * Idempotente; simulación salvo `apply`. No toca licencias, contratos ni el producto `connect-academy`.
 */
import { ACADEMY_PRODUCT_KEY, ACADEMY_TIERS, tierReplaces } from "../../shared/academyTiers";
import { productDraft, type ProductDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";
import { lookupKeyFor } from "../stripe/catalog";

export const REVIEW_ID_2026_12_14_ACADEMY_TIERS = "revision-catalogo-2026-12-14-academy-tramos";

export interface AcademyTiersReport {
  apply: boolean;
  changed: string[];
  already: string[];
  /** Precios en borrador que Dirección tiene que aprobar en el CRM. */
  pricePending: string[];
  stripePending: Array<{ key: string; webPriceId: number; lookupKey: string; amountCents: number; interval: "month" }>;
  conflicts: string[];
}

/** Ficha de un tramo a partir de la de Academy: mismo producto, con su cupo y sin cuota de almacenamiento propia. */
export function tierDraft(base: ProductDraft, key: string): ProductDraft {
  const t = ACADEMY_TIERS.find((x) => x.key === key)!;
  return productDraft.parse({
    ...base,
    name: `Elephant ${t.name}`,
    tagline: `Elephant Academy para hasta ${t.students} alumnos activos.`,
    limits: [{ label: "Alumnos activos", value: `Hasta ${t.students}` }, ...(base.limits ?? [])],
    // Sin ficha comercial propia: se presenta dentro de la de Academy
    commercial: undefined,
    catalog: {
      ...base.catalog,
      commercialStatus: "coming_soon",
      stripePrepared: true,
      capabilities: ["learning"],
      // El almacenamiento (10 GB) lo aporta Academy: declararlo aquí lo sumaría dos veces
      quotas: [],
      bundleOf: tierReplaces(key),
      offer: undefined,
    },
  });
}

export async function applyAcademyTiers(
  svc: WebAdminService,
  store: WebStore,
  stripeLinked: (webPriceId: number) => Promise<boolean>,
  o: { apply?: boolean; author: string },
): Promise<AcademyTiersReport> {
  const r: AcademyTiersReport = { apply: !!o.apply, changed: [], already: [], pricePending: [], stripePending: [], conflicts: [] };
  const parent = await store.getEntry("product", ACADEMY_PRODUCT_KEY);
  if (!parent || parent.publication !== "published") {
    r.conflicts.push(`${ACADEMY_PRODUCT_KEY}: no está publicado; los tramos parten de su ficha`);
    return r;
  }
  const base = productDraft.parse(parent.draft);
  for (const t of ACADEMY_TIERS) {
    let cur = await store.getEntry("product", t.key);
    if (!cur) {
      r.changed.push(`${t.key}: se crea como «Próximamente» con ${t.monthlyCents} céntimos al mes en borrador`);
      if (!o.apply) continue;
      const created = // Un tramo con tramos inferiores es un paquete: al ampliar los sustituye y solo se paga la diferencia
      await svc.create({ kind: "product", key: t.key, family: tierReplaces(t.key).length ? "connect_bundle" : "connect", draft: tierDraft(base, t.key) }, o.author);
      await svc.publish("product", t.key, created.draftVersion, o.author);
      await svc.addPrice(t.key, { kind: "monthly", amountCents: t.monthlyCents, currency: "EUR", taxRateBp: 2100, taxIncluded: false, note: "Oferta propuesta el 13/12/2026: pendiente de aprobar" }, o.author);
      cur = await store.getEntry("product", t.key);
    }
    if (!cur) continue;
    const prices = (await store.listPrices(cur.id)).filter((p) => p.kind === "monthly" && p.currency.toUpperCase() === "EUR");
    const approved = prices.find((p) => p.status === "approved");
    if (!approved) {
      r.pricePending.push(`${t.key}: ${t.monthlyCents} céntimos + IVA al mes`);
      continue;
    }
    if (approved.amountCents !== t.monthlyCents || approved.taxIncluded) {
      r.conflicts.push(`${t.key}: el precio aprobado (${approved.amountCents}) no es el de la oferta (${t.monthlyCents}); se respeta el CRM y no se abre`);
      continue;
    }
    if (!(await stripeLinked(approved.id))) {
      r.stripePending.push({ key: t.key, webPriceId: approved.id, lookupKey: lookupKeyFor(t.key, "monthly", "EUR", approved.id), amountCents: approved.amountCents, interval: "month" });
      continue;
    }
    const d = productDraft.parse(cur.draft);
    if (d.catalog.commercialStatus === "available") {
      r.already.push(t.key);
      continue;
    }
    if (d.catalog.commercialStatus !== "coming_soon") {
      r.conflicts.push(`${t.key}: está en «${d.catalog.commercialStatus}»; se deja como lo decidió el CRM`);
      continue;
    }
    r.changed.push(`${t.key}: coming_soon → available`);
    if (!o.apply) continue;
    const next: ProductDraft = { ...d, technicalStatus: "available", catalog: { ...d.catalog, commercialStatus: "available", offer: { modality: "immediate", trial: false, checkout: true, cta: "checkout" } }, internal: { ...d.internal, functionalGrade: "in_use" } };
    const saved = await svc.save("product", t.key, { draft: next, expectedVersion: cur.draftVersion }, o.author);
    await svc.publish("product", t.key, saved.draftVersion, o.author);
  }
  return r;
}
