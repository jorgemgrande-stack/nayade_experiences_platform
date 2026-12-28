/**
 * Recuperación de pagos, parte 2 (bandeja de Redsys y barrido) con la aplicación REAL sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL): la ruta firmada de verdad, datos sintéticos y ninguna salida de red.
 * Pedido DIRECTO (factura por reserva: se sustituye `isGenericShopOrder`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";
import { splitStatements } from "../scripts/db/migrationLib";
import { LEASE_MS } from "./paymentRecovery/common";

const owner = vi.hoisted(() => [] as string[]);
vi.mock("./_core/notification", async (original) => ({
  ...(await original<typeof import("./_core/notification")>()),
  notifyOwner: async (p: { title: string }) => (owner.push(p.title), true),
}));
vi.mock("./shopOrdersDb", async (original) => ({ ...(await original<typeof import("./shopOrdersDb")>()), isGenericShopOrder: async () => false }));

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const KEY = Buffer.alloc(24, 7).toString("base64");

function sign(params: string, order: string): string {
  const block = Buffer.alloc(Math.ceil(order.length / 8) * 8, 0);
  Buffer.from(order, "utf8").copy(block);
  const cipher = crypto.createCipheriv("des-ede3-cbc", Buffer.from(KEY, "base64"), Buffer.alloc(8, 0));
  cipher.setAutoPadding(false);
  const derived = Buffer.concat([cipher.update(block), cipher.final()]);
  return crypto.createHmac("sha256", derived).update(params).digest("base64");
}

interface NoticeOptions {
  code?: string;
  auth?: string;
  amount?: number;
  merchant?: string;
  terminal?: string;
  currency?: string;
  hour?: string;
}

function notice(order: string, amount: number, o: NoticeOptions = {}) {
  const params = Buffer.from(JSON.stringify({
    Ds_Date: "28%2F12%2F2026", Ds_Hour: o.hour ?? "10%3A00", Ds_Order: order, Ds_Amount: String(o.amount ?? amount), Ds_Currency: o.currency ?? "978",
    Ds_MerchantCode: o.merchant ?? "999008881", Ds_Terminal: o.terminal ?? "001", Ds_Response: o.code ?? "0000", Ds_TransactionType: "0",
    Ds_AuthorisationCode: o.code && o.code !== "0000" ? "++++++" : (o.auth ?? "111111"),
  })).toString("base64");
  return { Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: sign(params, order) };
}

describe.skipIf(!URL_)("bandeja de avisos de Redsys (aplicación real, MySQL real)", () => {
  let ess: EssentialApp;
  let product = 0;
  let buyer = 0;

  const post = (body: ReturnType<typeof notice>, co: Co = "a") =>
    ess.call(co, "POST", "/api/redsys/notification", { raw: new URLSearchParams(body).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const newOrder = async () => {
    const i = ++buyer;
    const r = await ess.m("a", "reservations.cartCheckout", { customerName: `Compradora ${i}`, customerEmail: `c${i}@comprador.example`, customerPhone: "600 111 222", origin: `https://${ess.host("a")}`, items: [{ productId: product, bookingDate: "", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, total: data(r).totalAmountCents as number };
  };
  const rowsFor = (mo: string, co: Co = "a") => ess.sql(co, "SELECT status, duplicates, attempts, last_error, authorized FROM payment_notifications WHERE merchant_order = ? ORDER BY id", [mo]);
  const reservation = async (mo: string) => (await ess.sql("a", "SELECT status, invoiceId FROM reservations WHERE merchant_order = ?", [mo]))[0];
  const incidents = async (mo: string): Promise<string[]> => {
    const [r] = await ess.sql("a", "SELECT changes_log AS log FROM reservations WHERE merchant_order = ? ORDER BY id", [mo]);
    const log = typeof r.log === "string" ? JSON.parse(r.log) : (r.log ?? []);
    return log.filter((e: { action: string }) => e.action === "cobro_no_aplicado").map((e: { reason: string }) => e.reason);
  };
  const alertsFor = (mo: string) => owner.filter((t) => t.includes(mo));
  const count = async (mo: string, table: string, col = "reservationId") =>
    Number((await ess.sql("a", `SELECT COUNT(*) AS n FROM ${table} x JOIN reservations r ON r.id = x.${col} WHERE r.merchant_order = ?`, [mo]))[0].n);
  const effectsOnce = async (mo: string) => [await count(mo, "invoices"), await count(mo, "bookings"), await count(mo, "transactions", "reservationId_tx")];
  /** La ruta contesta OK antes de procesar: se espera a que no quede nada en curso. */
  const settled = async (mo: string) => {
    for (let i = 0; i < 200; i++) {
      const rows = await rowsFor(mo);
      if (rows.length && rows.every((r) => r.status !== "processing")) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`sin terminar: ${JSON.stringify(await rowsFor(mo))}`);
  };
  const inTenant = async <T>(fn: () => Promise<T>, co: Co = "a") => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    return withTenantDb(ess.ids[co], fn);
  };
  const processor = async () => {
    const routes = await import("./redsysRoutes");
    return { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending };
  };
  const sweep = async (ahead = 0, co: Co = "a") => {
    const { runRecoverySweep } = await import("./paymentRecovery/sweepJob");
    const p = await processor();
    return inTenant(() => runRecoverySweep({ processor: p, now: () => Date.now() + ahead }), co);
  };
  /** El proceso guarda el aviso, contesta OK y muere antes de hacer nada (reinicio o despliegue). */
  const receiveAndDie = async (body: ReturnType<typeof notice>) => {
    const { receiveRedsysNotice } = await import("./paymentRecovery/inbox");
    const { validateRedsysNotification } = await import("./redsys");
    const r = await inTenant(() => receiveRedsysNotice(body, validateRedsysNotification(body)));
    expect(r.action).toBe("process");
  };
  const protectedOrders = async (orders: string[], co: Co = "a") => {
    const { ordersProtectedFromCleanup } = await import("./paymentRecovery/inbox");
    return inTenant(() => ordersProtectedFromCleanup(orders), co);
  };
  const asRoot = async (q: string) => {
    const [{ db }] = await ess.sql("a", "SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      await c.query(q);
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

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "payinbox");
    const admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "products.createCategory", { slug: "ropa", name: "Ropa" }, admin)).status).toBe(200);
    expect((await ess.m("a", "products.createLocation", { slug: "tienda", name: "Tienda" }, admin)).status).toBe(200);
    const [c] = await ess.sql("a", "SELECT id FROM categories LIMIT 1");
    const [l] = await ess.sql("a", "SELECT id FROM locations LIMIT 1");
    expect((await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "24.20", productType: "own" }, admin)).status).toBe(200);
    product = (await ess.sql("a", "SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, admin)).status).toBe(200);
    process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
  }, 300_000);
  afterAll(async () => {
    delete process.env.PAYMENT_RECOVERY_TENANTS;
    await ess?.close();
  });

  it("encendido pero sin la 0119: todo sigue como antes", async () => {
    const o = await newOrder();
    expect((await post(notice(o.mo, o.total))).text).toBe("OK");
    await vi.waitFor(async () => expect((await reservation(o.mo)).invoiceId).toBeTruthy(), { timeout: 10_000 });
    expect((await protectedOrders([o.mo])).size).toBe(0);
    expect((await sweep()).skipped).toBe("sin_tablas");
    // Desde aquí, con las tablas
    const sql = fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8");
    for (const stmt of splitStatements(sql)) await asRoot(stmt);
  }, 60_000);

  it("apagado, con tablas: ni guarda ni consulta la bandeja", async () => {
    process.env.PAYMENT_RECOVERY_TENANTS = "otra-empresa";
    try {
      const o = await newOrder();
      expect((await post(notice(o.mo, o.total))).text).toBe("OK");
      await vi.waitFor(async () => expect((await reservation(o.mo)).invoiceId).toBeTruthy(), { timeout: 10_000 });
      expect(await rowsFor(o.mo)).toEqual([]);
      expect((await sweep()).skipped).toBe("apagado");
    } finally {
      process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
    }
  });

  it("aviso correcto: guardado, contestado OK y completado", async () => {
    const o = await newOrder();
    expect((await post(notice(o.mo, o.total))).text).toBe("OK");
    expect((await settled(o.mo))[0]).toMatchObject({ status: "done", attempts: 1 });
    expect(await effectsOnce(o.mo)).toEqual([1, 1, 1]);
    expect((await protectedOrders([o.mo])).size).toBe(0);
  });

  it("repetidos y simultáneos: una fila y los efectos una vez; el barrido no encuentra nada", async () => {
    const o = await newOrder();
    const body = notice(o.mo, o.total);
    const res = await Promise.all(Array.from({ length: 6 }, () => post(body)));
    expect(res.map((r) => r.text)).toEqual(Array(6).fill("OK"));
    expect(await settled(o.mo)).toEqual([expect.objectContaining({ status: "done", duplicates: 5 })]);
    expect((await post(body)).text).toBe("OK");
    expect((await sweep(LEASE_MS)).notices).toEqual({ done: 0, review: 0, retry: 0, failed: 0, lost: 0 });
    expect(await effectsOnce(o.mo)).toEqual([1, 1, 1]);
  });

  it("segundo cobro real del mismo pedido: apartado para revisar, sin repetir efectos", async () => {
    const o = await newOrder();
    await post(notice(o.mo, o.total));
    await settled(o.mo);
    expect((await post(notice(o.mo, o.total, { auth: "222222", hour: "10%3A05" }))).text).toBe("OK");
    await vi.waitFor(async () => expect((await rowsFor(o.mo)).map((r) => r.status)).toEqual(["done", "review"]), { timeout: 10_000 });
    expect((await rowsFor(o.mo))[1].last_error).toMatch(/segundo cobro/);
    expect(await incidents(o.mo)).toEqual(["cobro_duplicado"]);
    expect(alertsFor(o.mo)).toHaveLength(1);
    expect(await effectsOnce(o.mo)).toEqual([1, 1, 1]);
  });

  it("muerte tras el OK: la limpieza no lo da por abandonado y el barrido lo completa una sola vez", async () => {
    const o = await newOrder();
    await receiveAndDie(notice(o.mo, o.total));
    expect((await reservation(o.mo)).status).toBe("pending_payment");
    expect(await protectedOrders([o.mo, "9999NADA"])).toEqual(new Set([o.mo]));
    expect((await protectedOrders([o.mo], "b")).size).toBe(0);
    // Mientras dura la reserva del primer proceso nadie lo toca
    expect((await sweep()).notices.done).toBe(0);
    const both = await Promise.all([sweep(LEASE_MS), sweep(LEASE_MS), post(notice(o.mo, o.total))]);
    expect((both[0] as Awaited<ReturnType<typeof sweep>>).notices.done + (both[1] as Awaited<ReturnType<typeof sweep>>).notices.done).toBe(1);
    expect(await settled(o.mo)).toEqual([expect.objectContaining({ status: "done", attempts: 2 })]);
    expect(await effectsOnce(o.mo)).toEqual([1, 1, 1]);
    expect((await protectedOrders([o.mo])).size).toBe(0);
  });

  it("corte al marcar pagado, al facturar y al cerrar el aviso: se reintenta sin duplicar", async () => {
    const steps = [
      "BEFORE UPDATE ON reservations FOR EACH ROW BEGIN IF OLD.status = 'pending_payment' AND NEW.status = 'paid' THEN",
      "BEFORE UPDATE ON reservations FOR EACH ROW BEGIN IF OLD.invoiceId IS NULL AND NEW.invoiceId IS NOT NULL THEN",
      "BEFORE INSERT ON transactions FOR EACH ROW BEGIN IF 1 = 1 THEN",
      "BEFORE UPDATE ON payment_notifications FOR EACH ROW BEGIN IF NEW.status = 'done' THEN",
    ];
    for (const step of steps) {
      const o = await newOrder();
      await failing(step, async () => {
        expect((await post(notice(o.mo, o.total))).text).toBe("OK");
        await new Promise((r) => setTimeout(r, 1500));
      });
      await sweep(LEASE_MS);
      const [row] = await settled(o.mo);
      expect(row.status, step).toBe("done");
      const [invoices, bookings, transactions] = await effectsOnce(o.mo);
      expect([invoices, bookings], step).toEqual([1, 1]);
      // El apunte contable cortado lo rehará el libro de efectos: aquí solo se garantiza que no se duplica
      expect(transactions, step).toBeLessThanOrEqual(1);
    }
  }, 60_000);

  it("fallo persistente: espera creciente y, agotado, queda como incidencia protegida", async () => {
    const o = await newOrder();
    await failing("BEFORE UPDATE ON reservations FOR EACH ROW BEGIN IF OLD.invoiceId IS NULL AND NEW.invoiceId IS NOT NULL THEN", async () => {
      await post(notice(o.mo, o.total));
      await settled(o.mo);
      expect((await sweep(30_000)).notices.retry).toBe(0);
      for (let i = 1; i <= 10; i++) await sweep(i * 13 * 60 * 60_000);
    });
    const [row] = await rowsFor(o.mo);
    expect(row).toMatchObject({ status: "failed", attempts: 8 });
    expect(row.last_error).toMatch(/factura/);
    expect((await protectedOrders([o.mo])).has(o.mo)).toBe(true);
  }, 60_000);

  it("base sin poder guardar (rota o lenta): error a Redsys, nada marcado pagado, y el reenvío entra", async () => {
    const o = await newOrder();
    await failing("BEFORE INSERT ON payment_notifications FOR EACH ROW BEGIN IF 1 = 1 THEN", async () => {
      const r = await post(notice(o.mo, o.total));
      expect([r.status, r.text]).toEqual([503, "KO"]);
    });
    const [{ db }] = await ess.sql("a", "SELECT DATABASE() AS db");
    const locker = await mysql.createConnection({ uri: URL_!, database: db });
    await locker.query("LOCK TABLES payment_notifications WRITE");
    try {
      const t0 = Date.now();
      expect((await post(notice(o.mo, o.total))).status).toBe(503);
      expect(Date.now() - t0).toBeLessThan(8_000);
    } finally {
      await locker.query("UNLOCK TABLES");
      await locker.end();
    }
    expect((await reservation(o.mo)).status).toBe("pending_payment");
    // El guardado que quedó esperando entra al soltarse el bloqueo: no se pierde, lo completa el barrido
    await post(notice(o.mo, o.total));
    await sweep(LEASE_MS);
    await vi.waitFor(async () => expect((await reservation(o.mo)).status).toBe("paid"), { timeout: 10_000 });
    expect((await settled(o.mo))[0].status).toBe("done");
    expect((await effectsOnce(o.mo))[0]).toBe(1);
  }, 60_000);

  it("avisos desordenados: denegado tras autorizado no deshace; autorizado tras denegado queda como incidencia", async () => {
    const a = await newOrder();
    await post(notice(a.mo, a.total));
    await settled(a.mo);
    await post(notice(a.mo, a.total, { code: "0190" }));
    await vi.waitFor(async () => expect((await rowsFor(a.mo)).map((r) => r.status)).toEqual(["done", "done"]), { timeout: 10_000 });
    expect((await reservation(a.mo)).status).toBe("paid");

    const b = await newOrder();
    await post(notice(b.mo, b.total, { code: "0190" }));
    await settled(b.mo);
    await post(notice(b.mo, b.total));
    await vi.waitFor(async () => expect((await rowsFor(b.mo)).map((r) => r.status)).toEqual(["done", "review"]), { timeout: 10_000 });
    expect((await rowsFor(b.mo))[1].last_error).toMatch(/constaba como no pagado/);
    expect(alertsFor(b.mo)).toHaveLength(1);
  });

  it("pago tardío tras la anulación automática por abandono: se recupera", async () => {
    const o = await newOrder();
    await inTenant(async () => {
      const { appendLog, cancelEntry, CANCEL_AUTO_ABANDONED } = await import("./paymentRevival");
      const { reservations } = await import("../drizzle/schema");
      const { eq } = await import("drizzle-orm");
      const d = (await (await import("./db")).getDb())!;
      await d.update(reservations).set({ status: "cancelled", changesLog: appendLog(cancelEntry(CANCEL_AUTO_ABANDONED, "Sistema")) } as any).where(eq(reservations.merchantOrder, o.mo));
    });
    await post(notice(o.mo, o.total));
    expect((await settled(o.mo))[0].status).toBe("done");
    expect((await reservation(o.mo)).status).toBe("paid");
    expect(alertsFor(o.mo)).toEqual([]);
  });

  it("anulada a mano: no revive, ni al llegar el aviso ni desde el barrido; acaba en revisión con UN solo aviso", async () => {
    const admin = await ess.login("a", "admin");
    const cancelByPerson = async (mo: string) => {
      await ess.sql("a", "UPDATE reservations SET reservation_number = ? WHERE merchant_order = ?", [`RES-P-${mo}`, mo]);
      expect((await ess.m("a", "cancellations.batchCancelDirect", { reservationNumbers: [`RES-P-${mo}`] }, admin)).status).toBe(200);
    };
    const check = async (mo: string) => {
      expect((await settled(mo)).map((r) => r.status)).toEqual(["review"]);
      expect((await rowsFor(mo))[0].last_error).toMatch(/anulada por una persona/);
      expect((await reservation(mo)).status).toBe("cancelled");
      expect(await effectsOnce(mo)).toEqual([0, 0, 0]);
      expect(await incidents(mo)).toEqual(["anulada_por_persona"]);
      expect(alertsFor(mo)).toHaveLength(1);
    };
    const live = await newOrder();
    await cancelByPerson(live.mo);
    expect((await post(notice(live.mo, live.total))).text).toBe("OK");
    await vi.waitFor(async () => expect((await rowsFor(live.mo))[0]?.status).toBe("review"), { timeout: 10_000 });
    expect((await post(notice(live.mo, live.total))).text).toBe("OK");
    await sweep(LEASE_MS);
    await check(live.mo);

    // Guardado y contestado; la persona anula antes de que el barrido lo retome
    const late = await newOrder();
    await receiveAndDie(notice(late.mo, late.total));
    await cancelByPerson(late.mo);
    await sweep(LEASE_MS);
    await check(late.mo);
  }, 60_000);

  it("cobrada, sin cerrar el aviso y anulada después: el reintento no lo trata como cobro pendiente", async () => {
    const o = await newOrder();
    await failing("BEFORE UPDATE ON payment_notifications FOR EACH ROW BEGIN IF NEW.status = 'done' THEN", async () => {
      await post(notice(o.mo, o.total));
      await vi.waitFor(async () => expect((await reservation(o.mo)).invoiceId).toBeTruthy(), { timeout: 10_000 });
      await new Promise((r) => setTimeout(r, 500));
    });
    await ess.sql("a", "UPDATE reservations SET status = 'cancelled', status_reservation = 'ANULADA' WHERE merchant_order = ?", [o.mo]);
    await sweep(LEASE_MS);
    expect((await settled(o.mo))[0].status).toBe("done");
    expect((await reservation(o.mo)).status).toBe("cancelled");
    expect(alertsFor(o.mo)).toEqual([]);
  }, 60_000);

  it("valida comercio, terminal, moneda, pedido, importe y firma", async () => {
    const o = await newOrder();
    const cases: Array<[NoticeOptions, RegExp]> = [
      [{ merchant: "111111111" }, /comercio/],
      [{ terminal: "002" }, /terminal/],
      [{ currency: "840" }, /moneda/],
    ];
    for (const [opts, why] of cases) {
      expect((await post(notice(o.mo, o.total, opts))).text).toBe("OK");
      const rows = await settled(o.mo);
      expect(rows.at(-1)).toMatchObject({ status: "review" });
      expect(rows.at(-1)!.last_error).toMatch(why);
    }
    expect((await reservation(o.mo)).status).toBe("pending_payment");

    const big = await newOrder();
    await post(notice(big.mo, big.total + 1));
    expect((await settled(big.mo))[0].last_error).toMatch(/no coincide/);
    expect((await reservation(big.mo)).status).toBe("pending_payment");

    await post(notice("9999SINRES", 500));
    expect((await settled("9999SINRES"))[0].last_error).toMatch(/sin reserva/);

    const forged = notice(o.mo, o.total);
    forged.Ds_Signature = Buffer.alloc(32, 1).toString("base64");
    const before = (await rowsFor(o.mo)).length;
    expect((await post(forged)).status).toBe(400);
    expect((await rowsFor(o.mo)).length).toBe(before);
  }, 60_000);

  it("otra empresa apagada: ni filas ni acceso a las de la primera", async () => {
    const o = await newOrder();
    const r = await post(notice(o.mo, o.total), "b");
    expect(r.status).toBe(400); // sin cuenta de cobro, la firma no vale
    expect(await rowsFor(o.mo)).toEqual([]);
    expect((await sweep(LEASE_MS, "b")).skipped).toBe("apagado");
  });

  it("desactivar con un cobro guardado sin cerrar: la limpieza sigue sin darlo por abandonado", async () => {
    const o = await newOrder();
    await receiveAndDie(notice(o.mo, o.total));
    process.env.PAYMENT_RECOVERY_TENANTS = "";
    try {
      expect(await protectedOrders([o.mo, "9999NADA"])).toEqual(new Set([o.mo]));
    } finally {
      process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
    }
    await sweep(LEASE_MS);
    expect((await settled(o.mo))[0].status).toBe("done");
  });

  it("aviso retomado más de 72 h después de recibirse: se cierra el pedido sin confirmaciones atrasadas", async () => {
    const o = await newOrder();
    await receiveAndDie(notice(o.mo, o.total));
    await ess.sql("a", "UPDATE payment_notifications SET received_at = received_at - ? WHERE merchant_order = ?", [73 * 60 * 60_000, o.mo]);
    const before = ess.mails.length;
    await sweep(LEASE_MS);
    await sweep(2 * LEASE_MS);
    expect((await reservation(o.mo)).status).toBe("paid");
    expect((await effectsOnce(o.mo))).toEqual([1, 1, 1]);
    expect(ess.mails.length).toBe(before);
    const mails = await ess.sql("a", "SELECT status, last_error FROM post_payment_effects WHERE subject_id = ? AND kind LIKE 'mail%'", [o.mo]);
    expect(mails.length).toBeGreaterThan(0);
    for (const m of mails) expect(m).toEqual({ status: "failed", last_error: "fuera de plazo" });
  });

  it("medida: consultas de la bandeja por aviso y coste de una pasada sin trabajo", async () => {
    const general = async () => Number((await ess.sql("a", "SHOW GLOBAL STATUS LIKE 'Questions'"))[0].Value);
    const t0 = await general();
    const overhead = (await general()) - t0;
    const before = await general();
    await sweep();
    const idle = (await general()) - before - overhead;
    const o = await newOrder();
    const body = notice(o.mo, o.total);
    const times: number[] = [];
    const { receiveRedsysNotice } = await import("./paymentRecovery/inbox");
    const { validateRedsysNotification } = await import("./redsys");
    for (let i = 0; i < 1; i++) {
      const s = performance.now();
      await inTenant(() => receiveRedsysNotice(body, validateRedsysNotification(body)));
      times.push(performance.now() - s);
    }
    console.log(`[medida] pasada sin trabajo: ${idle} sentencias; guardar el aviso antes del OK: ${times[0].toFixed(1)} ms`);
    expect(idle).toBeLessThanOrEqual(12);
  });
});
