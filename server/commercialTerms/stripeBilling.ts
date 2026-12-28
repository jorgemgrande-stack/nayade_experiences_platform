/**
 * Puesta en cobro y estado de pago en Stripe de una suscripción con condiciones comerciales personalizadas (fase 4),
 * sobre la integración de Stripe que YA existe: el mismo Customer por empresa (`stripe_customers`), el mismo Checkout
 * alojado por Stripe, los mismos webhooks firmados y la misma conciliación. No hay otra cuenta, otra clave ni otro
 * destino de webhooks.
 *
 * Cerrojos (todos necesarios):
 *  1. el interruptor `CP_CUSTOM_TERMS_BILLING_ENABLED=1` (apagado: aquí no se llama a Stripe ni se crea nada);
 *  2. la pasarela real (`stripeGateway.ts`) montada sobre el Stripe del entorno;
 *  3. que un OPERADOR ponga a cobrar ESA suscripción (`start`): es lo único que crea su fila en
 *     `commercial_terms_billing`. Encender el interruptor no cobra a nadie, y una suscripción ordinaria (de un pedido)
 *     nunca entra aquí.
 *
 * Cómo empieza el cobro: `start` abre una sesión de Checkout en modo suscripción con las partidas pactadas como
 * precio en línea (sin Prices públicos) y los cargos únicos ya vencidos; el CLIENTE pone su método de pago en la
 * página de Stripe. Repetir `start` devuelve la misma sesión mientras siga viva y ofrezca lo mismo: nunca hay dos
 * sesiones vivas ni dos suscripciones. Al completarse el pago, el webhook de siempre enlaza la suscripción de Stripe
 * con la interna; desde ahí, cambiar las condiciones es la sincronización (`billing.ts`).
 *
 * Estado de pago: llega por los webhooks y la conciliación existentes, releyendo siempre la suscripción y su factura
 * en Stripe (un evento repetido o fuera de orden no cambia nada). Reglas, las mismas que el cobro ordinario
 * (`orchestrator.applyExternalBilling`): impago → gracia de GRACE_DAYS; reintentos agotados o gracia vencida →
 * licencias suspendidas; cobro recuperado → se devuelven; fin en Stripe → solo lectura READ_ONLY_DAYS; cobro revertido
 * (reembolso total o disputa perdida) → suspendida hasta un pago nuevo. Las licencias siguen saliendo del CONTRATO
 * (los productos del acuerdo, `licences.ts`); el pago solo las suspende, las deja en solo lectura o las devuelve, y
 * solo las propias de la suscripción (`subscription:<id>`).
 */
import crypto from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";
import type { CapabilityChange, CapabilityStore } from "../_core/capabilities/store";
import type { CrmStore } from "../crm/store";
import { GRACE_DAYS, READ_ONLY_DAYS } from "../orchestrator/service";
import { INTEGRATION_IDENTIFIER, LIVE_TAX_NOTICE, LIVE_TAX_TREATMENT, SESSION_TTL_MS, TEST_TAX_NOTICE, TEST_TAX_TREATMENT, eligibilityMessage, spanishTaxIdOf } from "../stripe/checkout";
import type { StripeMode, StripeTaxPolicy } from "../stripe/config";
import { checkEligibility, type EligibilityConfig } from "../stripe/eligibility";
import { StripeMismatchError, coverageLostOf } from "../stripe/events";
import { StripeGatewayError, type GwCharge, type GwCheckoutSession, type GwInvoice, type GwSubscription, type StripeGateway } from "../stripe/gateway";
import { checkoutStatusView, type CheckoutStatusView } from "../stripe/status";
import type { StripeStore } from "../stripe/store";
import { needsVies, type VatVerifier } from "../stripe/vies";
import type { SubscriptionStore } from "../subscriptions/store";
import { SyncBusy, type BillingLink, type BillingPlan, type NegotiatedBillingGateway, type NegotiatedItem, type TermsBillingService } from "./billing";
import type { BillingNoticeEvent } from "./billingNotices";
import { BillingStoreConflict, LINKED_STATES, type BillingState, type CheckoutOffer, type TermsBillingPatch, type TermsBillingRow, type TermsBillingStore } from "./billingStore";
import { requireCustomPricing } from "./permission";
import { NEGOTIATED_MARK, NegotiatedGatewayError, StripeNegotiatedGateway } from "./stripeGateway";
import { effectiveStatus } from "./service";
import type { TermsStore } from "./store";
import type { NegotiatedTenantAccess } from "./tenantAccess";

const DAY = 86_400_000;
/** Por debajo de este margen, una sesión abierta se sustituye en lugar de reutilizarse. */
const REUSE_MARGIN_MS = 10 * 60_000;
const MAX_KEY_ATTEMPTS = 3;
/** Marca de una renovación que Stripe anuló porque el cobro estaba en pausa (`commercial_terms_billing_invoices.tax_check`). */
export const PAUSED_VOID = "paused_void";
/** Aviso de unas condiciones que terminan sin sucesor: como mucho uno al día por suscripción. */
const TERMS_END_ALERT_EVERY_MS = DAY;
/** Margen mínimo para aplazar el primer cargo (Stripe exige 48 h para `trial_end` en Checkout; se deja holgura). */
const AHEAD_MIN_MS = 49 * 3600_000;

export type ContractingStageKey = "no_agreement" | "proposal_pending" | "payment_pending" | "payment_not_enabled" | "payment_processing" | "activation_scheduled" | "active" | "active_unbilled" | "payment_failed" | "grace" | "suspended" | "canceled";
const STAGE_LABELS: Record<ContractingStageKey, string> = {
  no_agreement: "Sin condiciones personalizadas",
  proposal_pending: "Propuesta pendiente de aceptación",
  payment_pending: "Contrato aceptado · método de pago pendiente",
  payment_not_enabled: "Contrato aceptado · pago pendiente de habilitar",
  payment_processing: "Método de pago en confirmación por Stripe",
  activation_scheduled: "Método autorizado · activación programada",
  active: "Suscripción activa",
  active_unbilled: "Activa sin cobro · incidencia: falta método de pago o cobro habilitado",
  payment_failed: "Pago fallido",
  grace: "Pago fallido · periodo de gracia",
  suspended: "Suspendida por impago",
  canceled: "Cancelada",
};
export interface ContractingStage {
  stage: ContractingStageKey;
  label: string;
  termsId: number | null;
  acceptedAt: number | null;
  /** Solo true con la suscripción de Stripe enlazada por webhook verificado: nunca por volver a una URL de éxito. */
  paymentMethodAuthorized: boolean;
  chargeable: boolean;
  nextChargeAt: number | null;
  activationAt: number | null;
  recurring: { netCents: number; taxRateBp: number; taxCents: number; totalCents: number; currency: string } | null;
  stripeStatus: string | null;
  billingStatus: string | null;
  paymentEnabled: boolean;
  /** Prueba gratuita todavía vigente (el acuerdo aceptado la respeta hasta su fin exacto). */
  trialActive: boolean;
  trialEndsAt: number | null;
  /** Próxima renovación de la suscripción (con cobro enlazado: la de Stripe). */
  renewalAt: number | null;
  /** Incidencia de cobro que requiere acción (null: ninguna). */
  incident: string | null;
}

export class NegotiatedBillingError extends Error {
  constructor(
    public readonly code: "disabled" | "not_found" | "invalid_state" | "unavailable" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "NegotiatedBillingError";
  }
}

export type StartResult =
  | {
      status: "pending";
      subscriptionId: number;
      sessionId: string;
      /** Página de pago alojada por Stripe: se entrega al cliente. */
      url: string | null;
      expiresAt: number;
      reused: boolean;
      currency: string;
      /** Cuota recurrente y primer pago, sin impuestos (céntimos). */
      recurringCents: number;
      firstChargeCents: number;
      /** Fecha del primer cargo si se aplaza al inicio del acuerdo (hoy solo se autoriza el método de pago); null: se cobra al pagar. */
      firstChargeAt: number | null;
      taxTreatment: string;
      /** Abonos de un solo uso que irán en la factura siguiente (Checkout no admite importes negativos). */
      deferredCredits: Array<{ key: string; name: string; amountCents: number }>;
    }
  | { status: "linked"; subscriptionId: number; stripeSubscriptionId: string; state: BillingState }
  | { status: "processing"; subscriptionId: number; message: string };

export interface NegotiatedBillingDeps {
  /** Interruptor `CP_CUSTOM_TERMS_BILLING_ENABLED`. */
  enabled: boolean;
  store: TermsBillingStore;
  stripeStore: Pick<StripeStore, "customerByCompany" | "linkCustomer" | "acquireLease" | "releaseLease">;
  gateway: StripeGateway;
  adapter: StripeNegotiatedGateway;
  billing: Pick<TermsBillingService, "plan" | "syncIfOpen" | "recordSent" | "reconcile" | "nextStart" | "changedSinceSync" | "sentOneOffs" | "revokeOneOffs" | "scheduledEnd" | "notePeriod" | "periodsOf">;
  termsStore: Pick<TermsStore, "get" | "log" | "list" | "events">;
  /** Suscripción interna: una vez enlazada, el reloj es el de Stripe (sus periodos y su fin siguen a los de Stripe). */
  subscriptionStore: Pick<SubscriptionStore, "get" | "mutate" | "list">;
  crmStore: Pick<CrmStore, "get" | "list">;
  /** Registro de licencias: solo para suspender, dejar en solo lectura o devolver las PROPIAS de la suscripción. */
  capabilities?: Pick<CapabilityStore, "list" | "apply">;
  /** Tras devolver las licencias, se alinean con lo contratado (aplicación restringida de `licences.ts`). */
  licences?: { ensure(subscriptionId: number, actor: string, o?: { changed?: boolean }): Promise<unknown> };
  /** ¿La cobra ya el circuito ordinario (pedido con pagos de Stripe)? Entonces nunca se toca desde aquí. */
  orderBilled?: (subscriptionId: number) => Promise<boolean>;
  /**
   * Tras el primer cobro real (Stripe ya fuera de la prueba): concluye la prueba interna al instante efectivo pactado
   * (`TermsAcceptanceService.concludeDue`). Un fallo no revierte el cobro.
   */
  afterFirstCharge?: (subscriptionId: number) => Promise<unknown>;
  /** Estado de la empresa en el registro al terminar o volver el cobro (suspended / active); sin él, solo licencias (como antes). */
  tenantAccess?: NegotiatedTenantAccess;
  /** Aviso interno a Dirección de un hecho de la contratación (solo correo; nunca lanza ni cambia estados). */
  notice?: (e: BillingNoticeEvent) => Promise<void>;
  urls: { success: string; cancel: string };
  namespace: string;
  mode: StripeMode;
  taxPolicy: StripeTaxPolicy | null;
  /** En live, el mismo control de elegibilidad fiscal que el Checkout ordinario, con los datos fiscales de la empresa. */
  fiscal?: { config: EligibilityConfig; vat?: Pick<VatVerifier, "verify"> };
  graceDays?: number;
  readOnlyDays?: number;
  now?: () => number;
}

type Company = { id: number; name: string; legalName?: string | null; taxId?: string | null; address?: string | null; postalCode?: string | null; city?: string | null; country?: string | null; billingEmail?: string | null; email?: string | null; tenantId?: string | null };

const offerHash = (plan: BillingPlan, oneOffs: Record<string, number>) => crypto.createHash("sha256").update(JSON.stringify({ c: plan.currency, i: plan.items.map((i) => [i.key, i.amountCents, i.interval]).sort(), o: Object.entries(oneOffs).sort() })).digest("hex").slice(0, 24);

/** Estado interno que corresponde a un estado de suscripción de Stripe (igual que el cobro ordinario). null: sin efecto. */
export const mapStripeStatus = (s: GwSubscription["status"]): "active" | "past_due" | "unpaid" | "canceled" | null =>
  s === "active" || s === "trialing" ? "active" : s === "past_due" ? "past_due" : s === "unpaid" || s === "paused" ? "unpaid" : s === "canceled" || s === "incomplete_expired" ? "canceled" : null;

/**
 * Una factura de Stripe frente a lo pactado: la base (sin impuestos), el impuesto, el total y lo cobrado.
 *  - Base: si se sabe cuál debía ser (`expectedSubtotal`: el primer pago ofrecido, o la cuota vigente más los importes
 *    únicos de esa factura), tiene que ser EXACTAMENTE esa → si no, `amount_mismatch`.
 *  - Impuesto (solo con la política live): con Stripe Tax el tipo lo decide Stripe según el cliente; aquí se comprueba
 *    que el resultado es el del acuerdo. Con un único tipo pactado en la factura, el impuesto tiene que ser exactamente
 *    uno de los dos que da ese tipo: redondeado una vez sobre la base (como el acuerdo: 44,63 € al 21 % son 9,37 €) o
 *    redondeado línea a línea (como puede hacerlo Stripe con varias líneas). Cualquier otro céntimo es `tax_mismatch`.
 *    Con tipos distintos en la misma factura no se puede repartir la base: debe quedar entre el del menor y el del mayor.
 *  - Total: base + impuesto, exacto → si no, `tax_mismatch`.
 *  - Cobro: lo cobrado tiene que ser el total (un saldo a favor aplicado o un cobro fuera de Stripe) → `payment_mismatch`.
 * null: no hay nada que comprobar.
 */
export function invoiceTaxCheck(
  policy: StripeTaxPolicy | null,
  ratesBp: number[],
  inv: Pick<GwInvoice, "subtotal" | "taxCents" | "lines" | "total"> & { amountPaid?: number },
  expectedSubtotal: number | null = null,
): "ok" | "amount_mismatch" | "tax_unknown" | "tax_mismatch" | "payment_mismatch" | null {
  if (expectedSubtotal !== null && inv.subtotal !== expectedSubtotal) return "amount_mismatch";
  // Una factura de total negativo (un abono mayor que la cuota) no cobra nada: lo esperado es 0, no el total
  const paid = () => (inv.amountPaid !== undefined && inv.total !== null && inv.total !== undefined && inv.amountPaid !== Math.max(inv.total, 0) ? ("payment_mismatch" as const) : ("ok" as const));
  if (policy !== LIVE_TAX_TREATMENT || !ratesBp.length) return expectedSubtotal !== null ? paid() : null;
  if (inv.taxCents === null || inv.taxCents === undefined || inv.subtotal === null) return "tax_unknown";
  if (inv.total !== null && inv.total !== undefined && inv.total !== inv.subtotal + inv.taxCents) return "tax_mismatch";
  const taxOf = (base: number, bp: number) => Math.round((base * bp) / 10_000);
  const rates = Array.from(new Set(ratesBp));
  if (rates.length === 1) {
    const whole = taxOf(inv.subtotal, rates[0]);
    const perLine = inv.lines?.length ? inv.lines.reduce((a, l) => a + taxOf(l.amount, rates[0]), 0) : whole;
    return inv.taxCents === whole || inv.taxCents === perLine ? paid() : "tax_mismatch";
  }
  const slack = Math.max(1, inv.lines?.length ?? 1);
  const bounds = rates.map((bp) => taxOf(inv.subtotal!, bp));
  return inv.taxCents >= Math.min(...bounds) - slack && inv.taxCents <= Math.max(...bounds) + slack ? paid() : "tax_mismatch";
}

