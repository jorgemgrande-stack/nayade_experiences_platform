import { describe, expect, it } from "vitest";
import type { StripeAccountFacts } from "../shared/paymentAccounts";
import type { ConnectConfig } from "./paymentsConnect/config";
import { connectAccount, handleConnectEvent, refreshAccount, setOnlineEnabled, startContributionCheckout, type ConnectEvent, type ContributionPort, type PaymentIncident, type PaymentsDeps } from "./paymentsConnect/service";
import { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex, MemoryPaymentStore } from "./paymentsConnect/testing";
import { contributionEmail } from "./paymentsConnect/contributionPort";

const CONFIG: ConnectConfig = { mode: "test", apiKey: "rk_test_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
const ACCT = "acct_1TestQuantum0001";
const OTHER = "acct_1OtraEmpresa0002";
const REF = "AP-abc123def456";
const PI = "pi_test_contrib_1";
const facts: StripeAccountFacts = { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [], disabledReason: null };

class FakeContributions implements ContributionPort {
  paid: Array<{ reference: string; amountCents: number; paymentIntent: string | null }> = [];
  failed: string[] = [];
  expired: string[] = [];
  incidents: Array<{ reference: string; incident: PaymentIncident }> = [];
  async applyPaid(reference: string, p: { amountCents: number; paymentIntent: string | null }) {
    this.paid.push({ reference, amountCents: p.amountCents, paymentIntent: p.paymentIntent });
  }
  async applyFailed(reference: string) {
    this.failed.push(reference);
  }
  async applyExpired(reference: string) {
    this.expired.push(reference);
  }
  async applyIncident(reference: string, incident: PaymentIncident) {
    this.incidents.push({ reference, incident });
  }
}

async function setup(online = true) {
  const store = new MemoryPaymentStore();
  const gateway = new FakeConnectGateway(ACCT);
  const shop = new FakeShop();
  const quotes = new FakeQuotes({ id: 77, token: "t".repeat(40), total: "250.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: "Q", email: "a@example.com", currency: "EUR" });
  const contributions = new FakeContributions();
  const d: PaymentsDeps = { store, gateway, config: CONFIG, quotes, shop, contributions, index: new MemoryAccountIndex(), tenantId: "quantum", now: () => 1_700_000_000_000 };
  await connectAccount(d, { returnUrl: "https://x/r", refreshUrl: "https://x/f", by: "indira" });
  gateway.accountFacts = facts;
  await refreshAccount(d, "indira");
  if (online) await setOnlineEnabled(d, "test", true, "indira");
  return { store, gateway, shop, quotes, contributions, d };
}

const start = (d: PaymentsDeps, amountCents = 7500, reference = REF) =>
  startContributionCheckout(d, { reference, amountCents, description: "Aportación voluntaria · 75 €", email: "ana@example.com", locale: "es", successUrl: "https://x/es/gracias-de-corazon", cancelUrl: "https://x/es/desde-el-corazon?cancelado=1" });

const paidEvent = (sessionId: string, over: Record<string, unknown> = {}, id = "evt_paid"): ConnectEvent => ({
  id, type: "checkout.session.completed", livemode: false, account: ACCT,
  data: { object: { id: sessionId, payment_status: "paid", amount_total: 7500, currency: "eur", payment_intent: PI, ...over } },
});

describe("aportación voluntaria: apertura del pago", () => {
  it("abre la sesión con el importe del servidor, idioma y referencia; registra el tipo «contribution»", async () => {
    const s = await setup();
    const r = await start(s.d);
    const sent = s.gateway.sessions[0];
    expect(sent).toMatchObject({ amountCents: 7500, currency: "eur", locale: "es", successUrl: "https://x/es/gracias-de-corazon" });
    expect(sent.metadata).toMatchObject({ tenant_id: "quantum", merchant_order: REF, kind: "contribution" });
    expect(sent.idempotencyKey).toContain(REF);
    const row = await s.store.getCheckout(r.sessionId);
    expect(row).toMatchObject({ kind: "contribution", merchantOrder: REF, quoteId: null, amountCents: 7500, status: "pending" });
  });
  it("rechaza importes no válidos (menos de 0,50 €, decimales, negativos, por encima del máximo de Stripe)", async () => {
    const s = await setup();
    for (const bad of [0, 49, -100, 75.5, Number.NaN, 100_000_000]) {
      await expect(start(s.d, bad)).rejects.toMatchObject({ code: "bad_amount" });
    }
    expect(s.gateway.sessions).toHaveLength(0);
  });
  it("acepta el mínimo de Stripe y cantidades libres", async () => {
    const s = await setup();
    await start(s.d, 50, "AP-minimo0001");
    await start(s.d, 1234, "AP-libre00001");
    expect(s.gateway.sessions.map((x) => x.amountCents)).toEqual([50, 1234]);
  });
  it("referencia inválida: no se abre sesión", async () => {
    const s = await setup();
    await expect(start(s.d, 7500, "x y")).rejects.toMatchObject({ code: "bad_amount" });
  });
  it("sin cobros en línea activados no se abre nada", async () => {
    const s = await setup(false);
    await expect(start(s.d)).rejects.toMatchObject({ code: "online_disabled" });
    expect(s.gateway.sessions).toHaveLength(0);
  });
});

describe("aportación voluntaria: confirmación por webhook", () => {
  it("el evento firmado de pago la confirma UNA vez y no toca reservas ni presupuestos", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    expect(await handleConnectEvent(s.d, paidEvent(sessionId))).toBe("applied");
    expect(s.contributions.paid).toEqual([{ reference: REF, amountCents: 7500, paymentIntent: PI }]);
    expect(s.shop.paid).toHaveLength(0);
    expect(s.quotes.paid).toHaveLength(0);
  });
  it("el mismo evento o el mismo pago con otro evento no duplica", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    await handleConnectEvent(s.d, paidEvent(sessionId));
    expect(await handleConnectEvent(s.d, paidEvent(sessionId))).toBe("duplicate");
    expect(await handleConnectEvent(s.d, { ...paidEvent(sessionId, {}, "evt_otro"), type: "checkout.session.async_payment_succeeded" })).toBe("duplicate");
    expect(s.contributions.paid).toHaveLength(1);
  });
  it("un importe distinto al de la sesión no se aplica", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    expect(await handleConnectEvent(s.d, paidEvent(sessionId, { amount_total: 100 }))).toBe("amount_mismatch");
    expect(s.contributions.paid).toHaveLength(0);
  });
  it("sin pago efectivo (payment_status distinto de paid) no se confirma", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    expect(await handleConnectEvent(s.d, paidEvent(sessionId, { payment_status: "unpaid" }))).toBe("ignored");
    expect(s.contributions.paid).toHaveLength(0);
  });
  it("el evento de otra cuenta queda aislado", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    expect(await handleConnectEvent(s.d, { ...paidEvent(sessionId), account: OTHER })).not.toBe("applied");
    expect(s.contributions.paid).toHaveLength(0);
  });
  it("si falla el registro, el pago no queda marcado y se puede reintentar", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    const original = s.contributions.applyPaid.bind(s.contributions);
    let boom = true;
    s.contributions.applyPaid = async (...a: Parameters<ContributionPort["applyPaid"]>) => {
      if (boom) {
        boom = false;
        throw new Error("fallo");
      }
      return original(...a);
    };
    await expect(handleConnectEvent(s.d, paidEvent(sessionId))).rejects.toThrow();
    expect((await s.store.getCheckout(sessionId))?.status).toBe("pending");
    expect(await handleConnectEvent(s.d, paidEvent(sessionId))).toBe("applied");
    expect(s.contributions.paid).toHaveLength(1);
  });
  it("sin el puerto de aportaciones (entorno sin soporte) el evento no se da por aplicado", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    const sin: PaymentsDeps = { ...s.d, contributions: undefined };
    await expect(handleConnectEvent(sin, paidEvent(sessionId))).rejects.toThrow();
    expect((await s.store.getCheckout(sessionId))?.status).toBe("pending");
  });
});

