/**
 * Revisión del catálogo del 10/12/2026 — Elephant Academy en venta directa: complemento mensual de 29,00 € + IVA.
 *
 * Orden de Dirección (10/12/2026): activar la contratación de `connect-academy` desde «Amplía tu empresa» como complemento
 * mensual por empresa, sin cuota de alta ni comisión propia de Big Elephant por matrícula. Se reutiliza el circuito de compra
 * de siempre (vista previa → compra idempotente → licencia de la capacidad `learning` al confirmarse el pago).
 *
 * Mismas garantías que la venta directa de las demás extensiones (review20261108connect.ts):
 *  - Dos fases en una sola revisión idempotente. Fase 1: precio mensual aprobado (29,00 € sin IVA, IVA del 21 %) y ficha marcada
 *    para preparar su Price de Stripe (`stripePrepared`), sin cambiar el estado ni los textos. Fase 2: con el Price de Stripe
 *    ENLAZADO y activo en el modo del entorno, pasa a «Disponible» (contratación inmediata) y los textos dejan de decir
 *    «Próximamente» y «Precio a consultar». Sin el Price enlazado, la fase 2 no se aplica: el informe dice exactamente qué
 *    Price falta (`stripePending`). El Price lo crea una persona (server/stripe/catalog.ts) y se sincroniza.
 *  - Se respeta lo decidido en el CRM: borrador ajeno, estado distinto de «Próximamente», otro precio mensual o un precio anual
 *    aprobado se informan como conflicto y no se tocan.
 *  - No toca ningún otro producto ni los precios existentes, ni licencias, contratos o suscripciones de empresas.
 *  - Simulación salvo `apply`.
 *
 * Lo que dice la ficha sale de lo que el módulo hace hoy (comprobado en el código): cada fichero de formación admite hasta 2 GB
 * (PDF, MP4/WebM, MP3/M4A e imágenes) y la compra concede 10 GB de almacenamiento Learning por empresa (`learning_storage_gb`, cupo
 * del producto en server/quotaPolicyCatalog.ts, aprobado por Dirección el 10/12/2026); las lecciones de texto y los enlaces externos
 * no consumen espacio. La baja se aplica a fin de periodo, sin abonos (PR 6 de compras de módulos).
 */
import { ACADEMY_KEY } from "./review20261129academy";
import { SEED_AUTHOR } from "./seed";
import { productDraft, type ProductDraft } from "../web/schemas";
import type { WebAdminService } from "../web/service";
import type { WebPrice, WebStore } from "../web/store";
import { lookupKeyFor } from "../stripe/catalog";

export const REVIEW_ID_2026_12_10_ACADEMY_SALE = "revision-catalogo-2026-12-10-academy-venta";
export const ACADEMY_MONTHLY_CENTS = 2900;
export const ACADEMY_TAX_RATE_BP = 2100;

export const ACADEMY_AUTOMATIC_ACTIVATION = "Activación automática: en cuanto se confirma el pago, tu empresa recibe el módulo de formación y lo abres desde tu panel.";
const REQUIREMENT_BEFORE = "Se suma a tu plan Elephant Core (necesita la tienda y los pedidos de Elephant Core). Todavía no se puede contratar.";
const REQUIREMENT_AFTER = "Se suma a tu plan Elephant Core (necesita la tienda y los pedidos de Elephant Core).";