export class NegotiatedBillingService {
  private now: () => number;
  private grace: number;
  private readOnly: number;
  private actor = "system:stripe";
  /** Último aviso de condiciones que terminan sin sucesor, por suscripción (como mucho uno al día). */
  private termsEndAlerted = new Map<number, number>();
  /** Tratamiento fiscal efectivo; null en live sin política decidida (no se cobra). */
  private policy: StripeTaxPolicy | null;
  constructor(private d: NegotiatedBillingDeps) {
    this.now = d.now ?? Date.now;
    this.grace = (d.graceDays ?? GRACE_DAYS) * DAY;
    this.readOnly = (d.readOnlyDays ?? READ_ONLY_DAYS) * DAY;
    this.policy = d.mode === "test" ? TEST_TAX_TREATMENT : d.taxPolicy === LIVE_TAX_TREATMENT ? LIVE_TAX_TREATMENT : null;
  }

  // ── Cerrojos ────────────────────────────────────────────────────────────────

  /** Enlace con Stripe de una suscripción: SOLO si un operador la puso a cobrar y su suscripción de Stripe sigue viva. */
  link = async (subscriptionId: number): Promise<BillingLink | null> => {
    const r = await this.d.store.bySubscription(subscriptionId);
    return r && r.stripeSubscriptionId && LINKED_STATES.includes(r.status) ? { customerId: r.stripeCustomerId, subscriptionId: r.stripeSubscriptionId, periodEnd: r.currentPeriodEnd } : null;
  };

  /**
   * Por qué terminó la suscripción de Stripe:
   *  - `wanted`: la contratación termina dentro o lo ordenó un operador → solo lectura y fin de la contratación;
   *  - `unpaid`: Stripe la canceló por IMPAGO (venía de impago o suspensión, o su última factura quedó sin cobrar) →
   *    las mismas consecuencias que cualquier fin por impago (solo lectura y fin), nunca licencias activas sin cobro;
   *  - `terms_ended`: las condiciones terminaron sin sucesor y la sincronización programó el fin → las mismas
   *    consecuencias que el fin de la contratación (solo lectura y fin): nunca licencias activas sin cobro;
   *  - `stripe_only`: alguien la canceló en Stripe con todo al corriente → solo se avisa.
   */
  private async cancelKind(row: TermsBillingRow, sub: GwSubscription, plan: BillingPlan | null, lastPaid: string | null): Promise<"wanted" | "unpaid" | "terms_ended" | "stripe_only"> {
    if (await this.endWanted(row)) return "wanted";
    if (row.status === "past_due" || row.status === "suspended") return "unpaid";
    const latest = sub.latestInvoiceId && sub.latestInvoiceId !== lastPaid ? await this.d.store.invoice(sub.latestInvoiceId) : null;
    if (latest && (latest.status === "open" || latest.status === "uncollectible")) return "unpaid";
    // El fin que programó la sincronización (en esa fecha de Stripe) es el de las condiciones, aunque el acuerdo siga vivo
    // hasta su fecha (Stripe dejó de renovar antes porque el último periodo no cabía entero)
    const ours = await this.d.billing.scheduledEnd(row.subscriptionId, sub.id);
    const at = (sub.cancelAt ?? sub.currentPeriodEnd ?? null) === null ? null : (sub.cancelAt ?? sub.currentPeriodEnd)! * 1000;
    if (ours && ours.periodEnd !== null && at === ours.periodEnd) return "terms_ended";
    // Sin condiciones hoy y sin ese fin: solo si no queda ningún acuerdo posterior. Un hueco hasta un acuerdo ya activado
    // que alguien cancela en Stripe es «solo en Stripe»
    if (!plan || (plan.termsId !== null && plan.items.length)) return "stripe_only";
    return (await this.d.billing.nextStart(row.subscriptionId)) === null ? "terms_ended" : "stripe_only";
  }

  /** ¿Termina la contratación por voluntad propia? (dentro: cancelada o con fin programado; o por orden de un operador). */
  private async endWanted(row: TermsBillingRow): Promise<boolean> {
    if (row.cancelRequestedAt !== null && row.cancelRequestedAt !== undefined) return true;
    const sub = await this.d.subscriptionStore.get(row.subscriptionId);
    return !sub || sub.status === "canceled" || sub.cancelAt !== null;
  }

  /**
   * Fecha desde la que se cobra una suscripción puesta a cobrar por adelantado (primer cargo aplazado al inicio del
   * acuerdo), mientras no haya llegado. Hasta entonces, lo que se envía a Stripe y se concilia es lo que regirá ese día.
   */
  billFrom = async (subscriptionId: number): Promise<number | null> => {
    const r = await this.d.store.bySubscription(subscriptionId);
    // Solo mientras el aplazamiento sigue vivo: ya enlazada, o pendiente con su sesión abierta y sin caducar (o ya
    // completada). Una sesión aplazada que el cliente dejó caducar no sigue desplazando el plan a esa fecha
    const alive = !!r && (LINKED_STATES.includes(r.status) || (r.status === "pending" && (r.stripeSubscriptionId !== null || r.sessionStatus === "complete" || (r.sessionStatus === "open" && (r.sessionExpiresAt ?? 0) > this.now()))));
    const at = r && alive ? (r.checkout?.firstChargeAt ?? null) : null;
    return at !== null && at > this.now() ? at : null;
  };

  /** ¿Pidió un operador de forma expresa el fin de la suscripción de Stripe? */
  cancelRequested = async (subscriptionId: number): Promise<boolean> => ((await this.d.store.bySubscription(subscriptionId))?.cancelRequestedAt ?? null) !== null;

  /** Huella de lo que ofrece una sesión de pago para un plan y una fecha de primer cargo. */
  private offerHashOf(plan: BillingPlan, at: number | null, sent: Set<string>): string {
    const charges = plan.oneOffs.filter((o) => o.due && o.amountCents > 0 && !sent.has(o.key) && (at === null || o.at <= this.now()));
    return `${offerHash(plan, Object.fromEntries(charges.map((o) => [o.key, o.amountCents])))}${at === null ? "" : `@${at}`}`.slice(0, 48);
  }

  /**
   * Las condiciones han cambiado: una sesión de pago ABIERTA que ofrece otra cosa se cierra, para que el cliente no
   * pague lo que ya no rige. Solo llama a Stripe si hay una sesión abierta de esta contratación.
   */
  invalidate = async (subscriptionId: number): Promise<void> => {
    const row = await this.d.store.bySubscription(subscriptionId);
    if (!row || row.status !== "pending" || !row.sessionId || row.sessionStatus !== "open" || row.stripeSubscriptionId || !row.checkout) return;
    const begin = await this.billingStart(subscriptionId).catch(() => null);
    if (begin && begin.plan.items.length && this.offerHashOf(begin.plan, begin.at, await this.sentBefore(row)) === row.checkout.hash) return;
    const sessionId = row.sessionId;
    const closed = await this.d.gateway.expireCheckoutSession(sessionId).catch(() => this.d.gateway.checkoutSession(sessionId));
    opsLog("info", "CommercialTerms", "billing_session_invalidated", { subscriptionId, status: closed?.status ?? null });
    if (closed?.status === "expired") await this.patch(row, { sessionStatus: "expired" }).catch(() => undefined);
  };

  /**
   * Importes únicos de la contratación ya enviados a Stripe ANTES de la oferta de esta sesión (en una suscripción de
   * Stripe anterior): al volver a poner a cobrar no se cobran ni se abonan otra vez. Los de la propia oferta no cuentan.
   */
  private async sentBefore(row: TermsBillingRow | null): Promise<Set<string>> {
    // Los de la oferta en curso aún no constan enviados (se anotan al enlazar), así que no hay nada que apartar
    return row ? this.d.billing.sentOneOffs(row.subscriptionId) : new Set<string>();
  }

  /** ¿Consta esta suscripción de Stripe como puesta a cobrar por un operador? (segundo cerrojo de la pasarela). */
  allowed = async (stripeSubscriptionId: string): Promise<boolean> => !!(await this.d.store.byStripeSubscription(stripeSubscriptionId));

  /**
   * Suscripción de Stripe TERMINADA: sus importes únicos que no llegaron a cobrarse no cuentan como cobrados.
   *  - Los PENDIENTES (sin factura) se borran del Customer: es el mismo que usa el circuito ordinario, y Stripe los
   *    dejaría para la siguiente factura del cliente.
   *  - Los que acabaron en una factura ANULADA no se cobraron.
   * Ambos dejan de constar como enviados: si la contratación se vuelve a poner a cobrar, se envían otra vez, una vez.
   * Lo que está en una factura cobrada (o abierta: se debe) sigue contando como cobrado. Devuelve cuántos retiró.
   */
  private async releaseUnbilled(row: TermsBillingRow, stripeSubscriptionId: string): Promise<number> {
    const gw = this.d.gateway;
    if (!gw.invoiceItemsOfCustomer) return 0;
    const mine = (i: { metadata: Record<string, string> }) => i.metadata[NEGOTIATED_MARK] === "1" && i.metadata.es_env === this.d.namespace && i.metadata.es_stripe_subscription === stripeSubscriptionId;
    // Los PENDIENTES se leen todos (filtro `pending` del servidor, paginado): ninguno se queda sin retirar por antiguo. Los
    // facturados, de la ventana habitual (los 500 más recientes): uno más antiguo en una factura anulada sigue contando
    // como cobrado (lo prudente: nunca se cobra dos veces)
    const pending = (await gw.invoiceItemsOfCustomer(row.stripeCustomerId, 100_000, { pending: true })).filter(mine);
    const invoiced = (await gw.invoiceItemsOfCustomer(row.stripeCustomerId)).filter((i) => mine(i) && i.invoiceId !== null);
    const ours = [...pending, ...invoiced.filter((i) => !pending.some((x) => x.id === i.id))];
    const revoked: string[] = [];
    for (const i of ours) {
      if (i.invoiceId === null) {
        if (!gw.deleteInvoiceItem) throw new NegotiatedBillingError("unavailable", "El acceso a Stripe no admite retirar importes únicos pendientes: hay que borrarlos a mano antes de volver a poner a cobrar");
        await gw.deleteInvoiceItem(i.id);
        opsLog("warn", "CommercialTerms", "billing_one_off_released", { subscriptionId: row.subscriptionId, item: i.id, amount: i.amount });
        revoked.push(i.id);
      } else if ((await gw.invoice(i.invoiceId))?.status === "void") revoked.push(i.id);
    }
    await this.d.billing.revokeOneOffs(row.subscriptionId, stripeSubscriptionId, revoked, this.actor);
    return revoked.length;
  }

  /**
   * Pasarela para `TermsBillingService`: la real, y además reconoce como ya cobrados los cargos únicos que fueron en
   * el primer pago del Checkout (allí no llevan metadato propio; constan en la oferta de la sesión, cuyo importe se
   * contrastó con la primera factura).
   */
  /** Prorrateo de dejar la suscripción con esas partidas (cambio de plan pedido por la empresa). No cambia nada. */
  async previewItemsChange(subscriptionId: number, currency: string, items: NegotiatedItem[]) {
    const { adapter, link } = await this.changeTarget(subscriptionId);
    return adapter.previewItems({ subscriptionId: link.subscriptionId, currency, items });
  }

  /**
   * Cambio de plan inmediato: PRIMERO se cobra (o abona) el prorrateo en Stripe y solo entonces `commit` cambia las
   * condiciones internas. Si el cobro falla no cambia nada; si falla `commit`, Stripe vuelve a las partidas anteriores
   * con el prorrateo inverso. Todo con el arrendamiento de la contratación: ni webhooks ni conciliación se cruzan.
   */
  async chargeItemsChange(subscriptionId: number, currency: string, items: NegotiatedItem[], previous: NegotiatedItem[], key: string, commit: () => Promise<void>): Promise<void> {
    await this.withLease(
      subscriptionId,
      async () => {
        const { adapter, link } = await this.changeTarget(subscriptionId);
        const metadata = { es_subscription: String(subscriptionId) };
        await adapter.chargeItems({ subscriptionId: link.subscriptionId, currency, items, metadata }, `ct:s${subscriptionId}:plan:${key}`);
        try {
          await commit();
        } catch (e) {
          opsLog("error", "CommercialTerms", "plan_change_commit_failed", { subscriptionId });
          recordFailure("stripe.negotiated_invoice_mismatch");
          await adapter.chargeItems({ subscriptionId: link.subscriptionId, currency, items: previous, metadata }, `ct:s${subscriptionId}:plan:${key}:undo`).catch(() => opsLog("error", "CommercialTerms", "plan_change_undo_failed", { subscriptionId }));
          throw e;
        }
        await this.d.billing.syncIfOpen(subscriptionId, this.actor, { locked: true });
      },
      () => new NegotiatedBillingError("conflict", "Tu suscripción se está procesando ahora mismo: inténtalo de nuevo en un minuto"),
    );
  }

  private async changeTarget(subscriptionId: number) {
    const adapter = this.d.adapter as NegotiatedBillingGateway & Partial<Pick<StripeNegotiatedGateway, "chargeItems" | "previewItems">>;
    const link = await this.link(subscriptionId);
    if (!this.d.enabled || !link || !adapter.chargeItems || !adapter.previewItems) throw new NegotiatedBillingError("unavailable", "El cambio en línea no está disponible para tu suscripción: escríbenos");
    return { adapter: adapter as NegotiatedBillingGateway & Pick<StripeNegotiatedGateway, "chargeItems" | "previewItems">, link };
  }

  gatewayFor(): NegotiatedBillingGateway {
    const a = this.d.adapter;
    return {
      applyItems: (i, k) => a.applyItems(i, k),
      addOneOff: (i, k) => a.addOneOff(i, k),
      current: (id) => a.current(id),
      setCancelAtPeriodEnd: (id, c, k) => a.setCancelAtPeriodEnd(id, c, k),
      setPaused: (id, p, k, r) => a.setPaused(id, p, k, r),
      setCancelAt: (id, at, k) => a.setCancelAt(id, at, k),
      findOneOff: async (id, key) => {
        const hit = await a.findOneOff(id, key);
        // Solo se vuelve a enviar lo que anuló la PAUSA (renovación anulada mientras el cobro estaba en pausa, anotada al
        // registrarla); una factura anulada por un operador perdona el cargo y no se repite
        if (hit?.voided) return hit.voidedInvoiceId && (await this.d.store.invoice(hit.voidedInvoiceId))?.taxCheck === PAUSED_VOID ? hit : { ref: hit.ref, amountCents: 0, forgiven: true };
        if (hit) return hit;
        const row = await this.d.store.byStripeSubscription(id);
        const cents = row?.checkout?.oneOffs[key];
        return row && row.linkedAt !== null && cents !== undefined ? { ref: `checkout:${row.sessionId ?? row.id}`, amountCents: cents } : null;
      },
    };
  }