describe("aportación voluntaria: caducidad, fallo, reembolso y disputa", () => {
  it("sesión caducada → expirada; fallo asíncrono → fallida", async () => {
    const s = await setup();
    const a = await start(s.d, 7500, "AP-caduca0001");
    const b = await start(s.d, 5000, "AP-fallo00001");
    await handleConnectEvent(s.d, { id: "evt_exp", type: "checkout.session.expired", livemode: false, account: ACCT, data: { object: { id: a.sessionId } } });
    await handleConnectEvent(s.d, { id: "evt_fail", type: "checkout.session.async_payment_failed", livemode: false, account: ACCT, data: { object: { id: b.sessionId } } });
    expect(s.contributions.expired).toEqual(["AP-caduca0001"]);
    expect(s.contributions.failed).toEqual(["AP-fallo00001"]);
  });
  it("reembolso y disputa se registran como incidencia de la aportación (sin presupuestos ni pedidos)", async () => {
    const s = await setup();
    const { sessionId } = await start(s.d);
    await handleConnectEvent(s.d, paidEvent(sessionId));
    expect(await handleConnectEvent(s.d, { id: "evt_ref", type: "charge.refunded", livemode: false, account: ACCT, data: { object: { id: "ch_1", payment_intent: PI, amount: 7500, amount_refunded: 7500, refunded: true, currency: "eur" } } })).toBe("refunded");
    expect(s.contributions.incidents[0]).toMatchObject({ reference: REF, incident: { kind: "refund_full", refundedCents: 7500 } });
    expect(s.shop.incidents).toHaveLength(0);
  });
});

describe("aportación voluntaria: correo de agradecimiento", () => {
  it("en alemán y en español, sin carácter benéfico ni fiscal y sin hablar de reservas", () => {
    const de = contributionEmail({ name: "Ana", amountCents: 7500, locale: "de" }, "Quantum Soulrise");
    const es = contributionEmail({ name: "Ana", amountCents: 7550, locale: "es" }, "Quantum Soulrise");
    expect(de.subject).toBe("Danke für deinen freiwilligen Beitrag");
    expect(de.paragraphs.join(" ")).toMatch(/75/);
    expect(es.subject).toBe("Gracias por tu aportación voluntaria");
    expect(es.paragraphs.join(" ")).toMatch(/75,50/);
    for (const t of [de, es]) expect(JSON.stringify(t)).not.toMatch(/deducib|Spendenquittung|desgrav|benéfic|wohltät/i);
  });
});
