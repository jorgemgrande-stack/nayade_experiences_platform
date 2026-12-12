/**
 * Revisión del catálogo del 12/12/2026 — Elephant WhatsApp AI en venta directa: complemento mensual de 29,00 € + IVA.
 *
 * Orden de Dirección (12/12/2026): contratación automática de `connect-whatsapp-ai` desde «Amplía tu empresa»: compra, licencia
 * de la capacidad `whatsapp-ai` al confirmarse el pago y conexión del número desde el panel («Conectar WhatsApp»).
 *
 * ⚠️ APERTURA DE LA VENTA. Esta revisión se aplica sola en cada despliegue (backupJob `catalog-review --apply`), así que
 * FUSIONARLA ES ABRIR EL COBRO. No se fusiona hasta que: (1) Meta apruebe los dos permisos de la app, (2) una persona
 * administradora externa conecte un número bajo nuestro control y complete un envío y una recepción, y (3) esté verificado el
 * IVA del 21 % y la versión de privacidad mostrada en la compra. Hasta entonces, PR en borrador.
 *
 * Mismas garantías que la venta de Academy (review20261210academySale.ts), dos fases en una revisión idempotente:
 *  - Fase 1: el precio mensual aprobado debe ser 29,00 € sin IVA con IVA del 21 % (el del catálogo oficial); si falta se
 *    aprueba. Se marca `stripePrepared`. Sin cambiar estado ni textos.
 *  - Fase 2: SOLO con el Price de Stripe enlazado y activo en el modo del entorno, `technicalStatus` y `commercialStatus` pasan
 *    a «available» (contratación inmediata) y los textos dejan de hablar de implantación acompañada. Sin el Price, el informe
 *    dice cuál falta (`stripePending`).
 *  - Se respeta lo decidido en el CRM (borrador ajeno, otro precio, estado distinto: conflicto, no se toca).
 *  - No toca otros productos, precios existentes, licencias ni suscripciones. Simulación salvo `apply`.
 *
 * Los textos salen de lo que el módulo hace hoy (revisión del 11/12): bandeja compartida, atención humana, envío con plantillas
 * aprobadas. Las respuestas con IA se anuncian como pendientes mientras production no tenga proveedor de IA.
 */
import { SEED_AUTHOR } from "./seed";
import { productDraft, type ProductDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebPrice, WebStore } from "../web/store";
import { lookupKeyFor } from "../stripe/catalog";

export const WHATSAPP_KEY = "connect-whatsapp-ai";
export const REVIEW_ID_2026_12_12_WHATSAPP_SALE = "revision-catalogo-2026-12-12-whatsapp-venta";
export const WHATSAPP_MONTHLY_CENTS = 2900;
export const WHATSAPP_TAX_RATE_BP = 2100;

export const WHATSAPP_AUTOMATIC_ACTIVATION = "Activación automática: en cuanto se confirma el pago, tu empresa recibe la licencia y conectas tu número de WhatsApp Business desde el panel.";
const ASSISTED_ACTIVATION_BEFORE = "Implantación acompañada: la solicitas desde el panel y nuestro equipo la activa y la pone en marcha contigo.";

/** Textos de la ficha en venta directa (solo lo que el módulo ofrece hoy). */
export const WHATSAPP_SALE_COPY = {
  terms: {
    commitment: "Suscripción mensual por empresa, sin cuota de alta.",
    cancellation: "La baja se aplica al final del periodo ya pagado: mantienes el acceso hasta entonces y no se devuelve el resto.",
    activation: WHATSAPP_AUTOMATIC_ACTIVATION,
  },
  howItWorks: [
    { title: "Contratación", text: "La contratas desde el panel de tu empresa y la licencia se activa automáticamente al confirmarse el pago." },
    { title: "Conexión", text: "En «Conectar WhatsApp» inicias sesión con tu cuenta de Meta y eliges o verificas tu número de WhatsApp Business." },
    { title: "Atención", text: "Tu equipo contesta desde la bandeja compartida del panel; pasado el día siguiente al último mensaje del cliente, con plantillas aprobadas por Meta." },
  ],
  faq: [
    { q: "¿Cuánto cuesta?", a: "El precio mensual por empresa es el que figura en esta ficha, más IVA. Sin cuota de alta. Las conversaciones de WhatsApp las factura Meta aparte." },
    { q: "¿Cuándo se activa?", a: "En cuanto se confirma el pago. Después conectas tu número desde «Conectar WhatsApp» en el panel; no hace falta que nos lo pidas." },
    { q: "¿Cómo me doy de baja?", a: "La baja se aplica al final del periodo ya pagado: mantienes el acceso hasta entonces y no se devuelve el resto del mes." },
  ],
} as const;