  /** Una sincronización a la vez por suscripción, con el mismo arrendamiento que los webhooks (`TermsBillingService`). */
  serialize = <T>(subscriptionId: number, fn: () => Promise<T>): Promise<T> => this.withLease(subscriptionId, fn, () => new SyncBusy());

  private async withLease<T>(subscriptionId: number, fn: () => Promise<T>, busy: () => Error): Promise<T> {
    const lease = `terms-billing:${subscriptionId}`;
    const until = this.now() + 2 * 60_000;
    if (!(await this.d.stripeStore.acquireLease(lease, until, this.now()))) throw busy();
    try {
      return await fn();
    } finally {
      await this.d.stripeStore.releaseLease(lease, until);
    }
  }

  private async patch(row: TermsBillingRow, patch: TermsBillingPatch): Promise<TermsBillingRow> {
    return this.d.store.patch(row.id, patch, row.version, this.now());
  }

  /** Aviso interno: un fallo del correo jamás frena el procesamiento financiero. */
  private async notify(e: BillingNoticeEvent): Promise<void> {
    if (!this.d.notice) return;
    await this.d.notice(e).catch((err) => opsLog("warn", "CommercialTerms", "billing_notice_failed", { kind: e.kind, error: err instanceof Error ? err.name : "error" }));
  }

  private async history(termsId: number | null, kind: string, reason: string, after: unknown, actor: string) {
    if (termsId === null) return;
    await this.d.termsStore.log(termsId, { kind, actor, reason: reason.slice(0, 500), before: null, after, effectiveAt: null, acceptanceStatus: null, syncResult: null, economic: null }, this.now()).catch(() => undefined);
  }

  // ── Puesta en cobro (acción expresa de un operador) ─────────────────────────

