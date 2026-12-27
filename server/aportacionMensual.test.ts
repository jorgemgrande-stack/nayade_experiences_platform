/**
 * Aportaciones voluntarias MENSUALES (suscripción de Stripe): sin Stripe real; dobles de pasarela y de puertos.
 * Cubre el interruptor de empresa, la validación en servidor, el alta, las renovaciones (una fila por factura), el impago, la
 * cancelación, el aislamiento entre cuentas, los eventos repetidos, los correos y que la modalidad puntual sigue igual.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { StripeAccountFacts } from "../shared/paymentAccounts";
import type { ConnectConfig } from "./paymentsConnect/config";
import {
  SUBSCRIPTION_EVENT_TYPES,
  cancelContributionSubscription,
  connectAccount,
  handleConnectEvent,
  refreshAccount,
  setOnlineEnabled,
  startContributionCheckout,
  type ConnectEvent,
  type ContributionPort,
  type ContributionSubscriptionPort,
  type PaymentIncident,
  type PaymentsDeps,
} from "./paymentsConnect/service";
import { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex, MemoryPaymentStore } from "./paymentsConnect/testing";
import { cancelInstructions, contributionSubscriptionEmail } from "./paymentsConnect/contributionSubscriptionPort";
import { createBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { monthlyText } from "../shared/contributionAmounts";

const h = vi.hoisted(() => ({ setting: "" as string, calls: [] as string[], deps: null as unknown }));
vi.mock("./config", () => ({ getSystemSetting: async (_k: string, d: string) => h.setting || d, getBusinessEmail: async () => "" }));
vi.mock("./_core/tenant", () => ({ isMultiTenant: () => true, getTenantIdOrDefault: () => "acme" }));
vi.mock("./_core/publicUrl", () => ({ getTrustedBaseUrl: () => "https://acme.example" }));
vi.mock("./paymentsConnect/config", () => ({ connectConfigState: () => ({ problem: null }) }));
vi.mock("./paymentsConnect/activeConfig", () => ({ activeConnectConfig: async () => ({ mode: "test", apiKey: "rk_test_x", webhookSecret: "whsec_x" }) }));
vi.mock("./paymentsConnect/runtime", () => ({ realPaymentsDeps: () => h.deps }));
vi.mock("./paymentsConnect/publicApi", () => ({
  stripeAvailableForPublic: async () => true,
  translatePaymentsError: (e: unknown) => {
    throw e;
  },
}));
vi.mock("./contributionsDb", async (orig) => ({
  ...(await orig<typeof import("./contributionsDb")>()),
  insertContribution: async () => void h.calls.push("insertContribution"),
  attachContributionSession: async () => void h.calls.push("attachContributionSession"),
  markContributionClosed: async () => void h.calls.push("markContributionClosed"),
}));
vi.mock("./contributionSubscriptionsDb", () => ({
  insertSubscription: async () => void h.calls.push("insertSubscription"),
  attachSubscriptionSession: async () => void h.calls.push("attachSubscriptionSession"),
  closeSubscriptionIntent: async () => void h.calls.push("closeSubscriptionIntent"),
}));

const CONFIG: ConnectConfig = { mode: "test", apiKey: "rk_test_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
const ACCT = "acct_1TestEmpresa0001";
const OTHER = "acct_1OtraEmpresa0002";
const SUB = "sub_test_1";
const REF = "AP-mensual0001";
const facts: StripeAccountFacts = { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [], disabledReason: null };

type SubRow = { reference: string; status: string; stripeId: string | null; amountCents: number; cancelAtPeriodEnd: boolean; lastFailedInvoice: string | null; mailed: Set<string> };

/** Puerto en memoria con la semántica de las tablas (una fila por factura; avisos una sola vez). */
class MemSubs implements ContributionSubscriptionPort {
  subs = new Map<string, SubRow>();
  payments: Array<{ invoiceId: string; amountCents: number; paymentIntent: string | null; chargeId: string | null; reference: string }> = [];
  mails: string[] = [];
  incidents: Array<{ reference: string; kind: string }> = [];
  seed(reference: string, amountCents = 2500) {
    this.subs.set(reference, { reference, status: "pending", stripeId: null, amountCents, cancelAtPeriodEnd: false, lastFailedInvoice: null, mailed: new Set() });
  }
  private byStripe(id: string) {
    return Array.from(this.subs.values()).find((s) => s.stripeId === id) ?? null;
  }
  private mail(s: SubRow, kind: string, key = kind) {
    if (s.mailed.has(key)) return;
    s.mailed.add(key);
    this.mails.push(`${kind}:${s.reference}`);
  }
  async applyStarted(reference: string, p: { subscriptionId: string | null; invoiceId: string | null; amountCents: number; paymentIntent: string | null }) {
    const s = this.subs.get(reference);
    if (!s) throw new Error("no existe");
    if (s.status === "pending") Object.assign(s, { status: "active", stripeId: p.subscriptionId });
    if (p.invoiceId && !this.payments.some((x) => x.invoiceId === p.invoiceId)) this.payments.push({ invoiceId: p.invoiceId, amountCents: p.amountCents, paymentIntent: p.paymentIntent, chargeId: null, reference });
    this.mail(s, "started");
  }
  async applyIntentClosed(reference: string, status: "expired" | "failed") {
    const s = this.subs.get(reference);
    if (s?.status === "pending") s.status = status;
  }
  async applyRenewal(subscriptionId: string, p: { invoiceId: string; amountCents: number; paymentIntent: string | null; chargeId: string | null; first: boolean }) {
    const s = this.byStripe(subscriptionId);
    if (!s) return "unknown" as const;
    const ex = this.payments.find((x) => x.invoiceId === p.invoiceId);
    if (ex) {
      ex.paymentIntent ??= p.paymentIntent;
      ex.chargeId ??= p.chargeId;
      return "duplicate" as const;
    }
    this.payments.push({ invoiceId: p.invoiceId, amountCents: p.amountCents, paymentIntent: p.paymentIntent, chargeId: p.chargeId, reference: s.reference });
    if (s.status === "past_due") s.status = "active";
    if (!p.first) this.mail(s, "renewal", `renewal:${p.invoiceId}`);
    return "recorded" as const;
  }
  async applyPaymentFailed(subscriptionId: string, p: { invoiceId: string }) {
    const s = this.byStripe(subscriptionId);
    if (!s) return "unknown" as const;
    if (s.lastFailedInvoice === p.invoiceId) return "duplicate" as const;
    s.lastFailedInvoice = p.invoiceId;
    s.status = "past_due";
    this.mail(s, "failed", `failed:${p.invoiceId}`);
    return "applied" as const;
  }
  async applyState(subscriptionId: string, p: { status: "active" | "past_due" | "canceled"; cancelAtPeriodEnd: boolean }) {
    const s = this.byStripe(subscriptionId);
    if (!s) return "unknown" as const;
    if (s.status !== "canceled") Object.assign(s, { status: p.status, cancelAtPeriodEnd: p.cancelAtPeriodEnd });
    if (p.status === "canceled" || p.cancelAtPeriodEnd) this.mail(s, "canceled");
    return "applied" as const;
  }
  async findPayment(p: { paymentIntent: string | null; chargeId: string | null }) {
    const x = this.payments.find((y) => (p.paymentIntent && y.paymentIntent === p.paymentIntent) || (p.chargeId && y.chargeId === p.chargeId));
    return x ? { reference: x.reference, chargedCents: x.amountCents } : null;
  }
  async applyIncident(reference: string, incident: PaymentIncident) {
    this.incidents.push({ reference, kind: incident.kind });
  }
  async getForCancel(reference: string) {
    const s = this.subs.get(reference);
    return s ? { status: s.status, stripeSubscriptionId: s.stripeId } : null;
  }
  async applyCancelRequested(reference: string, p: { atPeriodEnd: boolean }) {
    const s = this.subs.get(reference)!;
    if (p.atPeriodEnd) s.cancelAtPeriodEnd = true;
    else s.status = "canceled";
    this.mail(s, "canceled");
  }
}

