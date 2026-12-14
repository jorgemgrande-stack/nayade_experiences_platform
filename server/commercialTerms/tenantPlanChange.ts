/**
 * Cambio de plan de la propia empresa cuando su contrato es PERSONALIZADO y se cobra en Stripe Billing (orden de
 * Dirección, 14/12/2026): el cambio es automático y el plan nuevo y sus ampliaciones van SIEMPRE a precio de catálogo.
 *
 *  - Se cobra (o se abona en el saldo, para la siguiente factura) el prorrateo del periodo en curso, y solo entonces se
 *    activa un acuerdo nuevo a precio de catálogo que sustituye al anterior (descuentos y precios pactados incluidos).
 *  - Las ampliaciones propias de un plan pasan a su equivalente; los módulos que el plan nuevo ya incluye se retiran;
 *    las partidas a medida (sin precio de catálogo) se conservan tal como están.
 *  - Todo se resuelve desde el tenant de la sesión. La periodicidad no cambia por aquí (reiniciaría el ciclo de cobro).
 */
import type { CrmStore } from "../crm/store";
import { capabilitiesOf } from "../licensing/service";
import { SELF_SERVICE_PLANS, type SelfServicePlan } from "../stripe/catalog";
import { StripeGatewayError } from "../stripe/gateway";
import { SelfServiceSubscriptionError, type NegotiatedPlanPort, type PlanChangePreview, type PlanOption } from "../stripe/subscriptionSelfService";
import type { CatalogPort } from "../subscriptions/ports";
import type { SubscriptionStore } from "../subscriptions/store";
import type { NegotiatedItem, TermsBillingService } from "./billing";
import { LINKED_STATES, type TermsBillingStore } from "./billingStore";
import { cancellationReview } from "./cancellationPolicy";
import type { CommercialTermsService, TermsInput } from "./service";
import type { NegotiatedCancelPortDeps } from "./tenantCancelPort";
import type { NegotiatedBillingService } from "./stripeBilling";

/** Ampliaciones que cambian de producto según el plan. */
const PER_PLAN: Array<Record<SelfServicePlan, string>> = [{ essential: "addon-user-essential", business: "addon-user-business" }];
const RANK: Record<SelfServicePlan, number> = { essential: 1, business: 2 };
const NAME: Record<SelfServicePlan, string> = { essential: "Essential", business: "Business" };
const MANAGED = "Tu plan se gestiona con tu contacto comercial";

export interface NegotiatedPlanDeps {
  crmStore: Pick<CrmStore, "list">;
  subscriptions: Pick<SubscriptionStore, "list" | "get">;
  billingStore: Pick<TermsBillingStore, "bySubscription">;
  terms: Pick<CommercialTermsService, "base" | "createForSubscription" | "preflight" | "activate" | "cancelDraft" | "ofSubscription">;
  billing: Pick<TermsBillingService, "plan">;
  negotiated: Pick<NegotiatedBillingService, "previewItemsChange" | "chargeItemsChange">;
  catalog: CatalogPort;
  contracts: NegotiatedCancelPortDeps["contracts"];
  now: () => number;
}