/** Textos de la ficha en venta directa (solo lo que el módulo ofrece hoy). */
export const ACADEMY_SALE_COPY = {
  headline: "Tu academia online dentro de tu empresa.",
  benefits: ["Cursos, lecciones y alumnos", "Aula privada con su progreso", "10 GB para vídeo, audio y PDF", "Sin cuota de alta ni comisión por matrícula"],
  excludesAdd: "Más de 10 GB de vídeo, audio y PDF (cada fichero admite hasta 2 GB): se amplía con nuestro equipo",
  limit: { label: "Espacio para vídeo, audio y PDF", value: "10 GB", metric: "learning_storage_gb" },
  thirdPartyCosts: "Si cobras las matrículas en línea, las comisiones de tu proveedor de pagos las factura ese proveedor a tu empresa.",
  seoDescription: "Crea cursos, gestiona alumnos y ofrece formación desde tu web y tu panel. Suscripción mensual por empresa, sin cuota de alta.",
  terms: {
    commitment: "Suscripción mensual por empresa, sin cuota de alta.",
    cancellation: "La baja se aplica al final del periodo ya pagado: mantienes el acceso hasta entonces y no se devuelve el resto.",
    activation: ACADEMY_AUTOMATIC_ACTIVATION,
  },
  howItWorks: [
    { title: "Contratación", text: "La contratas desde el panel de tu empresa y se activa automáticamente al confirmarse el pago." },
    { title: "Tu primer curso", text: "Creas el curso con módulos y lecciones en «Formación» y lo publicas cuando esté listo." },
    { title: "Tus alumnos", text: "Matriculas a cada alumno, con acceso por módulos y fechas, y sigues su progreso." },
  ],
  faq: [
    { q: "¿Cuánto cuesta?", a: "El precio mensual por empresa es el que figura en esta ficha, más IVA. Sin cuota de alta y sin comisión de Big Elephant por matrícula." },
    { q: "¿Puedo subir vídeos, audios y PDF?", a: "Sí. Incluye 10 GB por empresa y cada fichero admite hasta 2 GB (PDF, MP4 o WebM, MP3 o M4A e imágenes). Al llegar al límite no se admiten subidas nuevas, pero todo lo ya subido sigue disponible; los textos y los enlaces externos no ocupan espacio. Para más espacio, escríbenos." },
    { q: "¿Cómo me doy de baja?", a: "La baja se aplica al final del periodo ya pagado: mantienes el acceso hasta entonces y no se devuelve el resto del mes." },
  ],
} as const;

export interface AcademySaleReport {
  apply: boolean;
  /** Estado de partida (dato real, para el informe). */
  before: { status: string; price: string };
  /** Cambios hechos (o que se harían, en simulación). */
  changed: string[];
  already: string[];
  /** Price de Stripe que falta (lo crea una persona antes de abrir la venta). */
  stripePending: Array<{ key: string; webPriceId: number; lookupKey: string; amountCents: number; interval: "month" }>;
  conflicts: string[];
}

const describePrice = (p: WebPrice) => `#${p.id} ${p.kind} ${p.amountCents} ${p.currency} ${p.status}${p.taxIncluded ? " con IVA" : " sin IVA"}`;

/** ¿La ficha ya está en venta directa tal como la deja esta revisión? */
export function isAcademyOnSale(d: ProductDraft): boolean {
  const o = d.catalog.offer;
  return d.catalog.commercialStatus === "available" && d.technicalStatus === "available" && o?.modality === "immediate" && o.checkout === true && d.commercial?.terms?.activation === ACADEMY_AUTOMATIC_ACTIVATION;
}

