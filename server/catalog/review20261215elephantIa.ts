/**
 * Revisión del catálogo — Elephant IA (oferta aprobada por Dirección el 15/12/2026).
 *
 *   IA Plus 3.000 → 19 €/mes · IA Pro 10.000 → 49 €/mes · IA Escala 30.000 → 99 €/mes · Tu propia IA → 9 €/mes.
 *   Sin IVA y sin cuota de alta. Los 500 créditos incluidos no son un producto.
 *
 * NO abre la venta por su cuenta (mismas reglas que los tramos de Academy, review20261214academyTiers.ts):
 *  1. Crea (si faltan) las capacidades, la ficha «Elephant IA» y sus productos como «Próximamente», preparados para
 *     Stripe, con su precio en BORRADOR.
 *  2. Una persona aprueba cada precio en el CRM, crea su Price en Stripe y sincroniza el catálogo.
 *  3. Al repetirla, pasa a «Disponible» lo que tenga el precio aprobado y enlazado.
 * Idempotente; simulación salvo `apply`. No toca licencias, contratos ni otros productos.
 */
import { AI_CAPABILITY, AI_OWN_CAPABILITY, AI_OWN_MONTHLY_CENTS, AI_OWN_PRODUCT_KEY, AI_PRODUCT_KEY, AI_TIERS, AI_INCLUDED_CREDITS } from "../../shared/aiCredits";
import { tierReplacesOf } from "../../shared/productTiers";
import { productDraft, type ProductDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";
import { lookupKeyFor } from "../stripe/catalog";
import { CAPABILITIES } from "./capabilities";

export const REVIEW_ID_2026_12_15_ELEPHANT_IA = "revision-catalogo-2026-12-15-elephant-ia";

export interface ElephantIaReport {
  apply: boolean;
  changed: string[];
  already: string[];
  pricePending: string[];
  stripePending: Array<{ key: string; webPriceId: number; lookupKey: string; amountCents: number; interval: "month" }>;
  conflicts: string[];
}

const nf = (n: number) => n.toLocaleString("de-DE");

/**
 * Productos cuya venta puede abrir esta revisión por su cuenta. Una oferta solo entra aquí cuando su recorrido de
 * compra está verificado hasta Stripe Checkout; hasta entonces se abre a mano desde el CRM. Así repetir la revisión
 * (también dentro de `aplicar-production`) no vuelve a anunciar como «Disponible» lo que se ha cerrado.
 */
export const ELEPHANT_IA_SALE_OPEN: ReadonlySet<string> = new Set<string>([AI_OWN_PRODUCT_KEY]);

function draft(o: { name: string; tagline: string; capabilities: string[]; bundleOf: string[]; limits?: Array<{ label: string; value: string }>; includes: string[]; requirements?: string[]; thirdPartyCosts?: string }): ProductDraft {
  return productDraft.parse({
    name: o.name,
    tagline: o.tagline,
    description: "La inteligencia artificial de tu empresa para WhatsApp, recepción y asistentes, medida en créditos: cada respuesta consume créditos según su longitud y la información que maneja.",
    technicalStatus: "available",
    activation: { kind: "none", ref: null },
    billingModel: "subscription",
    limits: o.limits ?? [],
    requirements: o.requirements ?? [],
    includes: o.includes,
    thirdPartyCosts: o.thirdPartyCosts,
    presentation: { icon: "sparkles", forWho: "Empresas que usan la IA en la atención a sus clientes." },
    catalog: { commercialStatus: "coming_soon", stripePrepared: true, capabilities: o.capabilities, group: "ai", bundleOf: o.bundleOf },
  });
}

interface Item {
  key: string;
  family: "connect" | "connect_bundle";
  monthlyCents: number | null;
  draft: ProductDraft;
}

export function elephantIaItems(): Item[] {
  const common = ["Créditos compartidos por todas las funciones de IA", "Aviso al llegar al 80 % y consumo visible en tu panel", "El cupo se reinicia el día 1 de cada mes y los no usados no se acumulan", "La suscripción se cobra en su fecha mensual de facturación"];
  return [
    { key: AI_PRODUCT_KEY, family: "connect", monthlyCents: null, draft: draft({ name: "Elephant IA", tagline: `${nf(AI_INCLUDED_CREDITS)} créditos incluidos al mes; amplía cuando los necesites.`, capabilities: [AI_CAPABILITY], bundleOf: [], includes: common }) },
    ...AI_TIERS.map((t) => {
      const bundleOf = tierReplacesOf(t.key);
      return {
        key: t.key,
        family: bundleOf.length ? ("connect_bundle" as const) : ("connect" as const),
        monthlyCents: t.monthlyCents,
        draft: draft({ name: `Elephant ${t.name}`, tagline: `Elephant IA con ${nf(t.credits)} créditos al mes.`, capabilities: [AI_CAPABILITY], bundleOf, limits: [{ label: "Créditos de IA al mes", value: nf(t.credits) }], includes: common }),
      };
    }),
    {
      key: AI_OWN_PRODUCT_KEY,
      family: "connect",
      monthlyCents: AI_OWN_MONTHLY_CENTS,
      draft: draft({
        name: "Elephant IA · Tu propia IA",
        tagline: "Conecta la clave de IA de tu empresa: sin límite de créditos.",
        capabilities: [AI_OWN_CAPABILITY],
        bundleOf: [],
        includes: ["La clave se guarda cifrada en «Integraciones»", "Sin consumo de créditos de Elephant IA"],
        requirements: ["Una cuenta de OpenAI de tu empresa con su clave de API."],
        thirdPartyCosts: "El consumo de IA te lo factura directamente tu proveedor.",
      }),
    },
  ];
}

export async function applyElephantIa(
  svc: WebAdminService,
  store: WebStore,
  stripeLinked: (webPriceId: number) => Promise<boolean>,
  o: { apply?: boolean; author: string },
): Promise<ElephantIaReport> {
  const r: ElephantIaReport = { apply: !!o.apply, changed: [], already: [], pricePending: [], stripePending: [], conflicts: [] };
  for (const id of [AI_CAPABILITY, AI_OWN_CAPABILITY]) {
    const seed = CAPABILITIES.find((c) => c.id === id)!;
    let e = await store.getEntry("capability", id);
    if (e?.publication === "published") continue;
    if (e?.publication === "unpublished") {
      r.conflicts.push(`capability:${id}: despublicada en el CRM; se respeta`);
      return r;
    }
    r.changed.push(`capability:${id}: se publica`);
    if (!o.apply) continue;
    e ??= await svc.create({ kind: "capability", key: id, family: null, sortOrder: CAPABILITIES.indexOf(seed) + 1, draft: { name: seed.name, description: "", tier: seed.tier, group: seed.group, technicalStatus: seed.technicalStatus } }, o.author);
    await svc.publish("capability", id, e.draftVersion, o.author);
  }
  for (const item of elephantIaItems()) {
    let cur = await store.getEntry("product", item.key);
    if (!cur) {
      r.changed.push(`${item.key}: se crea como «Próximamente»${item.monthlyCents === null ? "" : ` con ${item.monthlyCents} céntimos al mes en borrador`}`);
      if (!o.apply) continue;
      const created = await svc.create({ kind: "product", key: item.key, family: item.family, draft: item.draft }, o.author);
      await svc.publish("product", item.key, created.draftVersion, o.author);
      if (item.monthlyCents !== null) await svc.addPrice(item.key, { kind: "monthly", amountCents: item.monthlyCents, currency: "EUR", taxRateBp: 2100, taxIncluded: false, note: "Oferta aprobada el 15/12/2026: falta aprobar el precio en el CRM" }, o.author);
      cur = await store.getEntry("product", item.key);
    }
    // Corrección (16/12/2026): la primera versión de la ficha prometía «un crédito equivale a una respuesta corriente».
    // Solo se toca la descripción cuando conserva esa frase; cualquier otro texto decidido en el CRM se respeta.
    if (cur) {
      const old = productDraft.parse(cur.draft);
      if (/un cr[eé]dito equivale a una respuesta corriente/i.test(old.description ?? "")) {
        r.changed.push(`${item.key}: descripción sin promesa de respuestas por crédito`);
        if (o.apply) {
          const saved = await svc.save("product", item.key, { draft: { ...old, description: item.draft.description }, expectedVersion: cur.draftVersion }, o.author);
          await svc.publish("product", item.key, saved.draftVersion, o.author);
          cur = await store.getEntry("product", item.key);
        }
      }
    }
    if (!cur || item.monthlyCents === null) continue;
    const approved = (await store.listPrices(cur.id)).find((p) => p.kind === "monthly" && p.currency.toUpperCase() === "EUR" && p.status === "approved");
    if (!approved) {
      r.pricePending.push(`${item.key}: ${item.monthlyCents} céntimos + IVA al mes`);
      continue;
    }
    if (approved.amountCents !== item.monthlyCents || approved.taxIncluded) {
      r.conflicts.push(`${item.key}: el precio aprobado (${approved.amountCents}) no es el de la oferta (${item.monthlyCents}); se respeta el CRM y no se abre`);
      continue;
    }
    if (!(await stripeLinked(approved.id))) {
      r.stripePending.push({ key: item.key, webPriceId: approved.id, lookupKey: lookupKeyFor(item.key, "monthly", "EUR", approved.id), amountCents: approved.amountCents, interval: "month" });
      continue;
    }
    const d = productDraft.parse(cur.draft);
    if (d.catalog.commercialStatus === "available") {
      r.already.push(item.key);
      continue;
    }
    if (d.catalog.commercialStatus !== "coming_soon") {
      r.conflicts.push(`${item.key}: está en «${d.catalog.commercialStatus}»; se deja como lo decidió el CRM`);
      continue;
    }
    if (!ELEPHANT_IA_SALE_OPEN.has(item.key)) {
      r.conflicts.push(`${item.key}: la venta sigue cerrada hasta verificar su recorrido de compra; se abre desde el CRM`);
      continue;
    }
    r.changed.push(`${item.key}: coming_soon → available`);
    if (!o.apply) continue;
    const next: ProductDraft = { ...d, catalog: { ...d.catalog, commercialStatus: "available", offer: { modality: "immediate", trial: false, checkout: true, cta: "checkout" } }, internal: { ...d.internal, functionalGrade: "in_use" } };
    const saved = await svc.save("product", item.key, { draft: next, expectedVersion: cur.draftVersion }, o.author);
    await svc.publish("product", item.key, saved.draftVersion, o.author);
  }
  return r;
}