export function negotiatedPlanPort(d: NegotiatedPlanDeps): NegotiatedPlanPort {
  const unavailable = (message = MANAGED): never => {
    throw new SelfServiceSubscriptionError("unavailable", message);
  };

  /** La única suscripción cobrada con condiciones personalizadas de la empresa del tenant, y lo que hoy tiene. */
  async function context(tenantId: string) {
    const companies = (await d.crmStore.list("companies", { tenantId }, { limit: 2 })).filter((c) => c.tenantId === tenantId);
    if (companies.length !== 1) unavailable();
    const company = companies[0];
    const linked = [];
    for (const s of (await d.subscriptions.list({ companyId: company.id })).filter((x) => x.companyId === company.id && (x.tenantId === tenantId || x.tenantId === null))) {
      const row = await d.billingStore.bySubscription(s.id);
      if (row && row.stripeSubscriptionId && LINKED_STATES.includes(row.status)) linked.push({ s, row });
    }
    if (linked.length !== 1) unavailable(linked.length ? "Hay más de una suscripción cobrada: lo revisa nuestro equipo" : MANAGED);
    const { s, row } = linked[0];
    if (row.cancelAt !== null || s.cancelAt !== null || row.status === "cancel_scheduled") throw new SelfServiceSubscriptionError("invalid_state", "La suscripción tiene la baja programada: deshazla antes de cambiar de plan");
    if (row.status !== "active" || s.status !== "active") throw new SelfServiceSubscriptionError("invalid_state", s.status === "trialing" ? "El cambio de plan en línea estará disponible al terminar la prueba" : "Regulariza el cobro pendiente antes de cambiar de plan");
    if ((await d.terms.ofSubscription(s.id)).terms.some((t) => t.effectiveStatus === "scheduled")) unavailable("Hay un cambio de condiciones programado: escríbenos para modificarlo");
    const base = await d.terms.base(s.id);
    if (base.termsId === null) unavailable();
    let plan: SelfServicePlan | null = null;
    for (const l of base.input.lines) if (l.kind === "catalog" && (SELF_SERVICE_PLANS as readonly string[]).includes(l.productKey)) plan = l.productKey as SelfServicePlan;
    if (!plan) unavailable();
    return { company, sub: s, row, base, plan: plan!, interval: base.interval };
  }
  type Ctx = Awaited<ReturnType<typeof context>>;

  /** Precio de catálogo aprobado de un producto (sin impuestos) para la periodicidad. */
  async function catalogPrice(productKey: string, interval: "month" | "year") {
    const product = (await d.catalog.offer()).find((p) => p.key === productKey);
    const price = product?.prices.find((p) => p.kind === (interval === "year" ? "yearly" : "monthly") && p.status === "approved" && p.currency.toUpperCase() === "EUR");
    if (!product || !price) return null;
    const net = price.taxIncluded ? Math.round((price.amountCents * 10_000) / (10_000 + price.taxRateBp)) : price.amountCents;
    return { product, id: price.id, netCents: net, taxRateBp: price.taxRateBp };
  }

  /** El acuerdo nuevo (todo a catálogo) y las partidas que Stripe pasaría a cobrar. */
  async function proposal(ctx: Ctx, target: SelfServicePlan) {
    const targetPrice = await catalogPrice(target, ctx.interval);
    if (!targetPrice || targetPrice.product.commercialStatus !== "available" || targetPrice.product.internalOnly) unavailable(`${NAME[target]} no se contrata en línea: escríbenos y te ayudamos`);
    const byKey = new Map((await d.catalog.offer()).map((x) => [x.key, x]));
    const included = capabilitiesOf(targetPrice!.product, byKey);
    const now = (await d.billing.plan(ctx.sub.id)).items;
    const lines: TermsInput["lines"] = [];
    const items: NegotiatedItem[] = [];
    for (const l of ctx.base.input.lines) {
      if (l.kind === "custom") {
        lines.push(l);
        const cur = now.find((i) => i.key === l.ref);
        if (cur) items.push(cur);
        continue;
      }
      // Cargo único aún no llegado: no es una cuota; se arrastra como está
      if (l.chargeClass) {
        lines.push(l);
        continue;
      }
      let key = l.productKey;
      if (key === ctx.plan) key = target;
      else key = PER_PLAN.find((m) => m[ctx.plan] === key)?.[target] ?? key;
      const price = key === target ? targetPrice : await catalogPrice(key, ctx.interval);
      if (!price) unavailable("Parte de tu contratación no tiene precio de catálogo para el plan nuevo: escríbenos y lo cambiamos contigo");
      // Las ampliaciones por cantidad (usuarios, almacenamiento) no tienen capacidades: nunca se retiran
      if (key !== target) {
        const caps = Array.from(capabilitiesOf(price!.product, byKey));
        if (caps.length && caps.every((c) => included.has(c))) continue; // ya lo incluye el plan nuevo: deja de cobrarse
      }
      lines.push({ kind: "catalog", productKey: key, priceId: price!.id, quantity: l.quantity, negotiatedUnitCents: null });
      items.push({ key, name: price!.product.name, product: { kind: "catalog", productKey: key }, amountCents: price!.netCents * l.quantity, interval: ctx.interval, taxRateBp: price!.taxRateBp });
    }
    // Usuarios que permitiría: los del plan nuevo más las ampliaciones de usuarios que se conservan
    const included_ = targetPrice!.product.quotas?.find((q) => q.metric === "users")?.included ?? null;
    let extra = 0;
    for (const l of lines) {
      if (l.kind !== "catalog") continue;
      const addon = byKey.get(l.productKey)?.addonFor;
      if (addon?.metric === "users") extra += addon.step * (l.quantity ?? 1);
    }
    const userLimit = included_ === null ? null : included_ + extra;
    return { userLimit, lines, items, previous: now, recurringCents: items.reduce((a, i) => a + i.amountCents, 0) };
  }

  async function prepare(tenantId: string, input: { plan: SelfServicePlan; interval: "month" | "year" }) {
    const ctx = await context(tenantId);
    if (input.interval !== ctx.interval) unavailable("El cambio de periodicidad lo gestiona tu contacto comercial");
    if (input.plan === ctx.plan) throw new SelfServiceSubscriptionError("invalid_input", "Ya tienes ese plan");
    const direction: "upgrade" | "downgrade" = RANK[input.plan] > RANK[ctx.plan] ? "upgrade" : "downgrade";
    if (direction === "downgrade" && cancellationReview(await d.contracts.list("contracts", { companyId: ctx.company.id }), tenantId, { now: d.now(), periodEnd: ctx.row.currentPeriodEnd }) === "minimum_term")
      unavailable("Tu contrato tiene una permanencia en curso: escríbenos para reducir de plan");
    return { ctx, direction, ...(await proposal(ctx, input.plan)) };
  }

  return {
    async status(tenantId) {
      const ctx = await context(tenantId);
      const options: PlanOption[] = [];
      for (const plan of SELF_SERVICE_PLANS) {
        if (plan === ctx.plan) continue;
        const p = await proposal(ctx, plan).catch((e) => {
          if (e instanceof SelfServiceSubscriptionError) return null;
          throw e;
        });
        if (p) options.push({ plan, interval: ctx.interval, direction: RANK[plan] > RANK[ctx.plan] ? "upgrade" : "downgrade", recurringCents: p.recurringCents, currency: "EUR" });
      }
      return { current: { plan: ctx.plan, interval: ctx.interval }, periodEnd: ctx.row.currentPeriodEnd, options, catalogPricing: true };
    },

    async preview(tenantId, input): Promise<PlanChangePreview> {
      const p = await prepare(tenantId, input);
      const inv = await d.negotiated.previewItemsChange(p.ctx.sub.id, "EUR", p.items);
      const total = inv.subtotal + (inv.taxCents ?? 0);
      return {
        current: { plan: p.ctx.plan, interval: p.ctx.interval },
        target: input,
        direction: p.direction,
        currency: inv.currency,
        amountDueCents: Math.max(total, 0),
        creditCents: Math.max(-total, 0),
        subtotalCents: inv.subtotal,
        taxCents: inv.taxCents,
        recurringCents: p.recurringCents,
        effectiveAt: d.now(),
        catalogPricing: true,
        userLimit: p.userLimit,
      };
    },

    async change(tenantId, input, opts) {
      const ctx0 = await context(tenantId);
      // Repetición de un cambio ya hecho: no se vuelve a cobrar
      if (ctx0.plan === input.plan && ctx0.interval === input.interval) return { status: "applied", paymentUrl: null, amountDueCents: null, effectiveAt: null, created: false };
      const p = await prepare(tenantId, input);
      const reason = `Cambio de plan pedido por la empresa desde su panel: de ${NAME[p.ctx.plan]} a ${NAME[input.plan]}, a precio de catálogo`;
      const draft = await d.terms.createForSubscription(p.ctx.sub.id, { pricingMode: "per_item", presentation: "breakdown", requiresAcceptance: false, lines: p.lines, adjustments: [], reason }, opts.actor);
      const discard = async () => void (await d.terms.cancelDraft(draft.id, { reason: "El cambio de plan no se completó" }, draft.revision, opts.actor).catch(() => undefined));
      try {
        // Todo lo que puede rechazar la activación se comprueba ANTES de cobrar
        await d.terms.preflight(draft.id);
        await d.negotiated.chargeItemsChange(p.ctx.sub.id, "EUR", p.items, p.previous, opts.idempotencyKey, async () => {
          await d.terms.activate(draft.id, { expectedRevision: draft.revision, expectedVersion: p.ctx.base.subscriptionVersion }, opts.actor);
        });
      } catch (e) {
        await discard();
        if (e instanceof StripeGatewayError && !e.retryable) return { status: "failed", paymentUrl: null, amountDueCents: null, effectiveAt: null, created: true };
        if ((e as Error | null)?.name === "NegotiatedBillingError" || (e as Error | null)?.name === "TermsError") unavailable((e as Error).message);
        throw e;
      }
      return { status: "applied", paymentUrl: null, amountDueCents: null, effectiveAt: d.now(), created: true };
    },
  };
}