class FakeContributions implements ContributionPort {
  paid: string[] = [];
  async applyPaid(reference: string) {
    this.paid.push(reference);
  }
  async applyFailed() {}
  async applyExpired() {}
  async applyIncident() {}
}

async function setup() {
  const store = new MemoryPaymentStore();
  const gateway = new FakeConnectGateway(ACCT);
  const subs = new MemSubs();
  const contributions = new FakeContributions();
  const quotes = new FakeQuotes({ id: 1, token: "t".repeat(40), total: "1.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: "Q", email: null, currency: "EUR" });
  const d: PaymentsDeps = { store, gateway, config: CONFIG, quotes, shop: new FakeShop(), contributions, contributionSubscriptions: subs, index: new MemoryAccountIndex(), tenantId: "acme", now: () => 1_700_000_000_000 };
  await connectAccount(d, { returnUrl: "https://x/r", refreshUrl: "https://x/f", by: "admin" });
  gateway.accountFacts = facts;
  await refreshAccount(d, "admin");
  await setOnlineEnabled(d, "test", true, "admin");
  return { store, gateway, subs, contributions, d };
}

const startMonthly = (d: PaymentsDeps, amountCents = 2500, reference = REF) =>
  startContributionCheckout(d, { reference, amountCents, description: "Aportación voluntaria mensual · 25 €", email: "ana@example.com", locale: "es", successUrl: "https://x/es/gracias", cancelUrl: "https://x/es/aportar?cancelado=1", recurring: true });

const meta = (extra: Record<string, unknown> = {}) => ({ tenant_id: "acme", merchant_order: REF, kind: "contribution_subscription", ...extra });
const sessionDone = (sessionId: string, over: Record<string, unknown> = {}, id = "evt_sess"): ConnectEvent => ({
  id, type: "checkout.session.completed", livemode: false, account: ACCT,
  data: { object: { id: sessionId, mode: "subscription", payment_status: "paid", amount_total: 2500, currency: "eur", payment_intent: null, subscription: SUB, customer: "cus_1", invoice: "in_1", ...over } },
});
const invoicePaid = (invoiceId: string, id: string, over: Record<string, unknown> = {}, account = ACCT): ConnectEvent => ({
  id, type: "invoice.paid", livemode: false, account, created: 1_700_100_000,
  data: { object: { id: invoiceId, subscription: SUB, amount_paid: 2500, currency: "eur", billing_reason: "subscription_cycle", payment_intent: `pi_${invoiceId}`, parent: { subscription_details: { metadata: meta() } }, ...over } },
});
const subEvent = (type: string, id: string, over: Record<string, unknown> = {}, account = ACCT): ConnectEvent => ({
  id, type, livemode: false, account, data: { object: { id: SUB, status: "active", cancel_at_period_end: false, metadata: meta(), ...over } },
});

async function activeSub() {
  const s = await setup();
  s.subs.seed(REF);
  const { sessionId } = await startMonthly(s.d);
  await handleConnectEvent(s.d, sessionDone(sessionId));
  return { ...s, sessionId };
}

describe("aportación mensual: apertura del pago en Stripe", () => {
  it("abre una sesión en modo suscripción mensual con los metadatos de empresa y referencia, e idempotencia propia", async () => {
    const s = await setup();
    const r = await startMonthly(s.d);
    const sent = s.gateway.sessions[0];
    expect(sent).toMatchObject({ amountCents: 2500, currency: "eur", recurring: { interval: "month" } });
    expect(sent.metadata).toMatchObject({ tenant_id: "acme", merchant_order: REF, kind: "contribution_subscription" });
    expect(sent.idempotencyKey).toContain("contribm-");
    expect(sent.idempotencyKey).toContain(REF);
    expect(await s.store.getCheckout(r.sessionId)).toMatchObject({ kind: "contribution_subscription", merchantOrder: REF, quoteId: null, amountCents: 2500, status: "pending" });
  });
  it("la aportación puntual NO lleva recurrencia y sigue siendo kind «contribution»", async () => {
    const s = await setup();
    const r = await startContributionCheckout(s.d, { reference: "AP-puntual0001", amountCents: 7500, description: "x", email: "a@example.com", locale: "de", successUrl: "https://x/ok", cancelUrl: "https://x/no" });
    expect(s.gateway.sessions[0].recurring).toBeUndefined();
    expect(s.gateway.sessions[0].metadata.kind).toBe("contribution");
    expect((await s.store.getCheckout(r.sessionId))?.kind).toBe("contribution");
  });
  it("importe inválido: no se abre ninguna sesión", async () => {
    const s = await setup();
    for (const bad of [0, 49, 75.5, -1, 100_000_000]) await expect(startMonthly(s.d, bad)).rejects.toMatchObject({ code: "bad_amount" });
    expect(s.gateway.sessions).toHaveLength(0);
  });
});

describe("aportación mensual: ajuste de empresa en el servidor (startContribution)", () => {
  beforeEach(() => {
    h.setting = "";
    h.calls = [];
  });
  async function api() {
    const s = await setup();
    h.deps = s.d;
    const mod = await import("./paymentsConnect/contributionApi");
    return { ...s, mod };
  }
  const base = { amountCents: 2500, name: "Ana", email: "ana@example.com", locale: "es" as const };

  it("con el ajuste apagado (por defecto) rechaza «recurring» sin tocar la base ni Stripe", async () => {
    const { mod, gateway } = await api();
    await expect(mod.startContribution({ ...base, recurring: true, recurringConsent: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(gateway.sessions).toHaveLength(0);
    expect(h.calls).toEqual([]);
    expect(await mod.contributionsMonthlyEnabled()).toBe(false);
  });
  it("con el ajuste encendido exige la casilla expresa de confirmación", async () => {
    h.setting = "true";
    const { mod, gateway } = await api();
    await expect(mod.startContribution({ ...base, recurring: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(mod.startContribution({ ...base, recurring: true, recurringConsent: false })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(gateway.sessions).toHaveLength(0);
  });
  it("con el ajuste encendido y la casilla marcada abre la suscripción y registra la suscripción (no una aportación puntual)", async () => {
    h.setting = "true";
    const { mod, gateway } = await api();
    const r = await mod.startContribution({ ...base, recurring: true, recurringConsent: true });
    expect(r.url).toContain("checkout.stripe.test");
    expect(gateway.sessions[0].recurring).toEqual({ interval: "month" });
    expect(h.calls).toEqual(["insertSubscription", "attachSubscriptionSession"]);
  });
  it("el importe se valida igual en la modalidad mensual (entero en céntimos)", async () => {
    h.setting = "true";
    const { mod, gateway } = await api();
    await expect(mod.startContribution({ ...base, amountCents: 20, recurring: true, recurringConsent: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(mod.startContribution({ ...base, amountCents: 25.5, recurring: true, recurringConsent: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(gateway.sessions).toHaveLength(0);
  });
  it("la aportación puntual sigue igual: no mira el ajuste mensual ni toca las suscripciones", async () => {
    const { mod, gateway } = await api();
    await mod.startContribution(base);
    expect(gateway.sessions[0].recurring).toBeUndefined();
    expect(h.calls).toEqual(["insertContribution", "attachContributionSession"]);
  });
  it("si Stripe falla, la suscripción queda marcada como fallida", async () => {
    h.setting = "true";
    const { mod, gateway } = await api();
    gateway.createCheckoutSession = async () => {
      throw new Error("stripe");
    };
    await expect(mod.startContribution({ ...base, recurring: true, recurringConsent: true })).rejects.toThrow();
    expect(h.calls).toEqual(["insertSubscription", "closeSubscriptionIntent"]);
  });
});

describe("aportación mensual: alta por webhook", () => {
  it("checkout.session.completed activa la suscripción UNA vez y registra el primer cobro", async () => {
    const s = await activeSub();
    expect(s.subs.subs.get(REF)).toMatchObject({ status: "active", stripeId: SUB });
    expect(s.subs.payments).toHaveLength(1);
    expect(s.subs.payments[0]).toMatchObject({ invoiceId: "in_1", amountCents: 2500 });
    expect(s.subs.mails).toEqual([`started:${REF}`]);
    expect(s.contributions.paid).toHaveLength(0);
  });
  it("el mismo evento repetido no duplica nada (evento duplicado)", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, sessionDone(s.sessionId))).toBe("duplicate");
    expect(s.subs.payments).toHaveLength(1);
    expect(s.subs.mails).toHaveLength(1);
  });
  it("un importe distinto al de la sesión no se aplica", async () => {
    const s = await setup();
    s.subs.seed(REF);
    const { sessionId } = await startMonthly(s.d);
    expect(await handleConnectEvent(s.d, sessionDone(sessionId, { amount_total: 100 }))).toBe("amount_mismatch");
    expect(s.subs.subs.get(REF)!.status).toBe("pending");
  });
  it("sin pago efectivo no se activa", async () => {
    const s = await setup();
    s.subs.seed(REF);
    const { sessionId } = await startMonthly(s.d);
    expect(await handleConnectEvent(s.d, sessionDone(sessionId, { payment_status: "unpaid" }))).toBe("ignored");
    expect(s.subs.subs.get(REF)!.status).toBe("pending");
  });
  it("el evento de otra cuenta queda aislado y no activa nada", async () => {
    const s = await setup();
    s.subs.seed(REF);
    const { sessionId } = await startMonthly(s.d);
    expect(await handleConnectEvent(s.d, { ...sessionDone(sessionId), account: OTHER })).toBe("isolated");
    expect(s.subs.subs.get(REF)!.status).toBe("pending");
  });
  it("sesión caducada: la suscripción pendiente queda «expired»", async () => {
    const s = await setup();
    s.subs.seed(REF);
    const { sessionId } = await startMonthly(s.d);
    await handleConnectEvent(s.d, { id: "evt_exp", type: "checkout.session.expired", livemode: false, account: ACCT, data: { object: { id: sessionId } } });
    expect(s.subs.subs.get(REF)!.status).toBe("expired");
  });
  it("si falla el registro, se puede reintentar y no queda a medias", async () => {
    const s = await setup();
    s.subs.seed(REF);
    const { sessionId } = await startMonthly(s.d);
    const original = s.subs.applyStarted.bind(s.subs);
    let boom = true;
    s.subs.applyStarted = async (...a: Parameters<MemSubs["applyStarted"]>) => {
      if (boom) {
        boom = false;
        throw new Error("fallo");
      }
      return original(...a);
    };
    await expect(handleConnectEvent(s.d, sessionDone(sessionId))).rejects.toThrow();
    expect((await s.store.getCheckout(sessionId))?.status).toBe("pending");
    expect(await handleConnectEvent(s.d, sessionDone(sessionId))).toBe("applied");
    expect(s.subs.payments).toHaveLength(1);
  });
});

describe("aportación mensual: renovaciones (invoice.paid)", () => {
  it("crea una fila por cobro y el correo de renovación; el mismo evento o la misma factura no la repiten", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, invoicePaid("in_2", "evt_i2"))).toBe("applied");
    expect(s.subs.payments.map((p) => p.invoiceId)).toEqual(["in_1", "in_2"]);
    expect(s.subs.mails).toEqual([`started:${REF}`, `renewal:${REF}`]);
    expect(await handleConnectEvent(s.d, invoicePaid("in_2", "evt_i2"))).toBe("duplicate");
    expect(await handleConnectEvent(s.d, invoicePaid("in_2", "evt_i2_bis"))).toBe("duplicate");
    expect(s.subs.payments).toHaveLength(2);
    expect(s.subs.mails).toHaveLength(2);
  });
  it("la factura del primer cobro (subscription_create) no duplica la fila del alta ni repite el correo; completa su payment_intent", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, invoicePaid("in_1", "evt_i1", { billing_reason: "subscription_create" }))).toBe("duplicate");
    expect(s.subs.payments).toHaveLength(1);
    expect(s.subs.payments[0].paymentIntent).toBe("pi_in_1");
    expect(s.subs.mails).toHaveLength(1);
  });
  it("una factura de otra cuenta queda aislada", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, invoicePaid("in_9", "evt_other", {}, OTHER))).toBe("isolated");
    expect(s.subs.payments).toHaveLength(1);
  });
  it("una suscripción que NO es de una aportación (sin nuestro metadato) se ignora", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, invoicePaid("in_x", "evt_x", { subscription: "sub_ajena", parent: { subscription_details: { metadata: {} } } }))).toBe("ignored");
    expect(s.subs.payments).toHaveLength(1);
  });
  it("una suscripción de otra empresa (metadato de otra empresa) queda aislada", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, invoicePaid("in_y", "evt_y", { parent: { subscription_details: { metadata: meta({ tenant_id: "otra" }) } } }))).toBe("isolated");
    expect(s.subs.payments).toHaveLength(1);
  });
  it("una factura nuestra de una suscripción aún desconocida lanza (Stripe reintenta) y luego se aplica", async () => {
    const s = await setup();
    s.subs.seed(REF);
    const { sessionId } = await startMonthly(s.d);
    await expect(handleConnectEvent(s.d, invoicePaid("in_2", "evt_early"))).rejects.toThrow();
    await handleConnectEvent(s.d, sessionDone(sessionId));
    expect(await handleConnectEvent(s.d, invoicePaid("in_2", "evt_early"))).toBe("applied");
    expect(s.subs.payments.map((p) => p.invoiceId)).toEqual(["in_1", "in_2"]);
  });
  it("facturas de importe cero no se registran", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, invoicePaid("in_0", "evt_0", { amount_paid: 0 }))).toBe("ignored");
    expect(s.subs.payments).toHaveLength(1);
  });
});