export async function applyAcademySale(
  svc: WebAdminService,
  store: WebStore,
  stripeLinked: (webPriceId: number) => Promise<boolean>,
  o: { apply?: boolean; author: string },
): Promise<AcademySaleReport> {
  const r: AcademySaleReport = { apply: !!o.apply, before: { status: "", price: "" }, changed: [], already: [], stripePending: [], conflicts: [] };
  const cur = await store.getEntry("product", ACADEMY_KEY);
  if (!cur) {
    r.conflicts.push(`${ACADEMY_KEY}: no existe en el catálogo (se publica antes con la revisión del 09/12)`);
    return r;
  }
  const d0 = productDraft.parse(cur.draft);
  r.before.status = `${cur.publication}/${d0.catalog.commercialStatus}`;
  const upToDate = cur.publication === "published" && cur.publishedVersion === cur.draftVersion;
  if (cur.publication !== "published") {
    r.conflicts.push(`${ACADEMY_KEY}: no está publicado (${cur.publication}); se decide en el CRM`);
    return r;
  }
  // Un cambio propio guardado y sin publicar (una ejecución anterior se interrumpió) se publica; el de otra persona, no
  const mineUnpublished = !upToDate && (cur.updatedBy === o.author || cur.updatedBy === SEED_AUTHOR);
  if (!upToDate && !mineUnpublished) {
    r.conflicts.push(`${ACADEMY_KEY}: tiene cambios sin publicar en el CRM (de «${cur.updatedBy}»); no se publica un borrador ajeno`);
    return r;
  }

  // ── Precio mensual aprobado de 29,00 € sin IVA ─────────────────────────────────────────────────
  const all = (await store.listPrices(cur.id)).filter((p) => p.currency.toUpperCase() === "EUR");
  const approved = all.filter((p) => p.status === "approved");
  const monthly = approved.filter((p) => p.kind === "monthly");
  const yearly = approved.filter((p) => p.kind === "yearly");
  r.before.price = approved.length ? approved.map(describePrice).join("; ") : "sin precio aprobado";
  if (yearly.length > 0 || approved.some((p) => p.kind !== "monthly" && p.kind !== "yearly")) {
    r.conflicts.push(`${ACADEMY_KEY}: ya tiene otros precios aprobados (${approved.map(describePrice).join("; ")}); se revisan en el CRM`);
    return r;
  }
  if (monthly.length > 1 || (monthly.length === 1 && (monthly[0].amountCents !== ACADEMY_MONTHLY_CENTS || monthly[0].taxIncluded || monthly[0].taxRateBp !== ACADEMY_TAX_RATE_BP))) {
    r.conflicts.push(`${ACADEMY_KEY}: el precio mensual aprobado no es ${ACADEMY_MONTHLY_CENTS} céntimos + IVA del 21 % (${approved.map(describePrice).join("; ")}); se respeta lo decidido en el CRM`);
    return r;
  }
  let price: WebPrice | null = monthly[0] ?? null;
  if (!price) {
    const draftPrice = all.find((p) => p.status === "draft" && p.kind === "monthly" && p.amountCents === ACADEMY_MONTHLY_CENTS && !p.taxIncluded && p.taxRateBp === ACADEMY_TAX_RATE_BP);
    r.changed.push(`precio mensual ${ACADEMY_MONTHLY_CENTS} céntimos + IVA del 21 %: ${draftPrice ? "se aprueba el borrador" : "se crea y se aprueba"}`);
    if (o.apply) {
      const p = draftPrice ?? (await svc.addPrice(ACADEMY_KEY, { kind: "monthly", amountCents: ACADEMY_MONTHLY_CENTS, currency: "EUR", taxRateBp: ACADEMY_TAX_RATE_BP, taxIncluded: false, note: "Orden de Dirección del 10/12/2026: complemento mensual, sin cuota de alta" }, o.author));
      price = await svc.approvePrice(p.id, o.author);
    }
  }
  const priceId = price?.id ?? 0;

  // ── Fase 1: preparar el Price de Stripe sin cambiar el estado ni los textos ──────────────────────
  const linked = price ? await stripeLinked(price.id) : false;
  const done = isAcademyOnSale(d0) && upToDate;
  if (done && linked) {
    r.already.push(ACADEMY_KEY);
    return r;
  }
  if (d0.catalog.commercialStatus === "coming_soon" && !linked && d0.catalog.stripePrepared !== true) {
    r.changed.push("ficha marcada para preparar su Price de Stripe (sigue «Próximamente»)");
    if (o.apply) {
      const prepared: ProductDraft = { ...d0, catalog: { ...d0.catalog, stripePrepared: true } };
      const saved = await svc.save("product", ACADEMY_KEY, { draft: prepared, expectedVersion: cur.draftVersion }, o.author);
      await svc.publish("product", ACADEMY_KEY, saved.draftVersion, o.author);
    }
  }
  if (!linked) {
    r.stripePending.push({ key: ACADEMY_KEY, webPriceId: priceId, lookupKey: lookupKeyFor(ACADEMY_KEY, "monthly", "EUR", priceId), amountCents: ACADEMY_MONTHLY_CENTS, interval: "month" });
    return r;
  }

  // ── Fase 2: venta directa (el Price de Stripe está enlazado y activo) ────────────────────────────
  const status = d0.catalog.commercialStatus;
  if (status !== "coming_soon" && status !== "available") {
    r.conflicts.push(`${ACADEMY_KEY}: está en «${status}» (se esperaba «Próximamente»); se deja como lo decidió el CRM`);
    return r;
  }
  if (d0.catalog.offer?.activationNotes) {
    r.conflicts.push(`${ACADEMY_KEY}: la oferta tiene condiciones de activación propias en el CRM; se revisan allí`);
    return r;
  }
  if (d0.internal.functionalGrade && d0.internal.functionalGrade !== "in_use") {
    r.conflicts.push(`${ACADEMY_KEY}: estado funcional «${d0.internal.functionalGrade}» en el CRM; «Disponible» exige «in_use»`);
    return r;
  }
  r.changed.push(`${ACADEMY_KEY}: ${status} → available (contratación inmediata, ${ACADEMY_MONTHLY_CENTS} céntimos al mes + IVA)`);
  if (!o.apply) return r;
  const m = d0.commercial ?? ({} as NonNullable<ProductDraft["commercial"]>);
  const sale = ACADEMY_SALE_COPY;
  const seo = m.seo ? { ...m.seo, description: sale.seoDescription } : m.seo;
  const excludes = [...(m.excludes ?? [])];
  if (!excludes.includes(sale.excludesAdd)) excludes.push(sale.excludesAdd);
  const draft: ProductDraft = {
    ...d0,
    technicalStatus: "available",
    thirdPartyCosts: d0.thirdPartyCosts ?? sale.thirdPartyCosts,
    requirements: (d0.requirements ?? []).map((x) => (x === REQUIREMENT_BEFORE ? REQUIREMENT_AFTER : x)),
    limits: [...(d0.limits ?? []).filter((l) => l.metric !== sale.limit.metric), { ...sale.limit }],
    catalog: { ...d0.catalog, commercialStatus: "available", stripePrepared: true, quotas: [...(d0.catalog.quotas ?? []).filter((q) => q.metric !== sale.limit.metric), { metric: sale.limit.metric, included: 10, unit: "GB" }], offer: { modality: "immediate", trial: false, checkout: true, cta: "checkout" } },
    commercial: {
      ...m,
      cta: "contact",
      headline: sale.headline,
      benefits: [...sale.benefits],
      excludes,
      terms: { ...sale.terms },
      howItWorks: sale.howItWorks.map((x) => ({ ...x })),
      faq: sale.faq.map((x) => ({ ...x })),
      ...(seo ? { seo } : {}),
    },
    internal: { ...d0.internal, functionalGrade: "in_use" },
  };
  // Un fallo de validación (la publicación revisa la ficha real) queda en el informe y no deja nada a medias: el borrador propio
  // guardado se retoma en la siguiente ejecución (arriba)
  try {
    const saved = await svc.save("product", ACADEMY_KEY, { draft, expectedVersion: cur.draftVersion }, o.author);
    await svc.publish("product", ACADEMY_KEY, saved.draftVersion, o.author);
  } catch (e) {
    r.changed.pop();
    r.conflicts.push(`${ACADEMY_KEY}: no se pudo abrir la venta (${e instanceof Error ? e.message : String(e)}); se revisa en el CRM`);
  }
  return r;
}
