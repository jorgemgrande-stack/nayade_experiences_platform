/**
 * El proceso muere a mitad de un evento de pago (MySQL real, opt-in: REGISTRY_TEST_DATABASE_URL). El evento queda
 * «processing» y la sesión quizá ya «paid». El reintento de Stripe no puede contestarse como repetido: mientras dura la
 * reserva se rechaza (Stripe vuelve a intentarlo) y, vencida, se vuelve a aplicar.
 *
 * La muerte se simula con un paso que no termina nunca: lo confirmado hasta ese punto queda en la base y nada más se
 * ejecuta (ni el `catch` que devuelve la sesión a «pending»).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { splitStatements } from "../../scripts/db/migrationLib";
import type { ConnectConfig } from "./config";
import { handleConnectEvent, type ConnectEvent, type PaymentsDeps } from "./service";
import { mysqlPaymentStore } from "./store";
import { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex } from "./testing";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DIR = path.resolve(__dirname, "../../db/migrations");
const DB = `pc_corte_${Date.now().toString(36)}`;
const ACCT = "acct_1TestCorteMySQL01";
const CONFIG: ConnectConfig = { mode: "test", apiKey: "rk_test_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
const LATER = 40 * 60_000;
const never = () => new Promise<never>(() => undefined);
const tick = (ms = 200) => new Promise<void>((r) => setTimeout(r, ms));

describe.skipIf(!URL_)("evento de pago interrumpido por la muerte del proceso (MySQL real)", () => {
  let admin: mysql.Connection;
  let pool: mysql.Pool;
  let n = 0;

  const proc = (offsetMs = 0) => {
    const store = mysqlPaymentStore(async () => drizzle(pool));
    const shop = new FakeShop();
    const quotes = new FakeQuotes({ id: 1, token: "t".repeat(40), total: "10.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: null, email: null, currency: "EUR" });
    const d: PaymentsDeps = { store, gateway: new FakeConnectGateway(ACCT), config: CONFIG, quotes, shop, index: new MemoryAccountIndex(), tenantId: "corte", now: () => Date.now() + offsetMs };
    return { store, shop, quotes, d };
  };
  /** Sesión pendiente nueva y su aviso de cobro. */
  const order = async (kind: "shop_order" | "quote") => {
    const i = ++n;
    const sessionId = `cs_test_corte_${i}`;
    await proc().store.insertCheckout({ sessionId, mode: "test", accountId: ACCT, kind, quoteId: kind === "quote" ? i : null, merchantOrder: kind === "quote" ? null : `ORD-${i}`, amountCents: 1000, currency: "eur", createdAt: Date.now() });
    const ev: ConnectEvent = { id: `evt_corte_${i}`, type: "checkout.session.completed", livemode: false, account: ACCT, data: { object: { id: sessionId, payment_status: "paid", amount_total: 1000, currency: "eur", payment_intent: `pi_corte_${i}` } } };
    return { sessionId, ev };
  };
  const outcomeOf = async (id: string) => ((await admin.query(`SELECT outcome FROM \`${DB}\`.payment_events WHERE event_id=?`, [id])) as unknown as [any[]])[0][0]?.outcome;

  beforeAll(async () => {
    admin = await mysql.createConnection(URL_!);
    await admin.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    const c = await mysql.createConnection(u.toString());
    try {
      for (const f of ["0080_payment_accounts.sql", "0081_payment_checkouts_shop_orders.sql"]) for (const s of splitStatements(fs.readFileSync(path.join(DIR, f), "utf8"))) await c.query(s);
    } finally {
      await c.end();
    }
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 8 });
    const now = Date.now();
    await admin.query(`INSERT INTO \`${DB}\`.payment_accounts (provider, mode, account_id, status, online_enabled, connected_at, updated_at) VALUES ('stripe','test',?, 'verificada', 1, ?, ?)`, [ACCT, now, now]);
  }, 60_000);
  afterAll(async () => {
    await pool?.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS \`${DB}\``).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  it("muere con la sesión ya «paid» y sin aplicar el pedido: el reintento lo aplica una vez", async () => {
    const { sessionId, ev } = await order("shop_order");
    const dead = proc();
    dead.shop.applyPaid = never;
    void handleConnectEvent(dead.d, ev);
    await tick();
    expect((await dead.store.getCheckout(sessionId))?.status).toBe("paid");
    expect(await outcomeOf(ev.id)).toBe("processing");

    // Dentro del margen no se puede saber si sigue en curso: no se contesta «repetido» (Stripe dejaría de reintentar)
    const soon = proc();
    await expect(handleConnectEvent(soon.d, ev)).rejects.toThrow();
    expect(soon.shop.paid).toHaveLength(0);
    expect(await outcomeOf(ev.id)).toBe("processing");

    const later = proc(LATER);
    expect(await handleConnectEvent(later.d, ev)).toBe("applied");
    expect(later.shop.paid).toHaveLength(1);
    expect(await outcomeOf(ev.id)).toBe("applied");
    expect(await handleConnectEvent(proc(2 * LATER).d, ev)).toBe("duplicate");
  });

  it("lo mismo con un presupuesto: el reintento llama a markPaid con la misma referencia", async () => {
    const { ev } = await order("quote");
    const dead = proc();
    dead.quotes.markPaid = never;
    void handleConnectEvent(dead.d, ev);
    await tick();
    const later = proc(LATER);
    expect(await handleConnectEvent(later.d, ev)).toBe("applied");
    expect(later.quotes.paid).toEqual([{ quoteId: n, reference: `stripe:pi_corte_${n}` }]);
  });

  it("a los 10 minutos la entrega original todavía conserva la reserva", async () => {
    const { ev } = await order("shop_order");
    const slow = proc();
    slow.shop.applyPaid = never;
    void handleConnectEvent(slow.d, ev);
    await tick();
    const other = proc(10 * 60_000);
    await expect(handleConnectEvent(other.d, ev)).rejects.toThrow();
    expect(other.shop.paid).toHaveLength(0);
  });

  /** Una entrega viva pero más lenta que la reserva: su paso se queda a la espera hasta que la prueba lo hace fallar. */
  const slowDelivery = async (ev: ConnectEvent) => {
    const slow = proc();
    let fail!: () => void;
    slow.shop.applyPaid = () => new Promise<void>((_, reject) => (fail = () => reject(new Error("fallo tardío"))));
    const run = handleConnectEvent(slow.d, ev).then(() => "resuelta", (e: Error) => e.message);
    await tick();
    return { fail: () => fail(), run };
  };

  it("una entrega lenta que falla DESPUÉS de que otra la relevara y aplicara no toca ni el evento ni la sesión", async () => {
    const { sessionId, ev } = await order("shop_order");
    const slow = await slowDelivery(ev);
    const later = proc(LATER);
    expect(await handleConnectEvent(later.d, ev)).toBe("applied");
    slow.fail();
    expect(await slow.run).toBe("fallo tardío");
    expect(await outcomeOf(ev.id)).toBe("applied");
    expect((await later.store.getCheckout(sessionId))?.status).toBe("paid");
  });

  it("y si falla mientras la que la relevó sigue aplicando, tampoco", async () => {
    const { sessionId, ev } = await order("shop_order");
    const slow = await slowDelivery(ev);
    const later = proc(LATER);
    let finish!: () => void;
    later.shop.applyPaid = () => new Promise<void>((r) => (finish = r));
    const run = handleConnectEvent(later.d, ev);
    await tick();
    slow.fail();
    await slow.run;
    expect(await outcomeOf(ev.id)).toBe("processing");
    expect((await later.store.getCheckout(sessionId))?.status).toBe("paid");
    finish();
    expect(await run).toBe("applied");
    expect(await outcomeOf(ev.id)).toBe("applied");
  });

  it("muere antes de marcar la sesión: el reintento sigue el camino normal", async () => {
    const { sessionId, ev } = await order("shop_order");
    const dead = proc();
    dead.d.store = { ...dead.store, markCheckoutPaid: never };
    void handleConnectEvent(dead.d, ev);
    await tick();
    const later = proc(LATER);
    expect(await handleConnectEvent(later.d, ev)).toBe("applied");
    expect(later.shop.paid).toHaveLength(1);
    expect((await later.store.getCheckout(sessionId))?.status).toBe("paid");
  });

  it("vencida la reserva, dos reintentos a la vez: solo uno aplica", async () => {
    const { ev } = await order("shop_order");
    const dead = proc();
    dead.shop.applyPaid = never;
    void handleConnectEvent(dead.d, ev);
    await tick();
    const a = proc(LATER);
    const b = proc(LATER);
    a.shop.applyPaid = b.shop.applyPaid = async (mo: string) => {
      await tick();
      a.shop.paid.push({ merchantOrder: mo, amountCents: 0, paymentIntent: null });
    };
    await Promise.allSettled([handleConnectEvent(a.d, ev), handleConnectEvent(b.d, ev)]);
    expect(a.shop.paid).toHaveLength(1);
  });

  it("si al reaplicar vuelve a fallar, la sesión sigue «paid» y el siguiente reintento completa", async () => {
    const { sessionId, ev } = await order("shop_order");
    const dead = proc();
    dead.shop.applyPaid = never;
    void handleConnectEvent(dead.d, ev);
    await tick();
    const failing = proc(LATER);
    failing.shop.failNext = true;
    await expect(handleConnectEvent(failing.d, ev)).rejects.toThrow("fallo al aplicar");
    expect((await failing.store.getCheckout(sessionId))?.status).toBe("paid");
    expect(await outcomeOf(ev.id)).toBe("failed");
    const next = proc(LATER);
    expect(await handleConnectEvent(next.d, ev)).toBe("applied");
    expect(next.shop.paid).toHaveLength(1);
  });
});
