/**
 * Cerrojo compartido entre procesos para el estado de la cuenta de cobros (MySQL real, opt-in: REGISTRY_TEST_DATABASE_URL).
 * Dos «procesos» (dos pools independientes sobre la misma base, como dos instancias del Core) releen la cuenta en Stripe a
 * la vez y la primera lectura (restringida) termina DESPUÉS de la segunda (verificada): debe quedar la más reciente.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { splitStatements } from "../../scripts/db/migrationLib";
import type { StripeAccountFacts } from "../../shared/paymentAccounts";
import type { ConnectConfig } from "./config";
import { handleConnectEvent, refreshAccount, type ConnectEvent, type PaymentsDeps } from "./service";
import { mysqlPaymentStore, type PaymentStore } from "./store";
import { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex } from "./testing";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DIR = path.resolve(__dirname, "../../db/migrations");
const DB = `pc_orden_${Date.now().toString(36)}`;
const ACCT = "acct_1TestOrdenMySQL01";
const CONFIG: ConnectConfig = { mode: "test", apiKey: "rk_test_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
const VERIFIED: StripeAccountFacts = { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [], disabledReason: null };
const RESTRICTED: StripeAccountFacts = { chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: true, requirementsDue: ["individual.id_number"], disabledReason: "requirements.past_due" };
const tick = (ms = 50) => new Promise<void>((r) => setTimeout(r, ms));

const updated = (id: string, facts: StripeAccountFacts): ConnectEvent => ({
  id, type: "account.updated", livemode: false, account: ACCT, created: Math.floor(Date.now() / 1000),
  data: { object: { id: ACCT, charges_enabled: facts.chargesEnabled, payouts_enabled: facts.payoutsEnabled, details_submitted: facts.detailsSubmitted, requirements: { past_due: facts.requirementsDue, disabled_reason: facts.disabledReason } } },
});

describe.skipIf(!URL_)("account.updated concurrente entre procesos (MySQL real, GET_LOCK)", () => {
  let admin: mysql.Connection;
  const pools: mysql.Pool[] = [];
  const urlOf = () => {
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    return u.toString();
  };
  /** Un «proceso»: pool propio + almacén propio sobre la MISMA base. */
  const proc = (): { store: PaymentStore; gateway: FakeConnectGateway; d: PaymentsDeps } => {
    const pool = mysql.createPool({ uri: urlOf(), connectionLimit: 4 });
    pools.push(pool);
    const db = drizzle(pool);
    const store = mysqlPaymentStore(async () => db);
    const gateway = new FakeConnectGateway(ACCT);
    const quotes = new FakeQuotes({ id: 1, token: "t".repeat(40), total: "10.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: null, email: null, currency: "EUR" });
    const d: PaymentsDeps = { store, gateway, config: CONFIG, quotes, shop: new FakeShop(), index: new MemoryAccountIndex(), tenantId: "quantum-orden" };
    return { store, gateway, d };
  };
  const row = async () => (await admin.query(`SELECT status, charges_enabled, online_enabled, last_event_id FROM \`${DB}\`.payment_accounts WHERE mode='test'`) as unknown as [any[]])[0][0];

  beforeAll(async () => {
    admin = await mysql.createConnection(URL_!);
    await admin.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
    const c = await mysql.createConnection(urlOf());
    try {
      for (const s of splitStatements(fs.readFileSync(path.join(DIR, "0080_payment_accounts.sql"), "utf8"))) await c.query(s);
      for (const s of splitStatements(fs.readFileSync(path.join(DIR, "0081_payment_checkouts_shop_orders.sql"), "utf8"))) await c.query(s);
    } finally {
      await c.end();
    }
    const now = Date.now();
    await admin.query(`INSERT INTO \`${DB}\`.payment_accounts (provider, mode, account_id, status, connected_at, updated_at) VALUES ('stripe','test',?, 'pendiente', ?, ?)`, [ACCT, now, now]);
  }, 60_000);
  afterAll(async () => {
    for (const p of pools) await p.end().catch(() => undefined);
    await admin?.query(`DROP DATABASE IF EXISTS \`${DB}\``).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  it("el cerrojo del almacén serializa dos procesos: el segundo no empieza hasta que el primero ha escrito", async () => {
    const a = proc();
    const b = proc();
    const trace: string[] = [];
    let releaseA!: () => void;
    const gateA = new Promise<void>((r) => (releaseA = r));
    const runA = a.store.withAccountLock!("k1", async () => {
      trace.push("a:in");
      await gateA;
      trace.push("a:out");
      return "a";
    });
    await tick();
    const runB = b.store.withAccountLock!("k1", async () => {
      trace.push("b:in");
      return "b";
    });
    await tick(200);
    expect(trace).toEqual(["a:in"]);
    releaseA();
    expect(await runA).toBe("a");
    expect(await runB).toBe("b");
    expect(trace).toEqual(["a:in", "a:out", "b:in"]);
    // Claves distintas no se estorban
    const other = b.store.withAccountLock!("k2", async () => "ok");
    expect(await other).toBe("ok");
  });

  it("dos account.updated en dos procesos con la primera lectura más lenta: gana la lectura más reciente", async () => {
    // Misma empresa y misma cuenta en dos «procesos» (dos pools). Como ambos viven en este test, la cola en memoria del
    // servicio también los serializa; el cerrojo de MySQL a solas lo ejercita la prueba anterior. Esta comprueba el resultado
    // extremo a extremo contra la base real: relectura + escritura + registro de eventos.
    const a = proc();
    const b = proc();
    const pending: Array<(f: StripeAccountFacts) => void> = [];
    a.gateway.retrieveAccount = () => new Promise<StripeAccountFacts>((resolve) => pending.push(resolve));
    b.gateway.retrieveAccount = () => new Promise<StripeAccountFacts>((resolve) => pending.push(resolve));

    const first = handleConnectEvent(a.d, updated("evt_my_1", RESTRICTED));
    await tick();
    const second = handleConnectEvent(b.d, updated("evt_my_2", VERIFIED));
    await tick(200);
    // Solo una relectura en vuelo mientras la primera no termina de escribir
    expect(pending).toHaveLength(1);
    pending[0](RESTRICTED);
    expect(await first).toBe("applied");
    expect(await row()).toMatchObject({ status: "restringida", charges_enabled: 0, last_event_id: "evt_my_1" });
    await tick(200);
    expect(pending).toHaveLength(2);
    pending[1](VERIFIED);
    expect(await second).toBe("applied");
    expect(await row()).toMatchObject({ status: "verificada", charges_enabled: 1, last_event_id: "evt_my_2" });
    const events = (await admin.query(`SELECT event_id, outcome FROM \`${DB}\`.payment_events ORDER BY event_id`) as unknown as [any[]])[0];
    expect(events).toEqual([{ event_id: "evt_my_1", outcome: "applied" }, { event_id: "evt_my_2", outcome: "applied" }]);
  });

  it("si Stripe no responde, el cerrojo se libera, no se escribe nada y el evento queda «failed»", async () => {
    const a = proc();
    a.gateway.retrieveAccount = async () => {
      throw new Error("Stripe no disponible");
    };
    await expect(handleConnectEvent(a.d, updated("evt_my_3", RESTRICTED))).rejects.toThrow("Stripe no disponible");
    expect(await row()).toMatchObject({ status: "verificada", charges_enabled: 1, last_event_id: "evt_my_2" });
    const [[e]] = (await admin.query(`SELECT outcome FROM \`${DB}\`.payment_events WHERE event_id='evt_my_3'`)) as unknown as [any[]];
    expect(e.outcome).toBe("failed");
    // El cerrojo quedó libre: otro proceso relee sin esperar
    const b = proc();
    b.gateway.accountFacts = VERIFIED;
    expect((await refreshAccount(b.d, "indira"))?.status).toBe("verificada");
  });
});