describe("aportación mensual: pago fallido y cancelación", () => {
  it("invoice.payment_failed marca el impago y avisa una sola vez por factura; un cobro posterior la reactiva", async () => {
    const s = await activeSub();
    const failed = (id: string, inv: string): ConnectEvent => ({ id, type: "invoice.payment_failed", livemode: false, account: ACCT, data: { object: { id: inv, subscription: SUB, amount_due: 2500, parent: { subscription_details: { metadata: meta() } } } } });
    expect(await handleConnectEvent(s.d, failed("evt_f1", "in_3"))).toBe("applied");
    expect(s.subs.subs.get(REF)!.status).toBe("past_due");
    expect(await handleConnectEvent(s.d, failed("evt_f2", "in_3"))).toBe("duplicate");
    expect(s.subs.mails.filter((m) => m.startsWith("failed"))).toHaveLength(1);
    await handleConnectEvent(s.d, invoicePaid("in_3", "evt_ok"));
    expect(s.subs.subs.get(REF)!.status).toBe("active");
  });
  it("customer.subscription.deleted la cancela y avisa; no se reabre con una actualización posterior", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, subEvent("customer.subscription.deleted", "evt_del", { status: "canceled" }))).toBe("applied");
    expect(s.subs.subs.get(REF)!.status).toBe("canceled");
    expect(s.subs.mails.filter((m) => m.startsWith("canceled"))).toHaveLength(1);
    await handleConnectEvent(s.d, subEvent("customer.subscription.updated", "evt_upd", { status: "active" }));
    expect(s.subs.subs.get(REF)!.status).toBe("canceled");
  });
  it("customer.subscription.updated con cancelación programada la marca y avisa una vez", async () => {
    const s = await activeSub();
    await handleConnectEvent(s.d, subEvent("customer.subscription.updated", "evt_prog", { cancel_at_period_end: true }));
    expect(s.subs.subs.get(REF)).toMatchObject({ status: "active", cancelAtPeriodEnd: true });
    expect(s.subs.mails.filter((m) => m.startsWith("canceled"))).toHaveLength(1);
  });
  it("un estado de otra cuenta queda aislado", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, subEvent("customer.subscription.deleted", "evt_o", { status: "canceled" }, OTHER))).toBe("isolated");
    expect(s.subs.subs.get(REF)!.status).toBe("active");
  });
  it("Cancelar suscripción (panel): al final del periodo o ya, en Stripe y después en local; repetirla no hace nada", async () => {
    const s = await activeSub();
    expect(await cancelContributionSubscription(s.d, { reference: REF, atPeriodEnd: true })).toMatchObject({ cancelAtPeriodEnd: true });
    expect(s.gateway.cancellations).toEqual([{ accountId: ACCT, subscriptionId: SUB, atPeriodEnd: true }]);
    expect(s.subs.subs.get(REF)!.cancelAtPeriodEnd).toBe(true);
    await cancelContributionSubscription(s.d, { reference: REF, atPeriodEnd: false });
    expect(s.subs.subs.get(REF)!.status).toBe("canceled");
    const before = s.gateway.cancellations.length;
    await cancelContributionSubscription(s.d, { reference: REF, atPeriodEnd: false });
    expect(s.gateway.cancellations).toHaveLength(before);
    expect(s.subs.mails.filter((m) => m.startsWith("canceled"))).toHaveLength(1);
  });
  it("si Stripe falla al cancelar, no se marca nada en local", async () => {
    const s = await activeSub();
    s.gateway.failCancel = true;
    await expect(cancelContributionSubscription(s.d, { reference: REF, atPeriodEnd: false })).rejects.toThrow();
    expect(s.subs.subs.get(REF)!.status).toBe("active");
  });
  it("una suscripción inexistente o aún no activa no se puede cancelar", async () => {
    const s = await setup();
    s.subs.seed("AP-pendiente01");
    await expect(cancelContributionSubscription(s.d, { reference: "AP-noexiste001", atPeriodEnd: true })).rejects.toThrow();
    await expect(cancelContributionSubscription(s.d, { reference: "AP-pendiente01", atPeriodEnd: true })).rejects.toThrow();
  });
});