export interface WhatsappSaleReport {
  apply: boolean;
  before: { status: string; price: string };
  changed: string[];
  already: string[];
  stripePending: Array<{ key: string; webPriceId: number; lookupKey: string; amountCents: number; interval: "month" }>;
  conflicts: string[];
}

const describePrice = (p: WebPrice) => `#${p.id} ${p.kind} ${p.amountCents} ${p.currency} ${p.status}${p.taxIncluded ? " con IVA" : " sin IVA"}`;

/** ¿La ficha ya está en venta directa tal como la deja esta revisión? */
export function isWhatsappOnSale(d: ProductDraft): boolean {
  const o = d.catalog.offer;
  return d.catalog.commercialStatus === "available" && d.technicalStatus === "available" && o?.modality === "immediate" && o.checkout === true && d.commercial?.terms?.activation === WHATSAPP_AUTOMATIC_ACTIVATION;
}

export async function applyWhatsappSale(
  svc: WebAdminService,
  store: WebStore,
  stripeLinked: (webPriceId: number) => Promise<boolean>,
  o: { apply?: boolean; author: string },
): Promise<WhatsappSaleReport> {
  const r: WhatsappSaleReport = { apply: !!o.apply, before: { status: "", price: "" }, changed: [], already: [], stripePending: [], conflicts: [] };
  const cur = await store.getEntry("product", WHATSAPP_KEY);
  if (!cur) {
    r.conflicts.push(`${WHATSAPP_KEY}: no existe en el catálogo`);
    return r;
  }
  const d0 = productDraft.parse(cur.draft);
  r.before.status = `${cur.publication}/${d0.catalog.commercialStatus}/${d0.technicalStatus}`;
  const upToDate = cur.publication === "published" && cur.publishedVersion === cur.draftVersion;
  if (cur.publication !== "published") {
    r.conflicts.push(`${WHATSAPP_KEY}: no está publicado (${cur.publication}); se decide en el CRM`);
    return r;
  }
  const mineUnpublished = !upToDate && (cur.updatedBy === o.author || cur.updatedBy === SEED_AUTHOR);
  if (!upToDate && !mineUnpublished) {
    r.conflicts.push(`${WHATSAPP_KEY}: tiene cambios sin publicar en el CRM (de «${cur.updatedBy}»); no se publica un borrador ajeno`);
    return r;
  }

  // ── Precio mensual aprobado de 29,00 € sin IVA (el del catálogo oficial) ──────────────────────
  const all = (await store.listPrices(cur.id)).filter((p) => p.currency.toUpperCase() === "EUR");
  const approved = all.filter((p) => p.status === "approved");
  const monthly = approved.filter((p) => p.kind === "monthly");
  r.before.price = approved.length ? approved.map(describePrice).join("; ") : "sin precio aprobado";
  if (approved.some((p) => p.kind !== "monthly")) {
    r.conflicts.push(`${WHATSAPP_KEY}: ya tiene otros precios aprobados (${approved.map(describePrice).join("; ")}); se revisan en el CRM`);
    return r;
  }
  if (monthly.length > 1 || (monthly.length === 1 && (monthly[0].amountCents !== WHATSAPP_MONTHLY_CENTS || monthly[0].taxIncluded || monthly[0].taxRateBp !== WHATSAPP_TAX_RATE_BP))) {
    r.conflicts.push(`${WHATSAPP_KEY}: el precio mensual aprobado no es ${WHATSAPP_MONTHLY_CENTS} céntimos + IVA del 21 % (${approved.map(describePrice).join("; ")}); se respeta lo decidido en el CRM`);
    return r;
  }
  let price: WebPrice | null = monthly[0] ?? null;
  if (!price) {
    const draftPrice = all.find((p) => p.status === "draft" && p.kind === "monthly" && p.amountCents === WHATSAPP_MONTHLY_CENTS && !p.taxIncluded && p.taxRateBp === WHATSAPP_TAX_RATE_BP);
    r.changed.push(`precio mensual ${WHATSAPP_MONTHLY_CENTS} céntimos + IVA del 21 %: ${draftPrice ? "se aprueba el borrador" : "se crea y se aprueba"}`);
    if (o.apply) {
      const p = draftPrice ?? (await svc.addPrice(WHATSAPP_KEY, { kind: "monthly", amountCents: WHATSAPP_MONTHLY_CENTS, currency: "EUR", taxRateBp: WHATSAPP_TAX_RATE_BP, taxIncluded: false, note: "Orden de Dirección del 12/12/2026: complemento mensual, sin cuota de alta" }, o.author));
      price = await svc.approvePrice(p.id, o.author);
    }
  }
  const priceId = price?.id ?? 0;

  // ── Fase 1: preparar el Price de Stripe sin cambiar el estado ni los textos ─────────────────
  const linked = price ? await stripeLinked(price.id) : false;
  if (isWhatsappOnSale(d0) && upToDate && linked) {
    r.already.push(WHATSAPP_KEY);
    return r;
  }
  if (!linked && d0.catalog.commercialStatus !== "available" && d0.catalog.stripePrepared !== true) {
    r.changed.push("ficha marcada para preparar su Price de Stripe (la venta sigue cerrada)");
    if (o.apply) {
      const prepared: ProductDraft = { ...d0, catalog: { ...d0.catalog, stripePrepared: true } };
      const saved = await svc.save("product", WHATSAPP_KEY, { draft: prepared, expectedVersion: cur.draftVersion }, o.author);
      await svc.publish("product", WHATSAPP_KEY, saved.draftVersion, o.author);
    }
  }
  if (!linked) {
    r.stripePending.push({ key: WHATSAPP_KEY, webPriceId: priceId, lookupKey: lookupKeyFor(WHATSAPP_KEY, "monthly", "EUR", priceId), amountCents: WHATSAPP_MONTHLY_CENTS, interval: "month" });
    return r;
  }

  // ── Fase 2: venta directa (el Price de Stripe está enlazado y activo) ────────────────────────
  const status = d0.catalog.commercialStatus;
  if (status !== "on_request" && status !== "available") {
    r.conflicts.push(`${WHATSAPP_KEY}: está en «${status}» (se esperaba «Bajo solicitud»); se deja como lo decidió el CRM`);
    return r;
  }
  if (d0.catalog.offer?.activationNotes) {
    r.conflicts.push(`${WHATSAPP_KEY}: la oferta tiene condiciones de activación propias en el CRM; se revisan allí`);
    return r;
  }
  if (d0.internal.functionalGrade && d0.internal.functionalGrade !== "in_use") {
    r.conflicts.push(`${WHATSAPP_KEY}: estado funcional «${d0.internal.functionalGrade}» en el CRM; «Disponible» exige «in_use»`);
    return r;
  }
  r.changed.push(`${WHATSAPP_KEY}: ${status} → available (contratación inmediata, ${WHATSAPP_MONTHLY_CENTS} céntimos al mes + IVA)`);
  if (!o.apply) return r;
  const m = d0.commercial ?? ({} as NonNullable<ProductDraft["commercial"]>);
  const sale = WHATSAPP_SALE_COPY;
  const draft: ProductDraft = {
    ...d0,
    technicalStatus: "available",
    catalog: { ...d0.catalog, commercialStatus: "available", stripePrepared: true, offer: { modality: "immediate", trial: false, checkout: true, cta: "checkout" } },
    commercial: {
      ...m,
      cta: "contact",
      terms: { ...sale.terms },
      howItWorks: sale.howItWorks.map((x) => ({ ...x })),
      // Las preguntas de la revisión del 11/12 se conservan; se sustituyen las de implantación acompañada y se añaden las de compra
      faq: [...sale.faq.map((x) => ({ ...x })), ...(m.faq ?? []).filter((f) => !sale.faq.some((s) => s.q === f.q) && !/implantaci[óo]n acompa|solicitud/i.test(`${f.q} ${f.a}`))],
    },
    internal: { ...d0.internal, functionalGrade: "in_use" },
  };
  // Si la ficha todavía lleva la frase de implantación acompañada en otro campo, se informa (no se inventa texto)
  if (JSON.stringify(draft).includes(ASSISTED_ACTIVATION_BEFORE)) r.conflicts.push(`${WHATSAPP_KEY}: queda texto de «implantación acompañada» en la ficha; se revisa en el CRM`);
  try {
    const saved = await svc.save("product", WHATSAPP_KEY, { draft, expectedVersion: cur.draftVersion }, o.author);
    await svc.publish("product", WHATSAPP_KEY, saved.draftVersion, o.author);
  } catch (e) {
    r.changed.pop();
    r.conflicts.push(`${WHATSAPP_KEY}: no se pudo abrir la venta (${e instanceof Error ? e.message : String(e)}); se revisa en el CRM`);
  }
  return r;
}
