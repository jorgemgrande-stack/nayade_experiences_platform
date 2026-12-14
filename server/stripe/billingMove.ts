/**
 * Empresas con un plan estándar que se paga FUERA de Stripe (orden de Dirección, 14/12/2026). Al contratar un módulo en
 * línea pagan el módulo ese día (suscripción propia de módulos) y, con la misma tarjeta, su plan queda programado en
 * Stripe desde el final del periodo que ya tienen: nunca se cobra dos veces el mismo periodo. Sin pago del módulo no
 * cambia nada.
 */
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";
import type { CrmStore } from "../crm/store";
import type { CommercialOrder } from "../orchestrator/types";
import type { QuoteRequest, QuoteResult } from "../catalog/quote";
import type { CatalogPort } from "../subscriptions/ports";
import { periodEnd } from "../subscriptions/pricing";
import { MODULE_PURCHASE_PLANS } from "./catalog";
import { planCheckoutLines } from "./checkoutLines";
import type { GwSubscription, StripeGateway } from "./gateway";
import type { StripeStore } from "./store";

/** Stripe exige 48 h de margen para un primer cobro aplazado. */
const MIN_DEFER_MS = 49 * 3_600_000;
/** Marca (sesión registrada) de un plan que pasó a cobrarse por Stripe: también fija sus precios esperados. */
export const moveSessionId = (orderId: number) => `es_move_${orderId}`;

export interface PlanMove {
  orderId: number;
  planName: string;
  /** Cuota del plan por periodo, sin IVA. */
  amountCents: number;
  interval: "month" | "year";
  /** Primer cobro del plan (ms). */
  startsAt: number;
}

export interface BillingMoveDeps {
  namespace: string;
  /** IVA con Stripe Tax (live); en pruebas se cobra sin IVA. */
  automaticTax: boolean;
  orchestrator: { list(f: { companyId: number }): Promise<CommercialOrder[]> };
  crmStore: Pick<CrmStore, "list">;
  subscriptions: { must(id: number): Promise<{ currentPeriodEnd: number; anchorDay: number; interval: "month" | "year" }> };
  catalog: CatalogPort;
  quote: (r: QuoteRequest) => Promise<QuoteResult>;
  gateway: StripeGateway;
  store: StripeStore;
  /** Vuelve a leer la suscripción creada (espejo y estado del pedido), como un evento de Stripe. */
  settle: (subscriptionId: string) => Promise<unknown>;
  now?: () => number;
}

/** La última aprobación de la cadena del pedido (un cambio sin cobro la hereda) fue un cobro fuera de Stripe. */
function paysOutside(order: CommercialOrder, all: CommercialOrder[]): boolean {
  let o: CommercialOrder | undefined = order;
  for (let n = 0; o && n < all.length; n++) {
    if (o.confirmation?.kind === "admin_approval") return o.confirmation.category === "offline_payment";
    if (o.confirmation?.kind !== "inherited") return false;
    const previous: number | null = o.previousOrderId;
    o = all.find((x) => x.id === previous);
  }
  return false;
}

export class BillingMoveService {
  constructor(private readonly d: BillingMoveDeps) {}

  private now() {
    return this.d.now?.() ?? Date.now();
  }

  private async orders(tenantId: string): Promise<{ companyId: number; orders: CommercialOrder[] } | null> {
    const company = (await this.d.crmStore.list("companies", { tenantId }, { limit: 2 }))[0] as { id: number } | undefined;
    return company ? { companyId: company.id, orders: await this.d.orchestrator.list({ companyId: company.id }) } : null;
  }

  /** Pedido vigente de un plan estándar que todavía no se cobra en Stripe. */
  private async pending(tenantId: string): Promise<{ companyId: number; order: CommercialOrder } | null> {
    const c = await this.orders(tenantId);
    if (!c || c.orders.some((o) => o.tenantId === tenantId && ["past_due", "suspended", "cancel_scheduled"].includes(o.state))) return null;
    const order = c.orders.filter((o) => o.state === "active" && o.tenantId === tenantId).sort((a, b) => b.id - a.id)[0];
    if (!order?.subscriptionId || !(MODULE_PURCHASE_PLANS as readonly string[]).includes(order.request.plan)) return null;
    // Solo quien PAGA por fuera: un plan regalado (interno, promoción, partner o excepción) nunca empieza a cobrarse
    if (!paysOutside(order, c.orders)) return null;
    if ((await this.d.store.subscriptionsOfCompany(c.companyId)).length) return null;
    return { companyId: c.companyId, order };
  }

