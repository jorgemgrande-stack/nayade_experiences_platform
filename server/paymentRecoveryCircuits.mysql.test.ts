/**
 * Recuperación de pagos: depósito de restaurante y aportaciones (puntuales y mensuales) sobre MySQL real (opt-in,
 * REGISTRY_TEST_DATABASE_URL). Avisos firmados aquí, proveedor de correo falso y ninguna salida de red.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";
import { splitStatements } from "../scripts/db/migrationLib";
import { LEASE_MS } from "./paymentRecovery/common";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const KEY = Buffer.alloc(24, 7).toString("base64");
vi.setConfig({ testTimeout: 90_000 });

function notice(order: string, amount: number, auth = "111111") {
  const params = Buffer.from(JSON.stringify({
    Ds_Date: "28%2F12%2F2026", Ds_Hour: "10%3A00", Ds_Order: order, Ds_Amount: String(amount), Ds_Currency: "978",
    Ds_MerchantCode: "999008881", Ds_Terminal: "001", Ds_Response: "0000", Ds_TransactionType: "0", Ds_AuthorisationCode: auth,
  })).toString("base64");
  const block = Buffer.alloc(Math.ceil(order.length / 8) * 8, 0);
  Buffer.from(order, "utf8").copy(block);
  const cipher = crypto.createCipheriv("des-ede3-cbc", Buffer.from(KEY, "base64"), Buffer.alloc(8, 0));
  cipher.setAutoPadding(false);
  const derived = Buffer.concat([cipher.update(block), cipher.final()]);
  const signature = crypto.createHmac("sha256", derived).update(params).digest("base64");
  return { Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: signature };
}

describe.skipIf(!URL_)("efectos de restaurante y aportaciones (MySQL real)", () => {
  let ess: EssentialApp;
  let orders = 0;
  const owner = "avisos@empresa.example";

  const q = (sql: string, args: unknown[] = []) => ess.sql("a", sql, args);
  const one = async (sql: string, args: unknown[] = []) => Number((await q(sql, args))[0].n);
  const mailsTo = (email: string) => ess.mails.filter((m) => m.to.some((t) => t.email === email));
  const effects = (subject: string) => q("SELECT kind, status, last_error FROM post_payment_effects WHERE subject_id = ? ORDER BY id", [subject]);
  const open = async (subject: string) => (await effects(subject)).filter((e) => !["done", "skipped"].includes(e.status));
  const inTenant = async <T>(fn: () => Promise<T>) => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    return withTenantDb(ess.ids.a, fn);
  };
  const sweep = async (ahead = 0) => {
    const { runRecoverySweep } = await import("./paymentRecovery/sweepJob");
    const routes = await import("./redsysRoutes");
    return inTenant(() => runRecoverySweep({ processor: { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending, applyRestaurant: routes.applyRestaurantResult }, now: () => Date.now() + ahead, batch: 100 }));
  };
  const asRoot = async (sql: string) => {
    const [{ db }] = await q("SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      await c.query(sql);
    } finally {
      await c.end();
    }
  };
  const failing = async (trigger: string, fn: () => Promise<void>) => {
    await asRoot(`CREATE TRIGGER fallo_provocado ${trigger} SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado por la prueba'; END IF; END`);
    try {
      await fn();
    } finally {
      await asRoot("DROP TRIGGER IF EXISTS fallo_provocado");
    }
  };

  // ── Restaurante ──
  const booking = async () => {
    const mo = `REST${String(++orders).padStart(8, "0")}`;
    await q("INSERT INTO restaurant_bookings (restaurantId, shiftId, locator, date, time, guests, guestName, guestEmail, depositAmount, status, paymentStatus, merchantOrder) VALUES (1, 1, ?, '2030-01-01', '14:00', 2, 'Comensal', 'x@comprador.example', '10.00', 'pending_payment', 'pending', ?)", [`L-${orders}`, mo]);
    return mo;
  };
  const post = async (mo: string, auth?: string) => {
    const r = await ess.call("a", "POST", "/api/redsys/restaurant-notification", { raw: new URLSearchParams(notice(mo, 1000, auth)).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(r.status).toBe(200);
  };
  const state = async (mo: string) => {
    const [b] = await q("SELECT id, status, paymentStatus FROM restaurant_bookings WHERE merchantOrder = ?", [mo]);
    return {
      paid: b.paymentStatus === "paid" && b.status === "confirmed",
      logs: await one("SELECT COUNT(*) AS n FROM restaurant_booking_logs WHERE bookingId = ? AND action = 'payment_confirmed'", [b.id]),
      transactions: await one("SELECT COUNT(*) AS n FROM transactions WHERE reservationRef = ?", [mo]),
    };
  };
  const complete = { paid: true, logs: 1, transactions: 1 };
  const eventually = (fn: () => Promise<void>) => vi.waitFor(fn, { timeout: 15_000, interval: 100 });

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "payfxc");
    const admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, admin)).status).toBe(200);
    for (const stmt of splitStatements(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8"))) await asRoot(stmt);
    process.env.NOTIFY_EMAIL = owner;
  }, 300_000);
  afterAll(async () => {
    delete process.env.PAYMENT_RECOVERY_TENANTS;
    delete process.env.NOTIFY_EMAIL;
    await ess?.close();
  });

  it("apagado: el depósito se aplica como siempre y al encender no se anota nada", async () => {
    const mo = await booking();
    await post(mo);
    await eventually(async () => expect((await state(mo)).transactions).toBe(1));
    process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
    await post(mo);
    await new Promise((r) => setTimeout(r, 1000));
    await sweep(LEASE_MS);
    expect(await effects(mo)).toEqual([]);
    expect((await state(mo)).transactions).toBe(1);
  });

  it("restaurante: una vez cada paso; el reenvío no repite y un segundo cargo queda a revisar", async () => {
    const mo = await booking();
    const before = mailsTo(owner).length;
    await post(mo);
    await eventually(async () => {
      expect(await state(mo)).toEqual(complete);
      expect(await effects(mo)).toHaveLength(3);
      expect(await open(mo)).toEqual([]);
    });
    await post(mo);
    await sweep(LEASE_MS);
    expect(await state(mo)).toEqual(complete);
    expect(mailsTo(owner).length).toBe(before + 1);
    await post(mo, "222222");
    await eventually(async () => expect(await q("SELECT status, last_error FROM payment_notifications WHERE merchant_order = ? AND auth_code = '222222'", [mo])).toEqual([{ status: "review", last_error: expect.stringMatching(/segundo cobro/) }]));
    expect(await state(mo)).toEqual(complete);
  });

  it("restaurante: cortes antes de anotar y antes de cada apunte; el barrido lo completa sin duplicar", async () => {
    for (const trigger of [
      "BEFORE INSERT ON post_payment_effects FOR EACH ROW BEGIN IF NEW.kind = 'rest_owner' THEN",
      "BEFORE INSERT ON restaurant_booking_logs FOR EACH ROW BEGIN IF 1 = 1 THEN",
      "BEFORE INSERT ON transactions FOR EACH ROW BEGIN IF 1 = 1 THEN",
    ]) {
      const mo = await booking();
      await failing(trigger, async () => {
        await post(mo);
        await new Promise((r) => setTimeout(r, 1500));
        if (trigger.includes("post_payment_effects")) {
          expect(await state(mo)).toEqual({ paid: false, logs: 0, transactions: 0 });
          expect(await effects(mo)).toEqual([]);
        }
      });
      await sweep(60 * 60_000);
      await sweep(3 * 60 * 60_000);
      expect(await state(mo), trigger).toEqual(complete);
      await q("UPDATE post_payment_effects SET status = 'pending', next_attempt_at = 0, attempts = 1 WHERE subject_id = ? AND kind = 'rest_accounting'", [mo]);
      await sweep(LEASE_MS);
      expect((await state(mo)).transactions, trigger).toBe(1);
    }
  });

  // ── Aportaciones ──
  const port = async () => (await import("./paymentsConnect/contributionPort")).realContributionPort();
  const monthly = async () => (await import("./paymentsConnect/contributionSubscriptionPort")).realContributionSubscriptionPort();

  it("aportación puntual: cortada antes de confirmar no queda pagada; después, un solo agradecimiento", async () => {
    const reference = "AP-PRUEBA-1";
    const email = "donante@comprador.example";
    const { insertContribution } = await import("./contributionsDb");
    await inTenant(() => insertContribution({ reference, amountCents: 2500, locale: "es", name: "Donante", email, message: null }));
    const pay = async () => inTenant(async () => (await port()).applyPaid(reference, { sessionId: "cs_1", paymentIntent: "pi_1" } as any));
    await failing("BEFORE INSERT ON post_payment_effects FOR EACH ROW BEGIN IF NEW.kind = 'contrib_owner' THEN", async () => {
      await expect(pay()).rejects.toThrow();
    });
    expect((await q("SELECT status FROM voluntary_contributions WHERE reference = ?", [reference]))[0].status).toBe("pending");
    expect(mailsTo(email)).toHaveLength(0);
    const before = mailsTo(owner).length;
    await pay();
    await pay();
    await sweep(LEASE_MS);
    expect(await open(reference)).toEqual([]);
    expect(await effects(reference)).toHaveLength(2);
    expect(mailsTo(email)).toHaveLength(1);
    expect(mailsTo(owner).length).toBe(before + 1);
  });

  it("aportación mensual: alta, renovación, impago y cancelación con un correo cada una aunque Stripe repita", async () => {
    const reference = "AM-PRUEBA-1";
    const email = "mensual@comprador.example";
    const { insertSubscription } = await import("./contributionSubscriptionsDb");
    await inTenant(() => insertSubscription({ reference, amountCents: 1000, locale: "es", name: "Mensual", email, message: null }));
    const twice = async (fn: (p: Awaited<ReturnType<typeof monthly>>) => Promise<unknown>) => {
      for (let i = 0; i < 2; i++) await inTenant(async () => fn(await monthly()));
    };
    await twice((p) => p.applyStarted(reference, { sessionId: "cs_2", subscriptionId: "sub_1", customerId: "cus_1", invoiceId: "in_1", amountCents: 1000, paymentIntent: "pi_2" } as any));
    expect(mailsTo(email)).toHaveLength(1);
    await twice((p) => p.applyRenewal("sub_1", { invoiceId: "in_2", amountCents: 1000, currency: "eur", paymentIntent: "pi_3", chargeId: "ch_3", paidAt: Date.now(), first: false } as any));
    expect(mailsTo(email)).toHaveLength(2);
    await twice((p) => p.applyPaymentFailed("sub_1", { invoiceId: "in_3" } as any));
    expect(mailsTo(email)).toHaveLength(3);
    await twice((p) => p.applyState("sub_1", { status: "canceled", cancelAtPeriodEnd: false, currentPeriodEnd: null }));
    expect(mailsTo(email)).toHaveLength(4);
    await sweep(LEASE_MS);
    // Los avisos internos pueden topar con el límite de envíos por destinatario: quedan visibles y no se repiten solos
    expect((await open(reference)).filter((e) => !(e.kind.startsWith("csub_owner") && e.status === "unknown"))).toEqual([]);
    expect((await effects(reference)).filter((e) => !e.kind.startsWith("csub_owner")).map((e) => e.status)).toEqual(["done", "done", "done", "done"]);
    expect(mailsTo(email)).toHaveLength(4);
  });
});

describe.skipIf(!URL_)("cobros con incidencia visibles para la administración (MySQL real)", () => {
  let ess: EssentialApp;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "payfxv");
    const [{ db }] = await ess.sql("a", "SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      for (const stmt of splitStatements(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8"))) await c.query(stmt);
    } finally {
      await c.end();
    }
  }, 300_000);
  afterAll(async () => void (await ess?.close()));

  it("solo su administración, solo su empresa, lo grave primero", async () => {
    const admin = await ess.login("a", "admin");
    const agent = await ess.login("a", "agente");
    const adminB = await ess.login("b", "admin");
    const now = Date.now();
    const effect = (key: string, kind: string, status: string, error: string) =>
      ess.sql("a", "INSERT INTO post_payment_effects (effect_key, kind, subject_type, subject_id, status, attempts, last_error, created_at, updated_at) VALUES (?, ?, 'order', 'PEDIDO1', ?, 3, ?, ?, ?)", [key, kind, status, error, now, now]);
    await effect("k1", "mail_resv_customer", "skipped", "bloqueado: fecha del servicio pasada");
    await effect("k2", "double_charge", "failed", "segundo cobro");
    await effect("k3", "resv_booking", "failed", "sin reserva operativa");
    await effect("k4", "resv_client", "done", "");
    await ess.sql("a", "INSERT INTO payment_notifications (provider, route, merchant_order, fingerprint, operation_key, authorized, amount_cents, currency, response_code, auth_code, status, attempts, last_error, received_at) VALUES ('redsys', 'shop', 'PEDIDO2', REPEAT('a', 64), REPEAT('b', 64), 1, 1234, '978', '0000', '1', 'review', 1, 'cobro sin reserva asociada', ?)", [now]);
    const list = data(await ess.q("a", "notifications.paymentIncidentList", undefined, admin)) as Array<Record<string, any>>;
    expect(list.map((i) => i.type)).toEqual(["charged_without_service", "charged_without_service", "double_charge", "mail_blocked"]);
    expect(list.find((i) => i.order === "PEDIDO2")).toMatchObject({ amountCents: 1234, gateway: "redsys", state: "review", attempts: 1, company: expect.any(String), lastError: "cobro sin reserva asociada" });
    expect((await ess.q("a", "notifications.paymentIncidentList", undefined, agent)).status).toBe(403);
    expect(data(await ess.q("b", "notifications.paymentIncidentList", undefined, adminB))).toEqual([]);
    expect((await ess.q("b", "notifications.paymentIncidentList", undefined, admin)).status).not.toBe(200);
    const section = async (cookie: string) => data(await ess.q("a", "notifications.feed", undefined, cookie)).sections.find((s: any) => s.kind === "payment_incident");
    expect(await section(admin)).toMatchObject({ total: 4, ctaAllPath: "/admin/pagos/incidencias" });
    expect((await section(agent)).total).toBe(0);
  });
});