describe("aportación mensual: reembolsos y disputas de un cobro de suscripción", () => {
  it("se localizan por payment_intent (renovación) y quedan registrados como en la puntual", async () => {
    const s = await activeSub();
    await handleConnectEvent(s.d, invoicePaid("in_2", "evt_i2"));
    const refund = (id: string, extra: Record<string, unknown>): ConnectEvent => ({ id, type: "charge.refunded", livemode: false, account: ACCT, data: { object: { id: "ch_2", payment_intent: "pi_in_2", amount: 2500, currency: "eur", ...extra } } });
    expect(await handleConnectEvent(s.d, refund("evt_r1", { amount_refunded: 2500, refunded: true }))).toBe("refunded");
    expect(await handleConnectEvent(s.d, refund("evt_r2", { amount_refunded: 1000, refunded: false }))).toBe("partial_refund");
    expect(s.subs.incidents).toEqual([{ reference: REF, kind: "refund_full" }, { reference: REF, kind: "refund_partial" }]);
    const dispute: ConnectEvent = { id: "evt_d", type: "charge.dispute.created", livemode: false, account: ACCT, data: { object: { id: "dp_1", charge: "ch_2", payment_intent: "pi_in_2", reason: "fraudulent" } } };
    expect(await handleConnectEvent(s.d, dispute)).toBe("dispute_open");
  });
  it("un reembolso de un cobro desconocido se ignora y de otra cuenta queda aislado", async () => {
    const s = await activeSub();
    expect(await handleConnectEvent(s.d, { id: "evt_r", type: "charge.refunded", livemode: false, account: ACCT, data: { object: { id: "ch_x", payment_intent: "pi_x", amount_refunded: 100 } } })).toBe("ignored");
    expect(await handleConnectEvent(s.d, { id: "evt_r3", type: "charge.refunded", livemode: false, account: OTHER, data: { object: { id: "ch_x", payment_intent: "pi_in_1", amount_refunded: 100 } } })).toBe("isolated");
    expect(s.subs.incidents).toHaveLength(0);
  });
  it("sin el puerto de suscripciones (entorno sin soporte) un evento nuestro no se da por aplicado", async () => {
    const s = await activeSub();
    const sin: PaymentsDeps = { ...s.d, contributionSubscriptions: undefined };
    await expect(handleConnectEvent(sin, invoicePaid("in_5", "evt_sin"))).rejects.toThrow();
  });
});