  /** ¿Compra módulos por la vía suelta porque su plan se paga (o se pagaba) fuera de Stripe? */
  async externalPayer(tenantId: string): Promise<boolean> {
    if (await this.pending(tenantId)) return true;
    const c = await this.orders(tenantId);
    for (const o of c?.orders ?? []) if (await this.d.store.session(moveSessionId(o.id))) return true;
    return false;
  }

  /**
   * Cómo quedaría su plan en Stripe. null: no hay nada que pasar. Lanza si el plan no se puede pasar tal cual (partidas
   * mensuales con plan anual, o un importe distinto del de catálogo): entonces no se vende el módulo en línea.
   */
  async planFor(tenantId: string): Promise<(PlanMove & { priceIds: Array<{ priceId: string; quantity: number }> }) | null> {
    const p = await this.pending(tenantId);
    if (!p) return null;
    const { order } = p;
    const lines = await planCheckoutLines({ catalog: this.d.catalog, store: this.d.store, gateway: this.d.gateway }, order, await this.d.quote(order.request), { requireExclusive: this.d.automaticTax });
    const amountCents = lines.recurring.reduce((a, l) => a + l.unitAmountCents * l.quantity, 0);
    if (lines.deferred.length || amountCents !== order.quote!.contractAmountCents) throw new Error("plan_not_movable");
    const internal = await this.d.subscriptions.must(order.subscriptionId!);
    let end = internal.currentPeriodEnd;
    while (end <= this.now()) end = periodEnd(end, internal.interval, internal.anchorDay);
    return {
      orderId: order.id,
      planName: lines.recurring[0].name,
      amountCents,
      interval: order.request.interval,
      startsAt: Math.max(end, this.now() + MIN_DEFER_MS),
      priceIds: lines.recurring.map((l) => ({ priceId: l.stripePriceId, quantity: l.quantity })),
    };
  }

  /**
   * Con el módulo ya pagado: crea la suscripción del plan con la tarjeta de ese pago y su primer cobro aplazado.
   * Idempotente (clave por pedido y comprobación previa).
   */
  async activate(tenantId: string, moduleSub: GwSubscription): Promise<void> {
    const orderId = Number(moduleSub.metadata.es_move_order);
    const from = Number(moduleSub.metadata.es_move_from);
    if (!orderId || !from) return;
    const p = await this.pending(tenantId);
    if (!p || p.order.id !== orderId) return;
    const plan = await this.planFor(tenantId);
    const paymentMethod = await this.d.gateway.defaultPaymentMethodOf?.(moduleSub.id);
    if (!plan || !paymentMethod || !this.d.gateway.createPlanSubscription) {
      opsLog("error", "BillingMove", "not_moved", { orderId, hasPaymentMethod: !!paymentMethod });
      recordFailure("billing_move.not_moved");
      return;
    }
    const sub = await this.d.gateway.createPlanSubscription(
      {
        customerId: moduleSub.customerId,
        items: plan.priceIds,
        trialEnd: Math.floor(Math.max(from, this.now() + MIN_DEFER_MS) / 1000),
        defaultPaymentMethod: paymentMethod,
        automaticTax: this.d.automaticTax,
        metadata: { es_order_id: String(orderId), es_company_id: String(p.companyId), es_tenant_id: tenantId, es_env: this.d.namespace },
      },
      `es-${this.d.namespace}-billingmove-${orderId}`,
    );
    const now = this.now();
    await this.d.store.insertSession({ orderId, stripeSessionId: moveSessionId(orderId), idempotencyKey: `es-${this.d.namespace}-billingmove-${orderId}`, priceIds: plan.priceIds.map((i) => i.priceId), status: "complete", paymentStatus: "no_payment_required", expiresAt: now, createdAt: now, completedAt: now });
    opsLog("info", "BillingMove", "plan_moved", { orderId, subscriptionId: sub.id, startsAt: from });
    await this.d.settle(sub.id);
  }
}