  /** Qué impide poner a cobrar la suscripción (vacío: se puede). No llama a Stripe. */
  private async blockers(subscriptionId: number, plan: BillingPlan, at: number | null = null): Promise<string[]> {
    const out: string[] = [];
    const sub = await this.d.subscriptionStore.get(subscriptionId);
    if (!sub) return ["Suscripción no encontrada"];
    // Una suscripción EN PRUEBA sí puede autorizar ya su método de pago cuando el acuerdo aceptado empieza justo al
    // terminar la prueba (el primer cargo se aplaza a ese instante exacto: la prueba se respeta entera)
    const startsAtTrialEnd = sub.status === "trialing" && at !== null && sub.trialEnd !== null && at >= sub.trialEnd;
    if (sub.status !== "active" && !startsAtTrialEnd) out.push(sub.status === "trialing" ? "La suscripción está en periodo de prueba" : "La suscripción está cancelada");
    if (sub.cancelAt != null) out.push("La suscripción tiene su cancelación programada");
    if (plan.termsId === null || !plan.items.length) out.push("La suscripción no tiene condiciones personalizadas vigentes con cuotas recurrentes");
    else if (plan.recurringNetCents <= 0) out.push("La cuota recurrente total es 0: una contratación gratuita no se pone a cobrar en Stripe");
    else {
      // Estado EFECTIVO en la fecha desde la que se cobra: un acuerdo activado con inicio futuro consta «programado» y
      // nadie reescribe ese valor al llegar su fecha
      const t = await this.d.termsStore.get(plan.termsId);
      if (!t || effectiveStatus(t, at ?? this.now()) !== "active") out.push("Las condiciones personalizadas no están activas (aceptadas y en vigor)");
      // Plan Core sin plataforma todavía: el alta tras el pago necesita un contacto activo con correo (será su administrador).
      // Sin él se cobraría algo que no puede terminar en una empresa activa: se avisa antes de abrir el pago.
      else if (!sub.tenantId && t.lines.some((l) => l.kind === "catalog" && l.chargeClass === "recurring" && l.catalog?.family === "core_plan")) {
        const company = (await this.d.crmStore.get("companies", sub.companyId)) as { tenantId?: string | null } | null;
        if (company && !company.tenantId) {
          const contacts = (await this.d.crmStore.list("contacts", { companyId: sub.companyId })) as Array<{ email?: string | null; status?: string | null }>;
          if (!contacts.some((c) => c.status !== "inactive" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email ?? "").trim()))) {
            out.push("La empresa necesita un contacto activo con correo válido (será el administrador de la plataforma) antes de abrir el pago: añádelo en la ficha de la empresa");
          }
        }
      }
    }
    if (this.d.orderBilled && (await this.d.orderBilled(subscriptionId))) out.push("La suscripción ya se cobra en Stripe por el circuito ordinario (pedido): no admite el cobro de condiciones personalizadas");
    if (!this.policy) out.push("Política fiscal pendiente: en modo live no se cobra hasta decidir el tratamiento fiscal (CP_STRIPE_TAX_POLICY)");
    return out;
  }

  /**
   * Desde cuándo se cobra y qué. Con condiciones ya en vigor: desde que el cliente pague (`at` null). Con un acuerdo
   * activado que empieza en una fecha futura: el cliente autoriza ya su método de pago y el primer cargo es ESE día,
   * por el primer periodo completo (`at` = inicio). Stripe exige al menos 48 h de margen: con menos, hay que esperar.
   */
  private async billingStart(subscriptionId: number, settle = false): Promise<{ plan: BillingPlan; at: number | null }> {
    const now = this.now();
    // Suscripción EN PRUEBA con un acuerdo aceptado (en vigor o programado) que incluye el plan Core: la prueba se respeta entera.
    // El cliente autoriza ya su método de pago y el primer cargo es el FIN DE LA PRUEBA (jamás antes, aunque el acuerdo ya rija)
    const trial = await this.d.subscriptionStore.get(subscriptionId);
    if (trial?.status === "trialing" && trial.trialEnd !== null && trial.trialEnd > now) {
      const atEnd = await this.d.billing.plan(subscriptionId, { settle, at: trial.trialEnd });
      const t = atEnd.termsId !== null ? await this.d.termsStore.get(atEnd.termsId) : null;
      if (t && atEnd.items.length && t.acceptanceStatus === "accepted" && t.lines.some((l) => l.kind === "catalog" && l.chargeClass === "recurring" && l.catalog?.family === "core_plan")) {
        if (trial.trialEnd - now < AHEAD_MIN_MS) throw new NegotiatedBillingError("invalid_state", `La prueba termina el ${new Date(trial.trialEnd).toISOString().slice(0, 16).replace("T", " ")} UTC, en menos de 48 horas: Stripe no admite aplazar el primer cargo con tan poco margen. Ponla a cobrar a partir de esa fecha`);
        return { plan: atEnd, at: trial.trialEnd };
      }
    }
    const today = await this.d.billing.plan(subscriptionId, { settle, at: now });
    if (today.termsId !== null && today.items.length) return { plan: today, at: null };
    const next = await this.d.billing.nextStart(subscriptionId);
    if (next === null) return { plan: today, at: null };
    if (next - now < AHEAD_MIN_MS) throw new NegotiatedBillingError("invalid_state", `Las condiciones empiezan el ${new Date(next).toISOString().slice(0, 16).replace("T", " ")} UTC, en menos de 48 horas: Stripe no admite aplazar el primer cargo con tan poco margen. Ponla a cobrar a partir de esa fecha`);
    return { plan: await this.d.billing.plan(subscriptionId, { at: next }), at: next };
  }

  /**
   * Pone a cobrar la suscripción: abre (o reutiliza) su sesión de Checkout con las partidas pactadas. Idempotente: con
   * la suscripción ya enlazada devuelve el enlace; con una sesión viva que ofrece lo mismo, esa sesión.
   */
  async start(subscriptionId: number, actor: string): Promise<StartResult> {
    if (!this.d.enabled) throw new NegotiatedBillingError("disabled", "El cobro en Stripe de condiciones personalizadas está apagado (CP_CUSTOM_TERMS_BILLING_ENABLED): la suscripción sigue en simulación de facturación");
    const sub = await this.d.subscriptionStore.get(subscriptionId);
    if (!sub) throw new NegotiatedBillingError("not_found", "Suscripción no encontrada");
    return this.withLease(subscriptionId, () => this.startLocked(subscriptionId, sub.companyId, actor), () => new NegotiatedBillingError("conflict", "Ya se está poniendo a cobrar esta suscripción: inténtalo de nuevo en unos segundos"));
  }

  private async startLocked(subscriptionId: number, companyId: number, actor: string): Promise<StartResult> {
    let row = await this.d.store.bySubscription(subscriptionId);
    // Ya enlazada: nunca una segunda suscripción de Stripe
    if (row?.status === "canceled") {
      // Terminó en Stripe. Si la contratación sigue viva dentro (nadie la terminó: el fin fue solo en Stripe), se puede
      // volver a poner a cobrar con una suscripción de Stripe nueva; si terminó también dentro, no
      const sub = await this.d.subscriptionStore.get(subscriptionId);
      if (!sub || sub.status !== "active" || sub.cancelAt !== null) throw new NegotiatedBillingError("invalid_state", "El cobro en Stripe de esta suscripción ya terminó: requiere una contratación nueva");
    }
    if (row?.stripeSubscriptionId && row.status !== "abandoned" && row.status !== "canceled") {
      if (row.status === "pending") return { status: "processing", subscriptionId, message: "El cliente ya completó la página de pago: falta la confirmación del cobro por Stripe" };
      return { status: "linked", subscriptionId, stripeSubscriptionId: row.stripeSubscriptionId, state: row.status };
    }
    const { plan, at } = await this.billingStart(subscriptionId, true);
    const blockers = await this.blockers(subscriptionId, plan, at);
    if (blockers.length) throw new NegotiatedBillingError("invalid_state", blockers.join(". "));
    // Reinicio: lo que se envió a la suscripción de Stripe anterior y no llegó a cobrarse se retira y cuenta como NO
    // enviado (se hace ya al terminar; aquí se repite por si aquello falló, antes de decidir qué va en el primer pago)
    if (row?.status === "canceled" && row.stripeSubscriptionId) await this.releaseUnbilled(row, row.stripeSubscriptionId);
    // Lo ya cobrado o abonado en una suscripción de Stripe anterior de esta contratación no se repite
    const sent = await this.d.billing.sentOneOffs(subscriptionId);
    // Reinicio tras un fin solo en Stripe: la fila se reabre DESPUÉS de comprobar que se puede (si no, sigue terminada)
    if (row?.status === "canceled") row = await this.patch(row, { status: "abandoned", cancelRequestedAt: null, cancelAt: null, readOnlyUntil: null });
    const policy = this.policy!;
    // Partidas: forma válida y Product de Stripe de cada una (el catálogo enlazado; nunca se crea nada en él)
    let products: Map<string, string>;
    try {
      StripeNegotiatedGateway.check(plan.items);
      products = await this.d.adapter.productsFor(plan.items);
    } catch (e) {
      if (e instanceof NegotiatedGatewayError) throw new NegotiatedBillingError("unavailable", e.message);
      throw e;
    }
    // Cargos únicos ya vencidos: van en el primer pago. Los abonos (importe negativo) no caben en Checkout: a la factura siguiente
    // Con el primer cargo aplazado al inicio del acuerdo, las CUOTAS no se cobran hasta ese día, pero los cargos únicos
    // debidos ya (los que el documento dice que se facturan al aceptar) se cobran al pagar la sesión: Stripe los factura
    // al crear la suscripción aunque tenga `trial_end`. Los de fechas posteriores y los abonos se envían al enlazar como
    // importes únicos y van, con la primera cuota, en la factura de ese día
    const due = plan.oneOffs.filter((o) => o.due && !sent.has(o.key));
    const charges = due.filter((o) => o.amountCents > 0 && (at === null || o.at <= this.now()));
    const credits = at === null ? due.filter((o) => o.amountCents < 0) : [];
    // Los cargos únicos van sobre el Product genérico (no se crea un Product por cargo)
    const chargeProduct = charges.length ? await this.d.adapter.customServiceProduct().catch((e) => Promise.reject(e instanceof NegotiatedGatewayError ? new NegotiatedBillingError("unavailable", e.message) : e)) : null;
    const oneOffs = Object.fromEntries(charges.map((o) => [o.key, o.amountCents]));
    // Primer cargo de cuota: al pagar (con los cargos únicos) o, aplazado, el día del inicio (sin los ya cobrados al pagar)
    const firstChargeCents = plan.recurringNetCents + (at === null ? charges : due.filter((o) => !charges.includes(o))).reduce((a, o) => a + o.amountCents, 0);
    const offer: CheckoutOffer = { hash: this.offerHashOf(plan, at, sent), termsId: plan.termsId!, currency: plan.currency.toUpperCase(), recurringCents: plan.recurringNetCents, firstChargeCents, firstChargeAt: at, oneOffs, deferredCredits: credits.map((o) => o.key), taxTreatment: policy };
    const view = (s: GwCheckoutSession, reused: boolean): StartResult => ({ status: "pending", subscriptionId, sessionId: s.id, url: s.url, expiresAt: s.expiresAt * 1000, reused, currency: offer.currency, recurringCents: offer.recurringCents, firstChargeCents: offer.firstChargeCents, firstChargeAt: at, taxTreatment: policy, deferredCredits: credits.map((o) => ({ key: o.key, name: o.name, amountCents: o.amountCents })) });

    const company = (await this.d.crmStore.get("companies", companyId)) as Company | null;
    if (!company) throw new NegotiatedBillingError("not_found", "Empresa no encontrada");
    const buyer = await this.eligible(company);
    const customerId = row?.stripeCustomerId ?? (await this.ensureCustomer(company, buyer));
    if (!row) row = (await this.d.store.create({ subscriptionId, companyId, stripeCustomerId: customerId, startedBy: actor, now: this.now() })).row;
    if (row.stripeCustomerId !== customerId) throw new NegotiatedBillingError("conflict", "El cliente de Stripe de la empresa no es el del registro de cobro: requiere revisión");
    const now = this.now();

    // Sesión viva: se reutiliza si ofrece exactamente lo mismo; si no, se cierra antes de abrir otra
    if (row.sessionId && row.status !== "abandoned") {
      const s = await this.d.gateway.checkoutSession(row.sessionId);
      if (s && s.status === "open" && s.expiresAt * 1000 > now + REUSE_MARGIN_MS && row.checkout?.hash === offer.hash) return view(s, true);
      const closed = s && s.status === "open" ? await this.d.gateway.expireCheckoutSession(s.id).catch(async () => (await this.d.gateway.checkoutSession(s.id)) ?? s) : s;
      if (closed?.status === "complete") {
        const adopted = await this.adopt(row, closed);
        if (adopted) return adopted;
        row = (await this.d.store.bySubscription(subscriptionId)) ?? row;
      } else if (closed?.status === "open") throw new NegotiatedBillingError("unavailable", "No se pudo cerrar la sesión de pago anterior en Stripe: inténtalo de nuevo");
      else row = await this.patch(row, { sessionStatus: "expired" });
    }
    // Sesiones de ESTA suscripción que existen en Stripe y no constan aquí (caída entre crearlas y guardarlas): una
    // pagada se adopta; una abierta se cierra. Así nunca quedan dos sesiones vivas
    for (const s of await this.d.gateway.sessionsOfCustomer(customerId)) {
      if (s.metadata.es_terms_subscription !== String(subscriptionId) || s.metadata.es_env !== this.d.namespace || s.metadata[NEGOTIATED_MARK] !== "1" || s.id === row.sessionId) continue;
      if (s.status === "expired") continue;
      const closed = s.status === "open" ? await this.d.gateway.expireCheckoutSession(s.id).catch(async () => (await this.d.gateway.checkoutSession(s.id)) ?? s) : s;
      if (s.status === "open") opsLog("warn", "CommercialTerms", "billing_orphan_session", { subscriptionId, status: closed.status });
      if (closed.status === "complete") {
        const adopted = await this.adopt(row, closed);
        if (adopted) return adopted;
        row = (await this.d.store.bySubscription(subscriptionId)) ?? row;
      }
      if (closed.status === "open") throw new NegotiatedBillingError("unavailable", "Hay una sesión de pago abierta en Stripe que no se pudo cerrar: inténtalo de nuevo");
    }
    if (!this.d.gateway.createNegotiatedCheckoutSession) throw new NegotiatedBillingError("unavailable", "El acceso a Stripe no admite el Checkout de condiciones personalizadas");

    const metadata: Record<string, string> = { [NEGOTIATED_MARK]: "1", es_terms_subscription: String(subscriptionId), es_terms: String(plan.termsId), es_company_id: String(companyId), es_env: this.d.namespace, es_tax_treatment: policy, ...(company.tenantId ? { es_tenant_id: company.tenantId } : {}) };
    const lines = [
      ...plan.items.map((i) => ({ productId: products.get(i.key)!, unitAmount: i.amountCents, currency: offer.currency, interval: i.interval })),
      ...charges.map((o) => ({ productId: chargeProduct!, unitAmount: o.amountCents, currency: offer.currency, interval: null })),
    ];
    let session: GwCheckoutSession | null = null;
    for (let attempt = 0; attempt < MAX_KEY_ATTEMPTS && !session; attempt++) {
      // El número de intento se guarda ANTES de crear: tras una caída, la sesión huérfana se encuentra por sus metadatos
      row = await this.patch(row, { sessionSeq: row.sessionSeq + 1, sessionId: null, sessionStatus: null, sessionExpiresAt: null, checkout: offer, status: "pending", stripeSubscriptionId: null });
      try {
        const s = await this.d.gateway.createNegotiatedCheckoutSession(
          {
            customerId,
            lines,
            clientReferenceId: `es-terms-${subscriptionId}`,
            metadata,
            successUrl: `${this.d.urls.success}?session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: this.d.urls.cancel,
            expiresAt: Math.floor((now + SESSION_TTL_MS) / 1000),
            integrationIdentifier: INTEGRATION_IDENTIFIER,
            notice: policy === LIVE_TAX_TREATMENT ? LIVE_TAX_NOTICE : TEST_TAX_NOTICE,
            ...(policy === LIVE_TAX_TREATMENT ? { automaticTax: true } : {}),
            // Antes del inicio del acuerdo: el cliente autoriza su método de pago y el primer cargo es ESE día (periodo completo)
            ...(at !== null ? { trialEnd: Math.ceil(at / 1000) } : {}),
          },
          `es-${this.d.namespace}-terms-checkout-${subscriptionId}-${row.sessionSeq}`,
        );
        if (s.status === "open" && s.expiresAt * 1000 > now + REUSE_MARGIN_MS) session = s;
        else if (s.status === "complete") {
          // Stripe repitió la respuesta de un intento anterior ya pagado: se adopta en lugar de abrir otra
          const adopted = await this.adopt(row, (await this.d.gateway.checkoutSession(s.id)) ?? s);
          if (adopted) return adopted;
          row = (await this.d.store.bySubscription(subscriptionId)) ?? row;
        }
      } catch (e) {
        // Clave ya usada con otros parámetros (un intento anterior que no llegó a registrarse): se usa la siguiente
        if (!(e instanceof StripeGatewayError && e.code === "idempotency_error")) throw e;
        opsLog("warn", "CommercialTerms", "billing_idempotency_key_skipped", { subscriptionId, attempt: row.sessionSeq });
      }
    }
    if (!session) throw new NegotiatedBillingError("unavailable", "Stripe no devolvió una sesión de pago utilizable: inténtalo de nuevo");
    row = await this.patch(row, { sessionId: session.id, sessionStatus: "open", sessionExpiresAt: session.expiresAt * 1000 });
    opsLog("info", "CommercialTerms", "billing_started", { subscriptionId, sessionId: session.id, actor });
    await this.history(plan.termsId, "billing_started", "Puesta en cobro en Stripe: sesión de pago creada para el cliente", { subscriptionId, sessionId: session.id, recurringCents: offer.recurringCents, firstChargeCents: offer.firstChargeCents, deferredCredits: offer.deferredCredits, taxTreatment: policy }, actor);
    return view(session, false);
  }

  /**
   * La sesión ya está completada: se enlaza su suscripción (lo mismo que hará el webhook). null si esa suscripción ya
   * murió sin cobrarse (el cliente no llegó a pagar): la sesión no vale y se puede abrir otra.
   */
  private async adopt(row: TermsBillingRow, s: GwCheckoutSession): Promise<StartResult | null> {
    const sub = s.subscriptionId ? await this.d.gateway.subscription(s.subscriptionId) : null;
    if (sub && mapStripeStatus(sub.status) === "canceled" && row.stripeSubscriptionId !== sub.id) return null;
    if (sub && row.status === "abandoned" && row.stripeSubscriptionId === sub.id) return null;
    if (row.sessionId !== s.id || row.sessionStatus !== "complete") row = await this.patch(row, { sessionId: s.id, sessionStatus: "complete" });
    if (sub) await this.applyLocked(row, sub);
    const fresh = (await this.d.store.bySubscription(row.subscriptionId)) ?? row;
    if (fresh.status === "abandoned") return null;
    return fresh.stripeSubscriptionId && LINKED_STATES.includes(fresh.status)
      ? { status: "linked", subscriptionId: row.subscriptionId, stripeSubscriptionId: fresh.stripeSubscriptionId, state: fresh.status }
      : { status: "processing", subscriptionId: row.subscriptionId, message: "El cliente ya completó la página de pago: falta la confirmación del cobro por Stripe" };
  }

  /** En live, el control de elegibilidad fiscal del Checkout ordinario con los datos fiscales de la empresa (B2B). */
  private async eligible(company: Company) {
    const country = (company.country ?? "").trim().toUpperCase();
    const buyer = { type: "business" as const, country, postalCode: company.postalCode ?? null, taxId: company.taxId ?? null, address: company.address?.trim() && company.city?.trim() ? { line1: company.address.trim(), city: company.city.trim() } : null };
    if (this.d.mode !== "live") return buyer;
    const cfg = this.d.fiscal?.config;
    if (!cfg) throw new NegotiatedBillingError("unavailable", "Falta la configuración fiscal aprobada del entorno (escenarios y tratamiento del impuesto): no se abre el pago");
    const scenario = checkEligibility({ type: "business", country, postalCode: buyer.postalCode, taxId: buyer.taxId, hasAddress: !!buyer.address }, cfg, { requireAddress: true }).scenario;
    const vat = scenario && needsVies(cfg.taxExpectations.get(scenario)) && buyer.taxId && this.d.fiscal?.vat ? await this.d.fiscal.vat.verify(country, buyer.taxId, {}) : null;
    const r = checkEligibility({ type: "business", country, postalCode: buyer.postalCode, taxId: buyer.taxId, hasAddress: !!buyer.address, vat: vat?.status }, cfg, { requireAddress: true });
    if (!r.eligible) {
      opsLog("warn", "CommercialTerms", "billing_not_eligible", { companyId: company.id, reasons: r.reasons });
      throw new NegotiatedBillingError("unavailable", eligibilityMessage(r.scenario ?? "desconocido", r.reasons));
    }
    return buyer;
  }

  /** El Customer de Stripe de la empresa: el que ya tenga (`stripe_customers`); solo si no tiene, se crea. Nunca un segundo. */
  private async ensureCustomer(company: Company, buyer: { country: string; postalCode: string | null; taxId: string | null; address: { line1: string; city: string } | null }): Promise<string> {
    const cur = await this.d.stripeStore.customerByCompany(company.id);
    if (cur) {
      const c = await this.d.gateway.customer(cur.stripeCustomerId);
      if (!c || c.deleted) throw new NegotiatedBillingError("conflict", "El cliente de Stripe de esta empresa ya no existe: requiere revisión");
      return cur.stripeCustomerId;
    }
    const contacts = (await this.d.crmStore.list("contacts", { companyId: company.id })) as Array<{ email?: string | null; status?: string; isPrimary?: boolean }>;
    const active = contacts.filter((c) => c.status !== "inactive" && c.email);
    const email = company.billingEmail ?? (active.find((c) => c.isPrimary) ?? active[0])?.email ?? company.email ?? null;
    const taxId = this.d.mode === "live" && /^[A-Z]{2}$/.test(buyer.country) ? spanishTaxIdOf({ type: "business", country: buyer.country, taxId: buyer.taxId }) : null;
    // La MISMA clave que el Checkout ordinario: dos altas simultáneas de la empresa reciben el mismo Customer
    const key = `es-${this.d.namespace}-customer-${company.id}-${crypto.createHash("sha256").update(`${this.d.namespace}:${company.id}`).digest("hex").slice(0, 8)}`;
    const created = await this.d.gateway.createCustomer(
      {
        name: company.legalName?.trim() || company.name,
        email,
        metadata: { es_company_id: String(company.id), es_env: this.d.namespace, ...(company.tenantId ? { es_tenant_id: company.tenantId } : {}), es_buyer_type: "business" },
        ...(/^[A-Z]{2}$/.test(buyer.country) ? { address: { country: buyer.country, postalCode: buyer.postalCode, ...(buyer.address ?? {}) } } : {}),
        ...(taxId ? { taxIds: [taxId] } : {}),
      },
      key,
    );
    const { link } = await this.d.stripeStore.linkCustomer({ companyId: company.id, tenantId: company.tenantId ?? null, stripeCustomerId: created.id, now: this.now() });
    return link.stripeCustomerId;
  }

  // ── Webhooks y conciliación ─────────────────────────────────────────────────

  /** Evento de una sesión de Checkout. null: la sesión no es de condiciones personalizadas (sin llamar a Stripe). */
  async handleSession(sessionId: string): Promise<string | null> {
    const row = await this.d.store.bySession(sessionId);
    if (!row) return null;
    const s = await this.d.gateway.checkoutSession(sessionId);
    if (!s) return "La sesión no existe en Stripe";
    if (s.metadata.es_terms_subscription !== String(row.subscriptionId) || s.metadata.es_env !== this.d.namespace || s.customerId !== row.stripeCustomerId) throw new StripeMismatchError("La sesión de Checkout no corresponde a su contratación negociada");
    const status = s.status === "complete" ? "complete" : s.status === "expired" ? "expired" : "open";
    if (status === "complete" && s.subscriptionId) {
      const sub = await this.d.gateway.subscription(s.subscriptionId);
      if (sub) return this.handleSubscription(sub);
    }
    if (row.sessionStatus !== status) await this.patch(row, { sessionStatus: status }).catch((e) => (e instanceof BillingStoreConflict ? undefined : Promise.reject(e)));
    return `Sesión ${status}`;
  }

  /** Núcleo: aplica el estado ACTUAL de la suscripción de Stripe (ya releída) a la contratación negociada. */
  async handleSubscription(sub: GwSubscription, hint?: GwInvoice | null): Promise<string> {
    const subscriptionId = Number(sub.metadata.es_terms_subscription);
    if (!Number.isInteger(subscriptionId) || subscriptionId <= 0) throw new StripeMismatchError("Suscripción negociada sin contratación");
    const row = (await this.d.store.byStripeSubscription(sub.id)) ?? (await this.d.store.bySubscription(subscriptionId));
    // Sin que un operador la pusiera a cobrar no hay nada que aplicar: se avisa y no se toca nada
    if (!row || row.subscriptionId !== subscriptionId) throw new StripeMismatchError("Suscripción de Stripe marcada como negociada sin registro de puesta en cobro");
    if (sub.customerId !== row.stripeCustomerId || sub.metadata.es_company_id !== String(row.companyId)) throw new StripeMismatchError("El cliente de Stripe no es el de la contratación negociada");
    return this.withLease(
      subscriptionId,
      async () => {
        // `sub` se leyó antes del bloqueo y otro proceso puede haber aplicado algo posterior: se aplica lo de AHORA
        const fresh = await this.d.gateway.subscription(sub.id);
        if (!fresh) return "La suscripción no existe en Stripe";
        const inv = hint && hint.status !== "paid" ? await this.d.gateway.invoice(hint.id) : hint;
        return this.applyLocked((await this.d.store.bySubscription(subscriptionId)) ?? row, fresh, inv ?? undefined);
      },
      () => new Error("La contratación se está procesando: se reintenta"),
    );
  }

  private async applyLocked(row: TermsBillingRow, sub: GwSubscription, hint?: GwInvoice): Promise<string> {
    const mapped = mapStripeStatus(sub.status);
    // Otra suscripción de Stripe para la misma contratación: nunca se enlaza una segunda
    if (row.stripeSubscriptionId && row.stripeSubscriptionId !== sub.id && row.status !== "abandoned") {
      if (mapped === "canceled") return "Otra suscripción de Stripe de la misma contratación, ya terminada: sin cambios";
      opsLog("error", "CommercialTerms", "billing_duplicate_subscription", { subscriptionId: row.subscriptionId, linked: row.stripeSubscriptionId, other: sub.id });
      recordFailure("stripe.negotiated_duplicate");
      return "Segunda suscripción de Stripe para una contratación ya enlazada: no se enlaza (requiere revisión)";
    }
    const now = this.now();
    const first = row.stripeSubscriptionId !== sub.id;
    // Una suscripción ya muerta que no es la del intento en curso (p. ej. un evento atrasado de un intento anterior
    // abandonado) no cambia nada: nunca pisa una sesión de pago que sigue viva
    if (first && mapped === "canceled") return "Suscripción de Stripe ya terminada de un intento anterior: sin cambios";
    if (row.status === "pending" && mapped === "canceled") {
      // El cliente no llegó a pagar y Stripe la dio por caducada: se puede volver a poner a cobrar
      await this.patch(row, { status: "abandoned", stripeStatus: sub.status, syncedAt: now });
      return "El primer pago no se completó: contratación sin cobro (se puede volver a iniciar)";
    }
    // Primera vez que se ve esta suscripción y la fila tiene OTRA sesión: si esa sesión ya creó otra suscripción, esta
    // sobra (no se enlaza y se avisa); si sigue abierta, se cierra para que no se pague una segunda vez
    if (first && row.sessionId && mapped !== null) {
      const s = await this.d.gateway.checkoutSession(row.sessionId);
      if (s?.subscriptionId && s.subscriptionId !== sub.id) {
        opsLog("error", "CommercialTerms", "billing_duplicate_subscription", { subscriptionId: row.subscriptionId, linked: s.subscriptionId, other: sub.id });
        recordFailure("stripe.negotiated_duplicate");
        return "Suscripción de Stripe de otra sesión de pago de la misma contratación: no se enlaza (requiere revisión)";
      }
      if (s?.status === "open") await this.d.gateway.expireCheckoutSession(s.id).catch(() => undefined);
    }
    const plan = await this.d.billing.plan(row.subscriptionId).catch(() => null);
    const paid = await this.recordInvoices(row, sub, plan, hint);
    // Última factura PAGADA: la última de la suscripción si está pagada; si no, la que ya constaba (un evento atrasado
    // de una factura anterior nunca la hace retroceder)
    const lastPaid = paid && paid.invoiceId === sub.latestInvoiceId ? paid.invoiceId : (row.lastPaidInvoiceId ?? paid?.invoiceId ?? null);
    const cancelAt = sub.cancelAt ?? (sub.cancelAtPeriodEnd ? sub.currentPeriodEnd : null);
    const base: TermsBillingPatch = { stripeSubscriptionId: sub.id, stripeStatus: sub.status, currentPeriodEnd: sub.currentPeriodEnd === null ? null : sub.currentPeriodEnd * 1000, cancelAt: cancelAt === null ? null : cancelAt * 1000, lastPaidInvoiceId: lastPaid, syncedAt: now, ...(first ? { sessionStatus: "complete" as const } : {}) };
    // Un cobro de un periodo nuevo levanta la retención de un cobro revertido anterior
    let held = row.heldInvoiceId;
    if (held && lastPaid && held !== lastPaid) held = null;
    base.heldInvoiceId = held;

    // Primer pago que falla sin haberse cobrado nada (un método de pago asíncrono rechazado días después): la
    // contratación no queda «pendiente» para siempre; vuelve a poder iniciarse y se avisa (la suscripción de Stripe
    // sigue viva hasta que Stripe la dé por caducada o alguien la cancele)
    if (row.status === "pending" && !lastPaid && (mapped === "past_due" || mapped === "unpaid")) {
      await this.patch(row, { status: "abandoned", stripeSubscriptionId: sub.id, stripeStatus: sub.status, syncedAt: now });
      opsLog("warn", "CommercialTerms", "billing_first_payment_failed", { subscriptionId: row.subscriptionId, stripeStatus: sub.status });
      recordFailure("stripe.negotiated_first_payment_failed");
      return "El primer pago falló sin cobrarse nada: contratación sin cobro (se puede volver a iniciar)";
    }
    const prev = row.status;
    let next: BillingState = prev;
    const changes: TermsBillingPatch = {};
    const live = (cancelAt !== null ? "cancel_scheduled" : "active") as BillingState;
    if (prev === "pending" || prev === "abandoned") {
      // Hasta el primer cobro verificado no se da por iniciada
      if (mapped === "active" && lastPaid) next = live;
      else if ((mapped === "past_due" || mapped === "unpaid") && lastPaid) next = "past_due";
      if (next !== prev) changes.linkedAt = now;
    }
    if (next !== "pending" && next !== "abandoned") {
      if (mapped === "canceled") next = "canceled";
      else if (held && held === lastPaid) next = "suspended";
      else if (mapped === "active") next = live;
      else if (mapped === "unpaid") next = "suspended";
      else if (mapped === "past_due") next = prev === "suspended" ? "suspended" : prev === "past_due" && row.graceEndsAt !== null && now >= row.graceEndsAt ? "suspended" : "past_due";
    }
    if (next === "past_due" && prev !== "past_due") changes.graceEndsAt = now + this.grace;
    if (next === "active" || next === "cancel_scheduled" || next === "canceled") changes.graceEndsAt = null;

    // Licencias: solo las PROPIAS de la suscripción, y solo por el estado de pago
    const reference = `suscripción #${row.subscriptionId}`;
    const kind = next === "canceled" && prev !== "canceled" ? await this.cancelKind(row, sub, plan, lastPaid) : null;
    // Lo enviado a esta suscripción de Stripe y aún sin facturar NO se cobró: se retira del Customer (que comparte con el
    // circuito ordinario) y deja de constar como enviado; si se vuelve a poner a cobrar, se envía otra vez, una vez
    if (kind) await this.releaseUnbilled(row, sub.id).catch((e) => opsLog("warn", "CommercialTerms", "billing_release_unbilled_failed", { subscriptionId: row.subscriptionId, error: e instanceof Error ? e.name : "error" }));
    if (next === "suspended" && prev !== "suspended") {
      const done = await this.markLicences(row.subscriptionId, "suspended", held && held === lastPaid ? `Cobro revertido en Stripe (${reference}): acceso suspendido, los datos se conservan` : `Suspensión por impago (${reference}); los datos se conservan`);
      changes.suspendedCapabilities = [...(row.suspendedCapabilities ?? []), ...done];
    } else if (kind === "stripe_only") {
      // Stripe terminó la suscripción SIN que la contratación termine dentro ni lo pidiera un operador (alguien la canceló
      // en Stripe): Stripe ya no cobra, pero la contratación y sus licencias no se tocan solas. Se avisa para que una
      // persona decida: volver a ponerla a cobrar o terminarla
      opsLog("error", "CommercialTerms", "billing_ended_only_in_stripe", { subscriptionId: row.subscriptionId });
      recordFailure("stripe.negotiated_ended_in_stripe");
    } else if (kind) {
      // Fin querido, por impago o porque las condiciones terminaron sin sucesor: solo lectura y fin de la contratación
      // interna. En el último caso no queda una contratación activa con licencias que ya nadie cobra
      if (kind === "terms_ended") {
        opsLog("warn", "CommercialTerms", "billing_ended_with_terms", { subscriptionId: row.subscriptionId });
        recordFailure("stripe.negotiated_terms_ended");
      }
      // Si Stripe dejó de renovar ANTES del fin del acuerdo (el último periodo no cabía entero), el servicio sigue hasta
      // esa fecha sin cobrarse; la contratación termina entonces (la conciliación lo aplica al llegar)
      const until = kind === "terms_ended" ? ((await this.d.billing.scheduledEnd(row.subscriptionId, sub.id))?.at ?? null) : null;
      if (until !== null && until > now + 60_000 && (await this.scheduleInternalEnd(row.subscriptionId, until))) {
        // sin solo lectura todavía
      } else {
      // Los 30 días cuentan desde la fecha EFECTIVA registrada del fin, no desde cuándo llegó el evento (un webhook atrasado no los alarga)
      const effective = this.effectiveEnd(row, now);
      changes.readOnlyUntil = effective + this.readOnly;
      await this.suspendTenant(row.subscriptionId);
      await this.markLicences(row.subscriptionId, "read_only", `${kind === "terms_ended" ? "Fin de las condiciones personalizadas sin otras que las sustituyan" : "Fin de la suscripción en Stripe"} (${reference}): solo lectura hasta ${new Date(effective + this.readOnly).toISOString().slice(0, 10)}, los datos se conservan`, effective + this.readOnly);
      await this.endInternal(row.subscriptionId, kind === "terms_ended" ? "Fin de las condiciones personalizadas sin sucesor: la suscripción de Stripe terminó en su fecha" : undefined);
      }
    } else if ((next === "active" || next === "cancel_scheduled") && prev === "suspended") {
      await this.restoreLicences(row, `Pago recibido en Stripe: ${reference} al corriente`);
      changes.suspendedCapabilities = null;
    }
    const fresh = await this.patch(row, { ...base, ...changes, status: next });
    if ((prev === "pending" || prev === "abandoned") && (next === "active" || next === "cancel_scheduled")) await this.reopenTenant(row.subscriptionId);

    // Una vez enlazada, el reloj es el de Stripe: el periodo de la suscripción interna es el que Stripe está cobrando
    if (LINKED_STATES.includes(next)) await this.followStripePeriod(row.subscriptionId, sub);
    // Prueba → pago: con el primer cobro real (la suscripción de Stripe ya no está en prueba y consta una factura pagada) se
    // concluye la prueba interna en el instante efectivo pactado. Es idempotente y solo actúa si ese instante ya llegó
    if (sub.status === "active" && lastPaid && this.d.afterFirstCharge) await this.d.afterFirstCharge(row.subscriptionId).catch((e) => opsLog("warn", "CommercialTerms", "after_first_charge_failed", { subscriptionId: row.subscriptionId, error: e instanceof Error ? e.name : "error" }));
    // Método de pago confirmado SIN cobro: la sesión de pago se completó y Stripe tiene la suscripción en prueba
    if (first && sub.status === "trialing") await this.notify({ kind: "method_confirmed", key: `stripe:${sub.id}`, subscriptionId: row.subscriptionId, at: this.now(), stripeStatus: sub.status, trialEnd: sub.currentPeriodEnd === null ? null : sub.currentPeriodEnd * 1000 });
    if (next !== prev && (next === "past_due" || next === "suspended")) await this.notify({ kind: "payment_failed", key: `stripe:${sub.id}:${next}:${sub.latestInvoiceId ?? ""}`, subscriptionId: row.subscriptionId, at: this.now(), stripeStatus: sub.status });
    if (next !== prev && next === "canceled") await this.notify({ kind: "cancellation", key: `stripe:${sub.id}`, subscriptionId: row.subscriptionId, at: this.now(), stripeStatus: sub.status });
    if (next !== prev) {
      opsLog("info", "CommercialTerms", "billing_state", { subscriptionId: row.subscriptionId, from: prev, to: next, stripeStatus: sub.status });
      await this.history(plan?.termsId ?? row.checkout?.termsId ?? null, "billing_state", `Cobro en Stripe: ${prev} → ${next}`, { subscriptionId: row.subscriptionId, from: prev, to: next, stripeStatus: sub.status, graceEndsAt: fresh.graceEndsAt, readOnlyUntil: fresh.readOnlyUntil, cancelAt: fresh.cancelAt }, this.actor);
    }
    // Recién enlazada: los cargos del primer pago constan como enviados y se deja en Stripe lo que rige hoy (claves de
    // las partidas, abonos pendientes). Un fallo aquí queda registrado en el acuerdo y se reintenta al sincronizar
    if ((prev === "pending" || prev === "abandoned") && next !== prev) {
      // Lo que el cliente pagó tiene que ser lo que rige: si las condiciones cambiaron con la sesión ya abierta y aun así
      // se pagó, se avisa (la sincronización de abajo deja en Stripe lo vigente antes de la siguiente factura)
      if (plan && plan.termsId !== null && row.checkout && this.offerHashOf(plan, row.checkout.firstChargeAt ?? null, await this.sentBefore(row)) !== row.checkout.hash) {
        opsLog("error", "CommercialTerms", "billing_paid_stale_offer", { subscriptionId: row.subscriptionId, offered: row.checkout.recurringCents, inForce: plan.recurringNetCents });
        recordFailure("stripe.negotiated_invoice_mismatch");
      }
      const sent = Object.fromEntries(Object.keys(row.checkout?.oneOffs ?? {}).map((k) => [k, `checkout:${row.sessionId ?? sub.id}`]));
      await this.d.billing.recordSent(row.subscriptionId, sub.id, sent, this.actor).catch((e) => opsLog("warn", "CommercialTerms", "billing_record_sent_failed", { subscriptionId: row.subscriptionId, error: e instanceof Error ? e.name : "error" }));
      await this.d.billing.syncIfOpen(row.subscriptionId, this.actor, { locked: true });
    }
    return next !== prev ? `Contratación negociada: ${prev} → ${next}` : `Contratación negociada ${next}: sin cambios`;
  }

  /**
   * Registra la última factura de la suscripción (y la del evento, si es otra). Devuelve la que consta pagada, si
   * alguna. Cada factura pagada se contrasta con lo pactado (base, impuesto, total y cobro). El contraste y sus avisos
   * van ANTES de guardarla: si el proceso se corta a medias, el reintento los repite en lugar de darla por vista.
   */
  private async recordInvoices(row: TermsBillingRow, sub: GwSubscription, plan: BillingPlan | null, hint?: GwInvoice): Promise<{ created: boolean; invoiceId: string; reason: string | null } | null> {
    const invoices: GwInvoice[] = [];
    if (hint && hint.subscriptionId === sub.id) invoices.push(hint);
    if (sub.latestInvoiceId && sub.latestInvoiceId !== hint?.id) {
      const inv = await this.d.gateway.invoice(sub.latestInvoiceId);
      if (inv) invoices.push(inv);
    }
    let out: { created: boolean; invoiceId: string; reason: string | null } | null = null;
    for (const inv of invoices) {
      if (inv.subscriptionId !== sub.id || inv.customerId !== sub.customerId) throw new StripeMismatchError("La factura no es de la suscripción negociada");
      const isPaid = inv.status === "paid";
      // Siempre, también en un reintento: una factura en otra moneda no es de esta contratación
      if (isPaid && plan && inv.currency !== plan.currency.toUpperCase()) throw new StripeMismatchError("La moneda de la factura no es la de la contratación");
      const known = await this.d.store.invoice(inv.id);
      const created = isPaid && known?.status !== "paid";
      let taxCheck: string | null = null;
      // Renovación anulada con el cobro en pausa: se anota (solo sus importes únicos se vuelven a enviar al reanudar)
      if (inv.status === "void" && inv.billingReason === "subscription_cycle" && !known?.taxCheck && (await this.d.adapter.current(sub.id).catch(() => null))?.paused) taxCheck = PAUSED_VOID;
      if (created) {
        const expected = await this.expectedOf(row, sub, plan, inv);
        // Stripe embebe solo las 10 primeras líneas: con más, se leen todas para el redondeo línea a línea
        const lines = inv.linesTruncated && this.d.gateway.invoiceLineAmounts ? (await this.d.gateway.invoiceLineAmounts(inv.id)).map((amount) => ({ amount })) : inv.lines;
        taxCheck = invoiceTaxCheck(this.policy, expected.ratesBp, { ...inv, lines: lines as GwInvoice["lines"] }, expected.subtotal);
        opsLog("info", "CommercialTerms", "billing_payment_verified", { subscriptionId: row.subscriptionId, invoiceId: inv.id, reason: inv.billingReason, ...(inv.taxCents != null ? { taxCents: inv.taxCents } : {}) });
        if (taxCheck === "amount_mismatch") {
          // La base facturada no es la pactada (primer pago ofrecido, o cuota vigente más importes únicos)
          opsLog("error", "CommercialTerms", "billing_invoice_amount_mismatch", { subscriptionId: row.subscriptionId, invoiceId: inv.id, reason: inv.billingReason, expected: expected.subtotal, invoiced: inv.subtotal });
          recordFailure("stripe.negotiated_invoice_mismatch");
        } else if (taxCheck && taxCheck !== "ok") {
          opsLog("warn", "CommercialTerms", "billing_invoice_tax_mismatch", { subscriptionId: row.subscriptionId, invoiceId: inv.id, problem: taxCheck, taxCents: inv.taxCents ?? null, subtotal: inv.subtotal, total: inv.total ?? null, amountPaid: inv.amountPaid, ratesBp: expected.ratesBp });
          recordFailure("stripe.negotiated_tax_mismatch");
        }
      }
      await this.d.store.upsertInvoice(
        { billingId: row.id, subscriptionId: row.subscriptionId, stripeInvoiceId: inv.id, status: inv.status ?? "unknown", billingReason: inv.billingReason, number: inv.number ?? null, currency: inv.currency, subtotalCents: inv.subtotal, taxCents: inv.taxCents ?? null, totalCents: inv.total ?? null, amountPaidCents: inv.amountPaid, periodStart: inv.periodStart === null ? null : inv.periodStart * 1000, taxCheck, coverageLost: known?.coverageLost ?? false, paidAt: isPaid ? this.now() : null },
        this.now(),
      );
      // Cuenta de periodos de cuota de esta suscripción de Stripe (alta con cuota y renovaciones; no el alta de 0 de un
      // primer cargo aplazado): decide cuántas renovaciones quedan hasta el fin de las condiciones (`owedPeriods`)
      const opensPeriod = inv.billingReason === "subscription_cycle" || (inv.billingReason === "subscription_create" && !row.checkout?.firstChargeAt);
      if (opensPeriod && inv.status && inv.status !== "draft") await this.d.billing.notePeriod(row.subscriptionId, sub.id, inv.id, this.actor).catch((e) => opsLog("warn", "CommercialTerms", "billing_note_period_failed", { subscriptionId: row.subscriptionId, error: e instanceof Error ? e.name : "error" }));
      if (!isPaid) continue;
      // Una factura pagada de 0 € (prueba gratuita) NO es un cobro: así consta en el historial y nunca se anuncia como cobro
      const collectedCents = inv.amountPaid ?? 0;
      if (created) await this.history(plan?.termsId ?? row.checkout?.termsId ?? null, "billing_payment", collectedCents > 0 ? `Factura de Stripe cobrada (${inv.billingReason ?? "sin motivo"})` : `Factura de Stripe sin importe a cobrar (${inv.billingReason ?? "sin motivo"}): no hay cobro`, { subscriptionId: row.subscriptionId, invoiceId: inv.id, number: inv.number ?? null, subtotalCents: inv.subtotal, taxCents: inv.taxCents ?? null, totalCents: inv.total ?? null, taxCheck }, this.actor);
      if (created && collectedCents > 0) {
        // ¿Hubo antes algún cobro real? Entonces es recurrente; si no, es el primer cobro real (también tras una prueba)
        const before = (await this.d.store.invoices(row.id, 100).catch(() => [])).some((i) => i.stripeInvoiceId !== inv.id && i.status === "paid" && i.amountPaidCents > 0);
        await this.notify({ kind: before ? "recurring_charge" : "first_charge", key: `invoice:${inv.id}`, subscriptionId: row.subscriptionId, at: this.now(), stripeStatus: sub.status, invoice: { id: inv.id, number: inv.number ?? null, subtotalCents: inv.subtotal, taxCents: inv.taxCents ?? null, totalCents: inv.total ?? null, amountPaidCents: collectedCents, currency: inv.currency, paidAt: typeof inv.paidAt === "number" ? inv.paidAt * 1000 : null } });
      }
      // La última factura de la suscripción manda (la del evento puede ser anterior)
      if (!out || inv.id === sub.latestInvoiceId) out = { created, invoiceId: inv.id, reason: inv.billingReason };
    }
    return out;
  }

  /**
   * Lo que debía llevar la factura según lo pactado: la base (sin impuestos) y los tipos de lo que va EN ELLA (las
   * cuotas vigentes y los importes únicos de esa factura, no los cobrados en otras). Base null: no se puede saber.
   *  - Alta: el primer pago ofrecido en la sesión (0 si el primer cargo se aplazó al inicio del acuerdo).
   *  - Renovación: la cuota vigente más los importes únicos nuestros que Stripe metió en ESA factura.
   */
  private async expectedOf(row: TermsBillingRow, sub: GwSubscription, plan: BillingPlan | null, inv: GwInvoice): Promise<{ subtotal: number | null; ratesBp: number[] }> {
    const rates = (keys: string[]) => Array.from(new Set([...(plan?.items ?? []).map((i) => i.taxRateBp), ...(plan?.oneOffs ?? []).filter((o) => keys.includes(o.key)).map((o) => o.taxRateBp)]));
    // Alta: lo cobrado al pagar la sesión (con el primer cargo aplazado, solo los cargos únicos debidos ya)
    if (inv.billingReason === "subscription_create") return { subtotal: row.checkout ? (row.checkout.firstChargeAt ? Object.values(row.checkout.oneOffs).reduce((a, c) => a + c, 0) : row.checkout.firstChargeCents) : null, ratesBp: rates(Object.keys(row.checkout?.oneOffs ?? {})) };
    if (inv.billingReason !== "subscription_cycle" || !plan || plan.termsId === null || !this.d.gateway.invoiceItemsOfCustomer) return { subtotal: null, ratesBp: rates([]) };
    const oneOffs = (await this.d.gateway.invoiceItemsOfCustomer(sub.customerId)).filter((i) => i.invoiceId === inv.id && i.metadata.es_stripe_subscription === sub.id);
    return { subtotal: plan.recurringNetCents + oneOffs.reduce((a, i) => a + i.amount, 0), ratesBp: rates(oneOffs.map((i) => i.metadata.es_key ?? "")) };
  }

  /** Reembolso o disputa de un cargo de la suscripción (cargo, factura y suscripción ya releídos en Stripe). */
  async handleCharge(c: GwCharge, inv: GwInvoice, sub: GwSubscription): Promise<string> {
    const row = await this.d.store.byStripeSubscription(sub.id);
    if (!row) throw new StripeMismatchError("Cargo de una suscripción negociada sin registro de puesta en cobro");
    if (c.customerId !== row.stripeCustomerId || inv.customerId !== row.stripeCustomerId) throw new StripeMismatchError("El cargo no es del cliente de la contratación negociada");
    return this.withLease(row.subscriptionId, async () => {
      // Cargo, factura y suscripción se releen con el bloqueo: una lectura anterior al reembolso levantaría la retención
      const [freshCharge, freshInvoice, freshSub] = await Promise.all([this.d.gateway.charge(c.id), this.d.gateway.invoice(inv.id), this.d.gateway.subscription(sub.id)]);
      if (!freshCharge || !freshInvoice || !freshSub) throw new Error("El cargo no se puede releer en Stripe: se reintenta");
      [c, inv, sub] = [freshCharge, freshInvoice, freshSub];
      const cur = (await this.d.store.bySubscription(row.subscriptionId)) ?? row;
      const known = await this.d.store.invoice(inv.id);
      const lost = coverageLostOf(c);
      await this.d.store.upsertInvoice(
        { billingId: cur.id, subscriptionId: cur.subscriptionId, stripeInvoiceId: inv.id, status: inv.status ?? "unknown", billingReason: inv.billingReason, number: inv.number ?? null, currency: inv.currency, subtotalCents: inv.subtotal, taxCents: inv.taxCents ?? null, totalCents: inv.total ?? null, amountPaidCents: inv.amountPaid, periodStart: inv.periodStart === null ? null : inv.periodStart * 1000, taxCheck: null, coverageLost: lost, paidAt: known?.paidAt ?? null },
        this.now(),
      );
      const log = { subscriptionId: cur.subscriptionId, chargeId: c.id, refunded: c.amountRefunded, amount: c.amount, dispute: c.disputeStatus };
      if (lost && !known?.coverageLost) {
        opsLog("warn", "CommercialTerms", "billing_coverage_lost", log);
        recordFailure("stripe.coverage_lost");
        await this.notify({ kind: "refund_or_dispute", key: `charge:${c.id}`, subscriptionId: cur.subscriptionId, at: this.now(), stripeStatus: sub.status, detail: c.disputeStatus ? `Disputa del cargo (${c.disputeStatus}).` : `Reembolso del cargo: ${(c.amountRefunded / 100).toFixed(2)} € de ${(c.amount / 100).toFixed(2)} €.` });
      } else if (!lost && c.amountRefunded > 0) {
        opsLog("warn", "CommercialTerms", "billing_partial_refund", log);
        recordFailure("stripe.partial_refund");
      }
      // Solo el cobro revertido del ÚLTIMO periodo pagado retiene el acceso; si se restablece, se levanta
      let held = cur.heldInvoiceId;
      if (lost && cur.lastPaidInvoiceId === inv.id) held = inv.id;
      else if (!lost && held === inv.id) held = null;
      const withHold = held === cur.heldInvoiceId ? cur : await this.patch(cur, { heldInvoiceId: held });
      const state = await this.applyLocked(withHold, sub);
      return `Cargo ${lost ? "sin cobertura" : c.amountRefunded ? "reembolsado en parte" : "al corriente"}; ${state}`.slice(0, 300);
    }, () => new Error("La contratación se está procesando: se reintenta"));
  }

  /** Suscripciones de Stripe que conviene releer (copia antigua, impago con la gracia vencida). Para la conciliación. */
  async toRefresh(syncedBefore: number, limit = 200): Promise<string[]> {
    const rows = await this.d.store.list({ status: ["pending", ...LINKED_STATES], syncedBefore, limit });
    return rows.map((r) => r.stripeSubscriptionId).filter((x): x is string => !!x);
  }

  /** Sesiones de pago que caducaron sin evento: se anotan como caducadas (releyéndolas en Stripe). */
  async closeExpiredSessions(limit = 200): Promise<number> {
    let n = 0;
    for (const row of await this.d.store.list({ status: ["pending"], sessionExpiredBefore: this.now(), limit })) {
      if (!row.sessionId) continue;
      const r = await this.handleSession(row.sessionId).catch(() => null);
      if (r) n++;
    }
    return n;
  }

  /**
   * Conciliación de todas las contrataciones enlazadas: compara lo que rige hoy con lo que Stripe tiene (partidas,
   * importes, moneda, importes únicos, impuestos y estado). Las diferencias se avisan; nunca se corrigen solas.
   */
  async reconcileAll(limit = 200): Promise<{ checked: number; drifted: Array<{ subscriptionId: number; differences: Array<{ key: string; kind: string }> }>; errors: number }> {
    const out = { checked: 0, drifted: [] as Array<{ subscriptionId: number; differences: Array<{ key: string; kind: string }> }>, errors: 0 };
    // Una transición de acceso fallida tras un fin ya registrado se repara aquí (idempotente; sin cargos ni cambio de fechas)
    await this.repairAccess().catch(() => undefined);
    // También con el interruptor apagado: lo ya enlazado se sigue comparando (y su fin se sigue llevando a Stripe)
    for (const row of await this.d.store.list({ status: LINKED_STATES, limit })) {
      try {
        // Fechas de corte: si lo pactado cambió por una FECHA (fin de una condición temporal, acuerdo programado que
        // empieza, cargo que vence) o el último envío falló, se deja en Stripe ahora, para que no siga cobrando lo
        // anterior. Solo envía lo que rige DENTRO; lo que alguien cambie en Stripe a mano nunca se corrige solo
        if (this.d.enabled && (await this.d.billing.changedSinceSync(row.subscriptionId))) {
          opsLog("info", "CommercialTerms", "billing_sync_by_date", { subscriptionId: row.subscriptionId });
          await this.d.billing.syncIfOpen(row.subscriptionId, this.actor);
        }
        let r = await this.d.billing.reconcile(row.subscriptionId, { whenOff: true });
        // Cerca del fin de unas condiciones, la cuenta de periodos de cuota no depende solo de los webhooks: se releen las
        // facturas de la suscripción en Stripe (también las anuladas) y se suman las que falten. Si faltaba alguna, se
        // vuelve a decidir con la cuenta completa (un evento perdido nunca da un cobro de más)
        if (r.available && "target" in r && r.target?.endAt != null && r.target.endAt - this.now() <= (r.target.interval === "year" ? 400 : 40) * DAY && row.stripeSubscriptionId) {
          const added = await this.recountPeriods(row, row.stripeSubscriptionId);
          if (added && this.d.enabled) {
            await this.d.billing.syncIfOpen(row.subscriptionId, this.actor);
            r = await this.d.billing.reconcile(row.subscriptionId, { whenOff: true });
          }
        }
        // Condiciones terminadas sin sucesor: la sincronización programa el fin en Stripe (y avisa); no sigue cobrándolas
        if (this.d.enabled && r.available && !r.plan.items.length && !("target" in r && r.target?.paused) && r.stripe && r.stripe.status !== "canceled" && r.stripe.cancelAtPeriodEnd === false) {
          await this.d.billing.syncIfOpen(row.subscriptionId, this.actor);
          r = await this.d.billing.reconcile(row.subscriptionId, { whenOff: true });
        }
        if (!r.available) continue;
        // Única corrección automática, y en el sentido prudente: una contratación que termina (o unas condiciones que
        // terminan sin sucesor) deja de renovarse en Stripe en su fecha. Todo lo demás solo se avisa
        if (r.differences.some((x) => x.key === "fin_sin_programar" || x.key === "fin_condiciones_sin_programar")) {
          await this.d.billing.syncIfOpen(row.subscriptionId, this.actor);
          r = await this.d.billing.reconcile(row.subscriptionId, { whenOff: true });
          if (!r.available) continue;
        }
        out.checked++;
        let differences: Array<{ key: string; kind: string }> = r.differences.map((x) => ({ key: x.key, kind: x.kind }));
        // Condiciones que terminan sin sucesor en su último periodo: Stripe ya no renovará. Se avisa UNA vez al día (no en
        // cada pasada: con periodicidad anual serían meses de avisos) hasta que llegue un acuerdo posterior o termine
        if (differences.some((x) => x.key === "fin_por_condiciones")) {
          const last = this.termsEndAlerted.get(row.subscriptionId) ?? -Infinity;
          if (this.now() - last >= TERMS_END_ALERT_EVERY_MS) {
            this.termsEndAlerted.set(row.subscriptionId, this.now());
            recordFailure("stripe.negotiated_terms_ended");
          } else differences = differences.filter((x) => x.key !== "fin_por_condiciones");
        } else this.termsEndAlerted.delete(row.subscriptionId);
        // La última factura cobrada: si su base o su impuesto no son los pactados, cuenta como diferencia hasta que
        // otra factura posterior salga bien
        const last = row.lastPaidInvoiceId ? await this.d.store.invoice(row.lastPaidInvoiceId) : null;
        if (last?.taxCheck && last.taxCheck !== "ok") differences.push({ key: `factura:${last.stripeInvoiceId}:${last.taxCheck}`, kind: "invoice" });
        // Un envío que sigue fallando (cambio de periodicidad, Product sin enlazar…) se reintenta cada vez más espaciado y
        // sin llenar el historial, pero aquí cuenta en cada pasada hasta que se resuelva
        if (r.syncStatus === "failed") differences.push({ key: "sincronización_fallida", kind: "sync" });
        if (differences.length) out.drifted.push({ subscriptionId: row.subscriptionId, differences });
      } catch (e) {
        out.errors++;
        opsLog("warn", "CommercialTerms", "billing_reconcile_failed", { subscriptionId: row.subscriptionId, error: e instanceof Error ? e.name : "error" });
      }
    }
    // Terminadas en Stripe sin su fin aplicado dentro (`read_only_until` nulo): alguien la canceló en Stripe con todo al
    // corriente, el fin interno no llegó a aplicarse, o está aplazado al fin del acuerdo. Se recorren TODAS (por páginas,
    // no una ventana de las más recientes): ninguna se queda fuera, por antigua que sea
    const unresolved: TermsBillingRow[] = [];
    for (let after = 0; ; ) {
      const page = await this.d.store.list({ status: ["canceled"], unresolved: true, afterId: after, limit });
      unresolved.push(...page);
      if (page.length < limit) break;
      after = page[page.length - 1].id;
    }
    for (const row of unresolved) {
      try {
        const sub = await this.d.subscriptionStore.get(row.subscriptionId);
        if (!sub || sub.status !== "active") continue;
        // Fin interno aplazado al fin del acuerdo (Stripe dejó de renovar antes): llegada la fecha, se aplica como cualquier fin
        if (sub.cancelAt !== null) {
          if (this.now() >= sub.cancelAt && row.readOnlyUntil === null) await this.finishEnd(row, "Fin de las condiciones personalizadas sin sucesor", sub.cancelAt);
          continue;
        }
        const plan = await this.d.billing.plan(row.subscriptionId);
        out.drifted.push({ subscriptionId: row.subscriptionId, differences: [{ key: plan.termsId !== null && plan.items.length ? "terminada_solo_en_stripe" : "terminada_sin_condiciones", kind: "status" }] });
      } catch {
        out.errors++;
      }
    }
    for (const x of out.drifted) opsLog("warn", "CommercialTerms", "billing_drift", { subscriptionId: x.subscriptionId, differences: x.differences });
    if (out.drifted.length) recordFailure("stripe.negotiated_drift");
    return out;
  }

  // ── Operador ────────────────────────────────────────────────────────────────

  /** Programa (o deshace) el fin de la suscripción de Stripe al final del periodo ya pagado. No cobra ni abona nada. */
  async setCancel(subscriptionId: number, cancel: boolean, actor: string) {
    // Programar el FIN sigue permitido con el interruptor apagado (es la forma de dejar de cobrar a un cliente);
    // deshacerlo vuelve a cobrar, así que exige el interruptor
    if (!this.d.enabled && !cancel) throw new NegotiatedBillingError("disabled", "El cobro en Stripe de condiciones personalizadas está apagado");
    let row = await this.d.store.bySubscription(subscriptionId);
    if (!row?.stripeSubscriptionId || !LINKED_STATES.includes(row.status)) throw new NegotiatedBillingError("invalid_state", "Esta suscripción no se cobra en Stripe");
    const sub = await this.d.subscriptionStore.get(subscriptionId);
    if (!cancel && sub && (sub.status === "canceled" || sub.cancelAt != null)) throw new NegotiatedBillingError("invalid_state", "La contratación interna está cancelada o tiene su fin programado: deshazlo primero en la suscripción");
    try {
      // Cada orden del operador es una petición nueva para Stripe (el efecto ya es idempotente: fija un valor)
      await this.d.adapter.setCancelAtPeriodEnd(row.stripeSubscriptionId!, cancel, `terms-cancel-${subscriptionId}-${cancel ? "on" : "off"}-${row.version}-${this.now()}`);
      // La orden queda anotada solo cuando Stripe la ha aceptado: un fin pedido por un operador no es una diferencia de
      // conciliación, pero una orden que falló no puede dar por querido un fin posterior en Stripe
      row = await this.patch((await this.d.store.bySubscription(subscriptionId)) ?? row, { cancelRequestedAt: cancel ? this.now() : null });
    } catch (e) {
      if (e instanceof NegotiatedGatewayError) throw new NegotiatedBillingError("unavailable", e.message);
      throw e;
    }
    opsLog("info", "CommercialTerms", cancel ? "billing_cancel_scheduled" : "billing_cancel_undone", { subscriptionId, actor });
    const fresh = await this.d.gateway.subscription(row.stripeSubscriptionId!);
    if (fresh) await this.handleSubscription(fresh);
    return this.status(subscriptionId);
  }

  /** Estado del cobro para el CRM. Solo lectura; no llama a Stripe. */
  async status(subscriptionId: number) {
    const sub = await this.d.subscriptionStore.get(subscriptionId);
    if (!sub) throw new NegotiatedBillingError("not_found", "Suscripción no encontrada");
    const row = await this.d.store.bySubscription(subscriptionId);
    const plan = await this.d.billing.plan(subscriptionId);
    const pending = !row || row.status === "abandoned" || !row.stripeSubscriptionId;
    const begin = pending ? await this.billingStart(subscriptionId).catch((e) => (e instanceof NegotiatedBillingError ? e.message : Promise.reject(e))) : null;
    const blockers = !pending ? [] : typeof begin === "string" ? [begin] : await this.blockers(subscriptionId, begin!.plan, begin!.at);
    return {
      enabled: this.d.enabled,
      mode: this.d.mode,
      taxTreatment: this.policy,
      /** Etapa de la contratación (aceptación → método de pago → activación → cobro). */
      contracting: await this.stage(subscriptionId),
      /** ¿Se puede poner a cobrar ahora? (interruptor encendido y sin impedimentos). */
      canStart: this.d.enabled && !blockers.length && (!row || row.status === "pending" || row.status === "abandoned"),
      blockers: this.d.enabled ? blockers : ["El cobro en Stripe de condiciones personalizadas está apagado", ...blockers],
      billing: row
        ? { status: row.status, stripeSubscriptionId: row.stripeSubscriptionId, stripeStatus: row.stripeStatus, session: row.sessionId ? { id: row.sessionId, status: row.sessionStatus, expiresAt: row.sessionExpiresAt } : null, offer: row.checkout, currentPeriodEnd: row.currentPeriodEnd, cancelAt: row.cancelAt, graceEndsAt: row.graceEndsAt, readOnlyUntil: row.readOnlyUntil, coverageHeld: !!row.heldInvoiceId && row.heldInvoiceId === row.lastPaidInvoiceId, startedBy: row.startedBy, startedAt: row.startedAt, linkedAt: row.linkedAt, syncedAt: row.syncedAt }
        : null,
      invoices: row ? await this.d.store.invoices(row.id, 24) : [],
    };
  }

  /**
   * Etapa de la contratación (sin estructuras nuevas: sale del contrato, de la suscripción y de lo que Stripe confirmó
   * por webhook verificado). Un contrato firmado SIN método de pago confirmado nunca consta como cobrable.
   */
  async stage(subscriptionId: number): Promise<ContractingStage> {
    const sub = await this.d.subscriptionStore.get(subscriptionId);
    if (!sub) throw new NegotiatedBillingError("not_found", "Suscripción no encontrada");
    const now = this.now();
    const all = await this.d.termsStore.list({ subscriptionId, status: ["draft", "pending_acceptance", "scheduled", "active"] });
    const inForce = all.filter((t) => (t.status === "scheduled" || t.status === "active") && t.acceptanceStatus !== "pending").sort((a, b) => b.id - a.id)[0] ?? null;
    const waiting = all.filter((t) => t.status === "pending_acceptance").sort((a, b) => b.id - a.id)[0] ?? null;
    const row = await this.d.store.bySubscription(subscriptionId);
    const acceptedAt = inForce ? ((await this.d.termsStore.events({ termsId: inForce.id })).find((e) => e.kind === "accepted")?.createdAt ?? null) : null;
    const plan = inForce ? await this.d.billing.plan(subscriptionId, { at: Math.max(now, inForce.effectiveFrom ?? 0, sub.status === "trialing" ? (sub.trialEnd ?? 0) : 0) }).catch(() => null) : null;
    const net = plan?.recurringNetCents ?? null;
    const rate = plan?.items[0]?.taxRateBp ?? 2100;
    const tax = net === null ? 0 : Math.round((net * rate) / 10_000);
    const recurring = net === null ? null : { netCents: net, taxRateBp: rate, taxCents: tax, totalCents: net + tax, currency: plan!.currency };
    let stage: ContractingStageKey;
    if (!inForce) stage = waiting ? "proposal_pending" : "no_agreement";
    else if (row && LINKED_STATES.includes(row.status)) {
      stage = row.status === "suspended" ? "suspended" : row.status === "past_due" ? (row.graceEndsAt !== null && row.graceEndsAt > now ? "grace" : "payment_failed") : row.stripeStatus === "trialing" || sub.status === "trialing" ? "activation_scheduled" : "active";
    } else if (row?.status === "canceled") stage = "canceled";
    // Prueba ya terminada (acuerdo aceptado en vigor) y NINGÚN método autorizado: acceso sin cobro posible. Nunca se presenta como cobrable
    // Solo cuando CONSTA que la prueba terminó con este acuerdo (suscripciones sin prueba o acuerdos futuros siguen como pendientes de pago)
    else if (sub.status === "active" && !(row && row.status === "pending" && (row.sessionStatus === "complete" || row.stripeSubscriptionId)) && (await this.d.termsStore.events({ termsId: inForce.id })).some((e) => e.kind === "trial_ended" || e.kind === "trial_ended_unbilled")) stage = "active_unbilled";
    // «En confirmación» solo con el primer pago realmente en curso; un primer pago rechazado (fila abandonada) vuelve a poder reintentarse
    else if (row && row.status === "pending" && (row.sessionStatus === "complete" || row.stripeSubscriptionId)) stage = "payment_processing";
    else stage = this.d.enabled ? "payment_pending" : "payment_not_enabled";
    const authorized = !!row && !!row.stripeSubscriptionId && LINKED_STATES.includes(row.status);
    return {
      stage,
      label: STAGE_LABELS[stage],
      termsId: inForce?.id ?? waiting?.id ?? null,
      acceptedAt,
      paymentMethodAuthorized: authorized,
      chargeable: authorized && (stage === "activation_scheduled" || stage === "active" || stage === "grace" || stage === "payment_failed"),
      nextChargeAt: authorized ? (stage === "activation_scheduled" ? (row!.checkout?.firstChargeAt ?? inForce?.effectiveFrom ?? null) : row!.currentPeriodEnd) : null,
      activationAt: inForce ? (sub.status === "trialing" && sub.trialEnd !== null ? Math.max(inForce.effectiveFrom ?? 0, sub.trialEnd) : inForce.effectiveFrom) : null,
      recurring,
      stripeStatus: row?.stripeStatus ?? null,
      billingStatus: row?.status ?? null,
      paymentEnabled: this.d.enabled,
      trialActive: sub.status === "trialing",
      trialEndsAt: sub.status === "trialing" ? sub.trialEnd : null,
      renewalAt: authorized ? row!.currentPeriodEnd : sub.status === "active" ? sub.currentPeriodEnd : null,
      incident: stage === "active_unbilled" ? (this.d.enabled ? "La prueba terminó y no hay método de pago autorizado: el cliente debe configurarlo (enlace de aceptación) o el equipo decidir" : "La prueba terminó y el cobro de condiciones personalizadas está deshabilitado: el acceso sigue sin cobro hasta habilitarlo") : stage === "payment_failed" || stage === "grace" || stage === "suspended" ? "Incidencia de cobro en Stripe: revisar el estado del pago" : null,
    };
  }

  /**
   * Paso de pago de un CLIENTE tras aceptar (página pública ligada a su enlace). Reutiliza `start`: importes, impuestos y
   * fecha del primer cargo salen SIEMPRE del contrato aceptado en servidor; el cliente no aporta ningún dato económico.
   * Idempotente: repetirlo devuelve la sesión viva o el estado, nunca otra suscripción de Stripe.
   */
  async startForAcceptance(subscriptionId: number, termsId: number, acceptanceId: number): Promise<StartResult> {
    const t = await this.d.termsStore.get(termsId);
    if (!t || t.subscriptionId !== subscriptionId || t.acceptanceStatus !== "accepted" || (t.status !== "scheduled" && t.status !== "active")) throw new NegotiatedBillingError("invalid_state", "Las condiciones aceptadas ya no están en vigor: pide un enlace nuevo");
    const { plan } = await this.billingStart(subscriptionId);
    // El cobro es el de las condiciones que el cliente aceptó, no el de otras posteriores
    if (plan.termsId !== termsId) throw new NegotiatedBillingError("invalid_state", "Hay unas condiciones posteriores a las que aceptaste: pide un enlace nuevo");
    return this.start(subscriptionId, `customer:acceptance-${acceptanceId}`);
  }

  /**
   * Estado PÚBLICO tras volver de la página de pago (mismo contrato que el alta ordinaria, sin datos personales).
   * null: la sesión no es de condiciones personalizadas. Nunca dice «listo» por haber vuelto: lo decide el cobro verificado.
   */
  async publicStatus(sessionId: string, platformDomain: string | null): Promise<CheckoutStatusView | null> {
    const row = await this.d.store.bySession(sessionId);
    if (!row) return null;
    if (LINKED_STATES.includes(row.status)) {
      const tenantId = await this.tenantOf(row.subscriptionId);
      return checkoutStatusView("ready", tenantId && platformDomain ? `https://${tenantId}.${platformDomain}` : undefined);
    }
    if (row.status === "abandoned" || row.status === "canceled") return checkoutStatusView("failed");
    if (row.sessionStatus === "complete" || row.stripeSubscriptionId) return checkoutStatusView("payment_processing");
    return checkoutStatusView(row.sessionStatus === "expired" || (row.sessionExpiresAt !== null && row.sessionExpiresAt < this.now()) ? "expired" : "pending_payment");
  }

  // ── Licencias (solo las propias de la suscripción) y suscripción interna ────

  /** Fin del servicio: empresa `suspended` (web neutra, sin formularios, compras ni reservas; panel en consulta). Nunca lanza. */
  private async suspendTenant(subscriptionId: number) {
    const tenantId = await this.tenantOf(subscriptionId);
    if (!this.d.tenantAccess || !tenantId) return;
    // Otro cobro negociado vivo de la misma empresa y plataforma mantiene el servicio: no se suspende (el pedido estándar lo mira tenantAccess)
    if (await this.hasOtherLiveBilling(subscriptionId, tenantId)) return;
    await this.d.tenantAccess.ended(tenantId);
  }
  private async hasOtherLiveBilling(subscriptionId: number, tenantId: string): Promise<boolean> {
    const sub = await this.d.subscriptionStore.get(subscriptionId);
    if (!sub) return false;
    for (const s of await this.d.subscriptionStore.list({ companyId: sub.companyId })) {
      if (s.id === subscriptionId || s.tenantId !== tenantId) continue;
      const other = await this.d.store.bySubscription(s.id);
      if (other && LINKED_STATES.includes(other.status)) return true;
    }
    return false;
  }
  /** Cobro nuevo verificado: la empresa suspendida por un fin anterior vuelve a `active` con su contenido. Nunca lanza. */
  private async reopenTenant(subscriptionId: number) {
    const tenantId = await this.tenantOf(subscriptionId);
    if (this.d.tenantAccess && tenantId) await this.d.tenantAccess.reopened(tenantId);
  }

  private async tenantOf(subscriptionId: number) {
    return (await this.d.subscriptionStore.get(subscriptionId))?.tenantId ?? null;
  }

  /** Suspende o deja en solo lectura las licencias PROPIAS vivas de la suscripción. Devuelve las que cambió. */
  private async markLicences(subscriptionId: number, status: "suspended" | "read_only", reason: string, validUntil?: number): Promise<Array<{ capabilityId: string; siteId: string | null }>> {
    const tenantId = await this.tenantOf(subscriptionId);
    if (!this.d.capabilities || !tenantId) return [];
    const source = `subscription:${subscriptionId}`;
    const own = (await this.d.capabilities.list(tenantId)).filter((g) => g.source === source && g.status !== "cancelled" && g.status !== status && (status === "read_only" || g.status === "active"));
    if (!own.length) return [];
    const changes: CapabilityChange[] = own.map((g) => ({ capabilityId: g.capabilityId, siteId: g.siteId, status, validUntil: validUntil ?? g.validUntil, source }));
    await this.d.capabilities.apply(tenantId, changes, { actor: this.actor, reason, now: this.now() });
    return own.map((g) => ({ capabilityId: g.capabilityId, siteId: g.siteId }));
  }

  /** Devuelve SOLO las licencias que suspendió el impago (no las que bloqueó un operador) y las alinea con lo contratado. */
  private async restoreLicences(row: TermsBillingRow, reason: string) {
    // Nada se suspendió (p. ej. un acuerdo sin plan ni plataforma: no hay licencias): nada que devolver ni que alinear
    if (!row.suspendedCapabilities?.length) return;
    const tenantId = await this.tenantOf(row.subscriptionId);
    if (this.d.capabilities && tenantId) {
      const source = `subscription:${row.subscriptionId}`;
      const mine = new Set(row.suspendedCapabilities.map((c) => `${c.capabilityId}\u0000${c.siteId ?? ""}`));
      const back = (await this.d.capabilities.list(tenantId)).filter((g) => g.source === source && g.status === "suspended" && mine.has(`${g.capabilityId}\u0000${g.siteId ?? ""}`));
      if (back.length) await this.d.capabilities.apply(tenantId, back.map((g) => ({ capabilityId: g.capabilityId, siteId: g.siteId, status: "active" as const, validUntil: g.validUntil, source })), { actor: this.actor, reason, now: this.now() });
    }
    await this.d.licences?.ensure(row.subscriptionId, this.actor, { changed: true }).catch(() => undefined);
  }

  /**
   * El reloj de una contratación enlazada es el de Stripe: el periodo interno pasa a ser el que Stripe está cobrando
   * (empieza cuando el cliente pagó, o en el inicio del acuerdo si el primer cargo se aplazó a esa fecha). Así la
   * renovación interna no depende de que el periodo propio haya vencido, y un fin programado termina con Stripe.
   * Durante el aplazamiento del primer cargo no se toca: el periodo interno ya empieza en el inicio del acuerdo.
   */
  private async followStripePeriod(subscriptionId: number, sub: GwSubscription) {
    if (sub.status === "trialing" || sub.currentPeriodEnd === null || sub.currentPeriodStart === null || sub.currentPeriodStart === undefined) return;
    const start = sub.currentPeriodStart * 1000;
    const end = sub.currentPeriodEnd * 1000;
    try {
      const cur = await this.d.subscriptionStore.get(subscriptionId);
      if (!cur || cur.status === "canceled" || end <= start || (cur.currentPeriodStart === start && cur.currentPeriodEnd === end)) return;
      await this.d.subscriptionStore.mutate(subscriptionId, null, this.actor, this.now(), async (_tx, s) => ({
        // El periodo es el de Stripe (anclado al instante del pago o del fin del periodo sin cargo, en UTC). Un ancla de meses
        // de calendario de Madrid (negativa: suscripciones solo económicas de un paquete) NO se sustituye por un día UTC:
        // la sigue usando la simulación y el documento si la suscripción deja de cobrarse en Stripe
        patch: { currentPeriodStart: start, currentPeriodEnd: end, anchorDay: s.anchorDay < 0 ? s.anchorDay : new Date(start).getUTCDate(), ...(s.cancelAt !== null ? { cancelAt: end } : {}) },
        event: { kind: "renewed" as const, before: { periodStart: s.currentPeriodStart, periodEnd: s.currentPeriodEnd }, after: { periodStart: start, periodEnd: end, source: "stripe" }, reason: "El periodo sigue al de la suscripción de Stripe" },
        result: null,
      }));
    } catch (e) {
      opsLog("warn", "CommercialTerms", "billing_period_follow_failed", { subscriptionId, error: e instanceof Error ? e.name : "error" });
    }
  }

  /**
   * Suma a la cuenta de periodos de cuota las facturas de la suscripción de Stripe que abrieron periodo (alta con cuota y
   * renovaciones, de cualquier estado salvo borrador) y no constaban. Idempotente. Devuelve cuántas faltaban.
   */
  private async recountPeriods(row: TermsBillingRow, stripeSubscriptionId: string): Promise<number> {
    const invoices = await this.d.adapter.invoicesOf(stripeSubscriptionId).catch(() => null);
    if (!invoices) return 0;
    const ids = invoices.filter((i) => i.status && i.status !== "draft" && (i.billingReason === "subscription_cycle" || (i.billingReason === "subscription_create" && !row.checkout?.firstChargeAt))).map((i) => i.id);
    // Un fallo de la base de datos aquí no corta la pasada de esta fila (el resto de la conciliación sigue)
    try {
      const before = await this.d.billing.periodsOf(row.subscriptionId, stripeSubscriptionId);
      const missing = ids.filter((id) => !before.includes(id));
      if (missing.length) {
        opsLog("warn", "CommercialTerms", "billing_periods_recounted", { subscriptionId: row.subscriptionId, missing: missing.length });
        await this.d.billing.notePeriod(row.subscriptionId, stripeSubscriptionId, missing, this.actor);
      }
      return missing.length;
    } catch (e) {
      opsLog("warn", "CommercialTerms", "billing_periods_recount_failed", { subscriptionId: row.subscriptionId, error: e instanceof Error ? e.name : "error" });
      return 0;
    }
  }

  /** Programa el fin de la suscripción interna en una fecha (el fin del acuerdo). Devuelve si quedó programado. */
  private async scheduleInternalEnd(subscriptionId: number, at: number): Promise<boolean> {
    try {
      const sub = await this.d.subscriptionStore.get(subscriptionId);
      if (!sub || sub.status === "canceled") return false;
      if (sub.cancelAt === at) return true;
      await this.d.subscriptionStore.mutate(subscriptionId, null, this.actor, this.now(), async (_tx, s) => ({
        patch: { cancelAt: at },
        event: { kind: "cancel_scheduled" as const, before: { cancelAt: s.cancelAt }, after: { cancelAt: at, source: "stripe" }, reason: "Fin de las condiciones personalizadas sin sucesor: el servicio sigue sin cobro hasta su fecha" },
        result: null,
      }));
      return true;
    } catch (e) {
      opsLog("warn", "CommercialTerms", "billing_schedule_internal_end_failed", { subscriptionId, error: e instanceof Error ? e.name : "error" });
      return false;
    }
  }

  /** Aplica un fin aplazado: solo lectura de las licencias propias y fin de la suscripción interna. */
  private async finishEnd(row: TermsBillingRow, reason: string, effectiveAt?: number) {
    const effective = this.effectiveEnd(row, this.now(), effectiveAt);
    await this.suspendTenant(row.subscriptionId);
    await this.markLicences(row.subscriptionId, "read_only", `${reason} (suscripción #${row.subscriptionId}): solo lectura hasta ${new Date(effective + this.readOnly).toISOString().slice(0, 10)}, los datos se conservan`, effective + this.readOnly);
    await this.endInternal(row.subscriptionId, reason);
    await this.patch(row, { readOnlyUntil: effective + this.readOnly });
  }

  /**
   * Fecha EFECTIVA del fin: la registrada al programar la baja (`cancelAt`, o el fin del periodo pagado), nunca posterior a ahora (un fin
   * inmediato decidido en Stripe cuenta desde ahora). Así un evento atrasado no alarga los 30 días de solo lectura.
   */
  private effectiveEnd(row: TermsBillingRow, now: number, hint?: number): number {
    const registered = hint ?? row.cancelAt ?? row.currentPeriodEnd ?? now;
    return Math.min(registered, now);
  }

  /**
   * Conciliación del ACCESO: un fin ya consta (fila `canceled` con su solo lectura) pero la transición del tenant a suspendida pudo
   * fallar. Se reintenta (idempotente: nada si ya está suspendida; sin cargos, sin tocar fechas) salvo que la empresa tenga ya otro
   * cobro vivo (reactivada). Acotado a fines recientes.
   */
  async repairAccess(limit = 200): Promise<{ checked: number; repaired: number }> {
    const out = { checked: 0, repaired: 0 };
    if (!this.d.tenantAccess) return out;
    const horizon = this.now() - (this.readOnly + 60 * DAY);
    for (const row of await this.d.store.list({ status: ["canceled"], newestFirst: true, limit })) {
      if (row.readOnlyUntil === null || row.readOnlyUntil < horizon) continue;
      out.checked++;
      try {
        const sub = await this.d.subscriptionStore.get(row.subscriptionId);
        if (!sub?.tenantId) continue;
        // Otra contratación viva de la misma empresa y plataforma: la empresa se reactivó, no se vuelve a suspender (un pedido estándar
        // vigente lo comprueba `tenantAccess.keepsService`)
        if (await this.hasOtherLiveBilling(row.subscriptionId, sub.tenantId)) continue;
        if ((await this.d.tenantAccess.ended(sub.tenantId)) === "changed") out.repaired++;
      } catch {
        /* se reintenta en la siguiente pasada */
      }
    }
    return out;
  }

  /**
   * Fin en Stripe: la suscripción interna termina AHORA, aunque tenga renovaciones propias sin aplicar o su periodo
   * aún no haya vencido (Stripe ya no cobrará más). Se cierran sus partidas vivas; nada se borra.
   */
  private async endInternal(subscriptionId: number, reason = "Fin de la suscripción en Stripe") {
    try {
      const sub = await this.d.subscriptionStore.get(subscriptionId);
      if (!sub || sub.status === "canceled") return;
      const now = this.now();
      await this.d.subscriptionStore.mutate(subscriptionId, null, this.actor, now, async (tx, s) => {
        for (const i of await tx.items()) if (i.effectiveTo === null || i.effectiveTo > now) await tx.endItem(i.id, Math.max(i.effectiveFrom, now));
        return { patch: { status: "canceled" as const, canceledAt: now, cancelAt: s.cancelAt ?? now }, event: { kind: "canceled" as const, before: { status: s.status }, after: { canceledAt: now, source: "stripe" }, reason }, result: null };
      });
    } catch (e) {
      opsLog("warn", "CommercialTerms", "billing_end_internal_failed", { subscriptionId, error: e instanceof Error ? e.name : "error" });
    }
  }
}

/**
 * `/cp/v1/subscriptions/:id/terms/billing/…`: estado del cobro (lectura) y acciones expresas de un operador con el
 * permiso de precios personalizados: poner a cobrar, programar el fin y deshacerlo.
 */
export function createNegotiatedBillingRouter(svc: NegotiatedBillingService): Router {
  const r = express.Router();
  const id = z.coerce.number().int().positive();
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) =>
    fn(req, res).catch((e) => {
      if (e instanceof BillingStoreConflict) return void res.status(409).json({ error: "conflict", message: "Otra operación cambió el cobro de esta suscripción: inténtalo de nuevo" });
      if (e instanceof NegotiatedBillingError) return void res.status(e.code === "not_found" ? 404 : e.code === "unavailable" ? 503 : 409).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: "Petición no válida" });
      if (e instanceof StripeGatewayError) return void res.status(502).json({ error: "stripe_error", message: e.message });
      opsLog("error", "CommercialTerms", "billing_error", { error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  const actor = (req: Request) => {
    const a = getAuth(req)!.actor;
    return `${a.type}:${a.id}`;
  };
  r.get("/subscriptions/:id/terms/billing/stripe", requireScope("subscriptions:read"), wrap(async (req, res) => void res.json(await svc.status(id.parse(req.params.id)))));
  r.post("/subscriptions/:id/terms/billing/start", requireCustomPricing(), wrap(async (req, res) => void res.json(await svc.start(id.parse(req.params.id), actor(req)))));
  r.post("/subscriptions/:id/terms/billing/cancel", requireCustomPricing(), wrap(async (req, res) => void res.json(await svc.setCancel(id.parse(req.params.id), true, actor(req)))));
  r.post("/subscriptions/:id/terms/billing/resume", requireCustomPricing(), wrap(async (req, res) => void res.json(await svc.setCancel(id.parse(req.params.id), false, actor(req)))));
  return r;
}