describe("aportación mensual: lista de eventos del webhook", () => {
  it("los cuatro eventos de suscripción se procesan (no se ignoran por tipo)", async () => {
    expect([...SUBSCRIPTION_EVENT_TYPES]).toEqual(["invoice.paid", "invoice.payment_failed", "customer.subscription.updated", "customer.subscription.deleted"]);
    const s = await setup();
    for (const t of SUBSCRIPTION_EVENT_TYPES) {
      const o = await handleConnectEvent(s.d, { id: `evt_${t}`, type: t, livemode: false, account: ACCT, data: { object: { id: "x" } } });
      expect(o).toBe("ignored");
    }
    expect(await handleConnectEvent(s.d, { id: "evt_cr", type: "invoice.created", livemode: false, account: ACCT, data: { object: {} } })).toBe("ignored");
  });
  it("está documentado en el runbook de cobros", () => {
    const doc = readFileSync("docs/runbooks/COBROS_STRIPE_EMPRESA.md", "utf8");
    for (const t of SUBSCRIPTION_EVENT_TYPES) expect(doc).toContain(t);
  });
});

describe("aportación mensual: correos ES/DE", () => {
  const c = { name: "Ana", amountCents: 2550 };
  const kinds = ["started", "renewal", "failed", "canceled"] as const;
  it("existen en alemán y en español, con el importe y sin carácter benéfico ni fiscal", () => {
    for (const locale of ["de", "es"] as const) {
      for (const k of kinds) {
        const m = contributionSubscriptionEmail(k, { ...c, locale }, "Acme");
        expect(m.subject.length).toBeGreaterThan(5);
        expect(JSON.stringify(m)).not.toMatch(/deducib|Spendenquittung|desgrav|benéfic|wohltät/i);
      }
      expect(contributionSubscriptionEmail("started", { ...c, locale }, "Acme").paragraphs.join(" ")).toMatch(/25,50/);
    }
    expect(contributionSubscriptionEmail("started", { ...c, locale: "de" }, "Acme").subject).toBe("Danke für deinen monatlichen Beitrag");
    expect(contributionSubscriptionEmail("started", { ...c, locale: "es" }, "Acme").subject).toBe("Gracias por tu aportación mensual");
  });
  it("cada correo de aportación mensual explica cómo cancelar (sin portal: responder al correo o escribir a la empresa)", () => {
    for (const locale of ["de", "es"] as const) {
      for (const k of ["started", "renewal", "failed"] as const) {
        const txt = contributionSubscriptionEmail(k, { ...c, locale }, "Acme", { contact: "hola@acme.example" }).paragraphs.join(" ");
        expect(txt).toContain("hola@acme.example");
        expect(txt).toMatch(locale === "de" ? /antworte einfach auf diese E-Mail/ : /responde a este correo/);
      }
      expect(cancelInstructions(locale)).not.toMatch(/portal|@/);
    }
  });
  it("el correo de cancelación distingue la programada (con fecha) de la ya efectiva", () => {
    const end = Date.UTC(2027, 0, 15, 12);
    const prog = contributionSubscriptionEmail("canceled", { ...c, locale: "es" }, "Acme", { atPeriodEnd: true, periodEnd: end }).paragraphs[0];
    expect(prog).toMatch(/15 de enero de 2027/);
    expect(contributionSubscriptionEmail("canceled", { ...c, locale: "es" }, "Acme", {}).paragraphs[0]).toMatch(/No se realizarán más cobros/);
    expect(contributionSubscriptionEmail("canceled", { ...c, locale: "de" }, "Acme", { atPeriodEnd: true, periodEnd: end }).paragraphs[0]).toMatch(/15\. Januar 2027/);
  });
});

