/**
 * Segundo cobro REAL de una aportación por Stripe (MySQL real, opt-in: REGISTRY_TEST_DATABASE_URL), con los puertos y el
 * almacén reales y eventos ya verificados. Pasarela falsa, correo falso y ninguna salida de red. Se distingue de: reintento
 * del mismo evento, otro evento de la misma sesión, renovación mensual y aportación nueva.
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";
import { splitStatements } from "../scripts/db/migrationLib";
import type { ConnectConfig } from "./paymentsConnect/config";
import type { ConnectEvent, PaymentsDeps } from "./paymentsConnect/service";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ACCT = "acct_1TestDobleCargo001";
const CONFIG: ConnectConfig = { mode: "test", apiKey: "rk_test_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
vi.setConfig({ testTimeout: 90_000 });

describe.skipIf(!URL_)("segundo cobro real de una aportación (MySQL real)", () => {
  let ess: EssentialApp;
  let admin = "";
  let n = 0;
  const owner = "avisos@empresa.example";

  const q = (sql: string, args: unknown[] = []) => ess.sql("a", sql, args);
  const inTenant = async <T>(fn: () => Promise<T>) => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    return withTenantDb(ess.ids.a, fn);
  };
  const deliver = (ev: ConnectEvent) =>
    inTenant(async () => {
      const { handleConnectEvent } = await import("./paymentsConnect/service");
      const { mysqlPaymentStore } = await import("./paymentsConnect/store");
      const { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex } = await import("./paymentsConnect/testing");
      const d: PaymentsDeps = {
        store: mysqlPaymentStore(), gateway: new FakeConnectGateway(ACCT), config: CONFIG, shop: new FakeShop(), index: new MemoryAccountIndex(), tenantId: ess.ids.a,
        quotes: new FakeQuotes({ id: 1, token: "t".repeat(40), total: "10.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: null, email: null, currency: "EUR" }),
        contributions: (await import("./paymentsConnect/contributionPort")).realContributionPort(),
        contributionSubscriptions: (await import("./paymentsConnect/contributionSubscriptionPort")).realContributionSubscriptionPort(),
      };
      return handleConnectEvent(d, ev);
    });
  const checkout = async (reference: string, kind: "contribution" | "contribution_subscription", amount = 2500) => {
    const sessionId = `cs_test_dc_${++n}`;
    await inTenant(async () => {
      const { mysqlPaymentStore } = await import("./paymentsConnect/store");
      await mysqlPaymentStore().insertCheckout({ sessionId, mode: "test", accountId: ACCT, kind, quoteId: null, merchantOrder: reference, amountCents: amount, currency: "eur", createdAt: Date.now() + n });
    });
    return sessionId;
  };
  const completed = (sessionId: string, extra: Record<string, unknown> = {}, id = `evt_${++n}`, type = "checkout.session.completed", amount = 2500): ConnectEvent => ({
    id, type, livemode: false, account: ACCT, data: { object: { id: sessionId, payment_status: "paid", amount_total: amount, currency: "eur", payment_intent: `pi_${sessionId}`, ...extra } },
  });
  const contribution = async (reference: string) =>
    inTenant(async () => (await import("./contributionsDb")).insertContribution({ reference, amountCents: 2500, locale: "es", name: "Donante", email: `${reference.toLowerCase()}@comprador.example`, message: null }));
  const incidents = async () => (data(await ess.q("a", "notifications.paymentIncidentList", undefined, admin)) as Array<Record<string, any>>).filter((i) => i.type === "double_charge");
  const ownerMails = () => ess.mails.filter((m) => m.to.some((t) => t.email === owner) && /doble cargo|sin completar/i.test(m.subject)).length;
  const asRoot = async (sql: string) => {
    const [{ db }] = await q("SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      await c.query(sql);
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "dblc");
    admin = await ess.login("a", "admin");
    process.env.NOTIFY_EMAIL = owner;
    const now = Date.now();
    await q("INSERT INTO payment_accounts (provider, mode, account_id, status, online_enabled, connected_at, updated_at) VALUES ('stripe','test',?, 'verificada', 1, ?, ?)", [ACCT, now, now]);
  }, 300_000);
  afterAll(async () => {
    delete process.env.PAYMENT_RECOVERY_TENANTS;
    delete process.env.NOTIFY_EMAIL;
    await ess?.close();
  });

  /** Un cobro, sus repeticiones y otra aportación: nada de eso es un doble cargo. Después, una segunda sesión cobrada. */
  const scenario = async (prefix: string) => {
    const reference = `AP-${prefix}-1`;
    await contribution(reference);
    const first = await checkout(reference, "contribution");
    const ev = completed(first);
    expect(await deliver(ev)).toBe("applied");
    expect(await deliver(ev)).toBe("duplicate");
    expect(await deliver(completed(first, {}, undefined, "checkout.session.async_payment_succeeded"))).toBe("duplicate");
    await contribution(`AP-${prefix}-2`);
    expect(await deliver(completed(await checkout(`AP-${prefix}-2`, "contribution")))).toBe("applied");
    expect((await incidents()).filter((i) => i.order.startsWith(`AP-${prefix}`))).toEqual([]);

    const second = await checkout(reference, "contribution");
    const again = completed(second);
    const before = ownerMails();
    expect(await deliver(again)).toBe("duplicate_payment");
    expect(await deliver(again)).toBe("duplicate");
    expect(ownerMails()).toBe(before + 1);
    // Los dos registros económicos se conservan y la aportación sigue apuntando al primero
    expect(await q("SELECT session_id, payment_intent_id, status FROM payment_checkouts WHERE merchant_order = ? ORDER BY created_at", [reference])).toEqual([
      { session_id: first, payment_intent_id: `pi_${first}`, status: "paid" },
      { session_id: second, payment_intent_id: `pi_${second}`, status: "paid" },
    ]);
    expect((await q("SELECT session_id, status FROM voluntary_contributions WHERE reference = ?", [reference]))[0]).toEqual({ session_id: first, status: "paid" });
    expect((await incidents()).filter((i) => i.order === reference)).toHaveLength(1);
    expect((await incidents()).find((i) => i.order === reference)).toMatchObject({ gateway: "stripe", amountCents: 2500, priority: 2 });
    return reference;
  };

  it("sin la 0119: detectado, avisado una vez y visible; los dos cobros se conservan", async () => {
    await scenario("SIN");
  });

  it("mensual sin la 0119: las renovaciones no son doble cargo; una segunda suscripción sí", async () => {
    const reference = "AM-DC-1";
    await inTenant(async () => (await import("./contributionSubscriptionsDb")).insertSubscription({ reference, amountCents: 2500, locale: "es", name: "Mensual", email: "m@comprador.example", message: null }));
    const metadata = { kind: "contribution_subscription", merchant_order: reference };
    const paid = (sub: string, invoice: string, reason = "subscription_cycle"): ConnectEvent => ({
      id: `evt_${++n}`, type: "invoice.paid", livemode: false, account: ACCT,
      data: { object: { id: invoice, subscription: sub, amount_paid: 2500, currency: "eur", payment_intent: `pi_${invoice}`, billing_reason: reason, subscription_details: { metadata } } },
    });
    const first = await checkout(reference, "contribution_subscription");
    // La columna admite 12 caracteres: la sesión mensual queda guardada como «contribution» y manda el metadato de Stripe
    expect((await q("SELECT kind FROM payment_checkouts WHERE session_id = ?", [first]))[0].kind).toBe("contribution");
    expect(await deliver(completed(first, { subscription: "sub_1", invoice: "in_1", payment_intent: null, metadata }))).toBe("applied");
    expect(await deliver(paid("sub_1", "in_1", "subscription_create"))).toBe("duplicate");
    expect(await deliver(paid("sub_1", "in_2"))).toBe("applied");
    expect((await incidents()).filter((i) => i.order === reference)).toEqual([]);

    const second = await checkout(reference, "contribution_subscription");
    expect(await deliver(completed(second, { subscription: "sub_2", invoice: "in_9", payment_intent: null, metadata }))).toBe("duplicate_payment");
    expect(await deliver(paid("sub_2", "in_9", "subscription_create"))).toBe("applied");
    expect(await deliver(paid("sub_2", "in_10"))).toBe("duplicate_payment");
    const state: ConnectEvent = { id: `evt_${++n}`, type: "customer.subscription.deleted", livemode: false, account: ACCT, data: { object: { id: "sub_2", status: "canceled", metadata } } };
    expect(await deliver(state)).toBe("ignored");
    expect((await q("SELECT status, stripe_subscription_id FROM contribution_subscriptions WHERE reference = ?", [reference]))[0]).toEqual({ status: "active", stripe_subscription_id: "sub_1" });
    expect((await q("SELECT invoice_id FROM contribution_payments WHERE reference = ? ORDER BY id", [reference])).map((r) => r.invoice_id).sort()).toEqual(["in_1", "in_10", "in_2", "in_9"]);
    expect((await incidents()).filter((i) => i.order === reference)).toHaveLength(1);
  });

  it("con la 0119: queda en el libro, sin duplicarse con la vista de los cobros", async () => {
    for (const stmt of splitStatements(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8"))) await asRoot(stmt);
    process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
    const reference = await scenario("CON");
    expect(await q("SELECT kind, status FROM post_payment_effects WHERE subject_id = ? AND kind = 'double_charge'", [reference])).toEqual([{ kind: "double_charge", status: "failed" }]);
    expect((await incidents()).find((i) => i.order === reference)?.source).toBe("effect");
  });
});