describe("aportación mensual: bloque, formulario y textos", () => {
  it("el módulo trae la opción apagada: los campos opcionales no van en los datos iniciales", () => {
    const d = createBlock("contribution").data as Record<string, unknown>;
    for (const k of ["monthlyEnabled", "monthlyChoiceLabel", "onceLabel", "monthlyLabel", "monthlyInfo", "monthlyConsentLabel", "monthlyConsentMessage", "monthlyPayLabel"]) expect(k in d, k).toBe(false);
  });
  it("«on» sobrevive al saneado y «off» (por defecto) no se guarda", () => {
    const data = createBlock("contribution").data as Record<string, unknown>;
    const on = normalizeBlocks([{ ...createBlock("contribution"), data: { ...data, monthlyEnabled: "on", monthlyInfo: "Texto propio {amount}" } }]);
    expect((on[0].data as Record<string, unknown>).monthlyEnabled).toBe("on");
    expect((on[0].data as Record<string, unknown>).monthlyInfo).toBe("Texto propio {amount}");
    const off = normalizeBlocks([{ ...createBlock("contribution"), data: { ...data, monthlyEnabled: "off" } }]);
    expect("monthlyEnabled" in (off[0].data as Record<string, unknown>)).toBe(false);
  });
  it("los textos de serie existen en alemán y español, con el importe en el botón, y el bloque puede sobrescribirlos", () => {
    expect(monthlyText({}, "es", "payLabel", "25 €")).toBe("Aportar 25 € al mes");
    expect(monthlyText({}, "de", "payLabel", "25 €")).toBe("Monatlich 25 € beitragen");
    expect(monthlyText({}, "de", "payLabelOnce", "25 €")).toBe("Einmalig 25 € beitragen");
    expect(monthlyText({}, "es", "onceLabel")).toBe("Una sola vez");
    expect(monthlyText({}, "es", "monthlyLabel")).toBe("Cada mes");
    expect(monthlyText({}, "de", "onceLabel")).toBe("Einmalig");
    expect(monthlyText({}, "de", "monthlyLabel")).toBe("Monatlich");
    expect(monthlyText({}, "es", "consentLabel", "25 €")).toBe("Autorizo una aportación mensual recurrente por el importe seleccionado. Podré cancelarla en cualquier momento.");
    expect(monthlyText({}, "de", "consentLabel", "25 €")).toMatch(/wiederkehrenden monatlichen Beitrag.*jederzeit kündigen/);
    expect(monthlyText({}, "es", "note")).toMatch(/mensual.*cancel/i);
    expect(monthlyText({}, "de", "note")).toMatch(/monatliche.*kündig/i);
    expect(monthlyText({}, "es", "info", "25 €")).toMatch(/25 €.*cada mes.*automática.*cancel/);
    expect(monthlyText({}, "de", "info", "25 €")).toMatch(/jeden Monat.*automatisch.*kündigen/);
    expect(monthlyText({ monthlyPayLabel: "Dar {amount}/mes" }, "es", "payLabel", "25 €")).toBe("Dar 25 €/mes");
    for (const lang of ["de", "es"] as const) for (const k of ["choiceLabel", "onceLabel", "monthlyLabel", "info", "consentLabel", "consentMessage", "payLabel", "payLabelOnce", "note"] as const) expect(monthlyText({}, lang, k)).not.toMatch(k === "note" ? /indira|quantum|soul ?rise/i : /indira|quantum|soul ?rise|reserva/i);
  });
  it("el formulario deja «una vez» elegido de entrada, exige la casilla y envía recurring solo en la modalidad mensual", () => {
    const src = readFileSync("client/src/components/site/ContributionForm.tsx", "utf8");
    expect(src).toContain('useState<"once" | "monthly">("once")');
    expect(src).toContain('data.monthlyEnabled === "on"');
    expect(src).toContain("avail.data?.monthlyAvailable === true");
    expect(src).toContain("if (monthly && !consent)");
    expect(src).toContain("recurring: true, recurringConsent: true");
    expect(src).toContain('type="checkbox"');
  });
  it("el router acepta recurring y el servidor comprueba el ajuste de empresa, apagado por defecto", () => {
    const router = readFileSync("server/routers/contributions.ts", "utf8");
    expect(router).toContain("recurring: z.boolean().optional()");
    expect(router).toContain("amountCents: z.number().int().min(CONTRIBUTION_MIN_CENTS).max(CONTRIBUTION_MAX_CENTS)");
    const api = readFileSync("server/paymentsConnect/contributionApi.ts", "utf8");
    expect(api).toContain("contributions_monthly_enabled");
    expect(api).toContain('getSystemSetting(CONTRIBUTIONS_MONTHLY_SETTING, "")');
  });
});

describe("aportación mensual: migración 0108", () => {
  const up = readFileSync("db/migrations/0108_contribution_subscriptions.sql", "utf8");
  const down = readFileSync("db/migrations/0108_contribution_subscriptions.down.sql", "utf8");
  it("es aditiva (tablas nuevas y ampliación reversible del CHECK) y su reversión la deshace", () => {
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS contribution_subscriptions/);
    expect(up).toMatch(/CREATE TABLE IF NOT EXISTS contribution_payments/);
    expect(up).toMatch(/UNIQUE KEY uq_contribution_payments_invoice \(invoice_id\)/);
    expect(up).toContain("'contribution_subscription'");
    expect(up).not.toMatch(/DROP TABLE|TRUNCATE|DELETE FROM/i);
    expect(down).toMatch(/kind IN \('quote','shop_order','contribution'\)/);
    expect(down).toMatch(/DROP TABLE IF EXISTS contribution_payments/);
    expect(down).toMatch(/DROP TABLE IF EXISTS contribution_subscriptions/);
  });
});
