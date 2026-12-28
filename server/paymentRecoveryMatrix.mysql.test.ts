/**
 * Recuperación de pagos: matriz del ensayo de la 0119 con la aplicación REAL sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL). Completa a paymentRecovery{Stores,Inbox,Effects,Circuits}: proceso matado de verdad,
 * desactivar con pendientes, dos empresas encendidas, sin disponibilidad, reembolso adelantado, REAV, sesiones
 * recurrentes, ningún cargo y coste en MySQL. Datos sintéticos, pasarela simulada y ninguna salida de red.
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";
import { splitStatements } from "../scripts/db/migrationLib";
import { LEASE_MS } from "./paymentRecovery/common";

const mode = vi.hoisted(() => ({ shop: false }));
/** Cualquier intento de usar una pasarela desde este proceso queda anotado aquí. */
const gateway = vi.hoisted(() => [] as string[]);
vi.mock("./shopOrdersDb", async (original) => ({ ...(await original<typeof import("./shopOrdersDb")>()), isGenericShopOrder: async (rows: Array<{ quoteId?: number | null }>) => mode.shop && rows.every((r) => !r.quoteId) }));
vi.mock("stripe", () => ({
  default: class {
    constructor() {
      gateway.push("new Stripe()");
    }
  },
}));
vi.mock("./redsys", async (original) => {
  const real = await original<typeof import("./redsys")>();
  return { ...real, buildRedsysForm: (...a: Parameters<typeof real.buildRedsysForm>) => (gateway.push("buildRedsysForm"), real.buildRedsysForm(...a)) };
});

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const KEY = Buffer.alloc(24, 7).toString("base64");
const ROOT = path.resolve(__dirname, "..");
vi.setConfig({ testTimeout: 120_000 });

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
  return { Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: crypto.createHmac("sha256", derived).update(params).digest("base64") };
}

describe.skipIf(!URL_)("matriz de recuperación de pagos (aplicación real, MySQL real)", () => {
  let ess: EssentialApp;
  let product = 0;
  let buyer = 0;
  const outbound: string[] = [];
  const children: ChildProcess[] = [];
  const realConnect = net.Socket.prototype.connect;

  const q = <T = any>(sql: string, args: unknown[] = [], co: Co = "a") => ess.sql<T>(co, sql, args);
  const one = async (sql: string, args: unknown[] = []) => Number((await q(sql, args))[0].n);
  const inTenant = async <T>(fn: () => Promise<T>, co: Co = "a") => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    return withTenantDb(ess.ids[co], fn);
  };
  const post = (body: ReturnType<typeof notice>) =>
    ess.call("a", "POST", "/api/redsys/notification", { raw: new URLSearchParams(body).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const newOrder = async () => {
    const i = ++buyer;
    const email = `m${i}@comprador.example`;
    const r = await ess.m("a", "reservations.cartCheckout", { customerName: `Compradora ${i}`, customerEmail: email, customerPhone: "600 111 222", origin: `https://${ess.host("a")}`, items: [{ productId: product, bookingDate: "", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, total: data(r).totalAmountCents as number, email };
  };
  const effects = (subject: string, co: Co = "a") => q("SELECT effect_key, kind, status, attempts, last_error FROM post_payment_effects WHERE subject_id = ? ORDER BY id", [subject], co);
  const open = async (subject: string) => (await effects(subject)).filter((e) => !["done", "skipped"].includes(e.status));
  const noticesOf = (mo: string) => q("SELECT status, attempts, duplicates, last_error FROM payment_notifications WHERE merchant_order = ? ORDER BY id", [mo]);
  const mailsTo = (email: string) => ess.mails.filter((m) => m.to.some((t) => t.email === email));
  const reservation = async (mo: string) => (await q("SELECT id, status, invoiceId FROM reservations WHERE merchant_order = ?", [mo]))[0];
  const counts = async (mo: string) => {
    const r = await reservation(mo);
    return {
      invoices: await one("SELECT COUNT(*) AS n FROM invoices WHERE reservationId = ?", [r.id]),
      bookings: await one("SELECT COUNT(*) AS n FROM bookings WHERE reservationId = ?", [r.id]),
      transactions: await one("SELECT COUNT(*) AS n FROM transactions WHERE reservationId_tx = ?", [r.id]),
    };
  };
  const complete = { invoices: 1, bookings: 1, transactions: 1 };
  const processor = async () => {
    const routes = await import("./redsysRoutes");
    return { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending };
  };
  const sweep = async (ahead = 0, co: Co = "a") => {
    const { runRecoverySweep } = await import("./paymentRecovery/sweepJob");
    const p = await processor();
    return inTenant(() => runRecoverySweep({ processor: p, now: () => Date.now() + ahead, batch: 100 }), co);
  };
  const payAndDie = async (mo: string, total: number) => {
    const { markPaidWithEffects } = await import("./paymentRecovery/handlers/orderPlan");
    expect(await inTenant(() => markPaidWithEffects(mo, JSON.stringify({ Ds_Order: mo, Ds_AuthorisationCode: "111111" }), "0000", total))).toBe(1);
  };
  const receiveAndDie = async (body: ReturnType<typeof notice>) => {
    const { receiveRedsysNotice } = await import("./paymentRecovery/inbox");
    const { validateRedsysNotification } = await import("./redsys");
    expect((await inTenant(() => receiveRedsysNotice(body, validateRedsysNotification(body)))).action).toBe("process");
  };
  const dbName = async (co: Co = "a") => (await q<{ db: string }>("SELECT DATABASE() AS db", [], co))[0].db;
  const connect = async (co: Co = "a") => mysql.createConnection({ uri: URL_!, database: await dbName(co) });
  const asRoot = async (sql: string, co: Co = "a") => {
    const c = await connect(co);
    try {
      return (await c.query(sql))[0] as any;
    } finally {
      await c.end();
    }
  };
  const migrate = async (co: Co) => {
    for (const stmt of splitStatements(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8"))) await asRoot(stmt, co);
  };
  const only = (...cos: Co[]) => (process.env.PAYMENT_RECOVERY_TENANTS = cos.map((c) => ess.ids[c]).join(","));

  /**
   * Arranca OTRO proceso, lo deja detenido en una escritura sobre `table` (bloqueada desde fuera) y lo mata sin aviso,
   * como un despliegue o un reinicio a mitad de trabajo.
   */
  const killMidway = async (table: string, args: string[], seen?: () => Promise<void>) => {
    const locker = await connect();
    const watcher = await mysql.createConnection({ uri: URL_! });
    const db = await dbName();
    let log = "";
    await locker.query(`LOCK TABLES \`${table}\` WRITE`);
    try {
      const child = spawn(process.execPath, ["--import", "tsx", path.join(__dirname, "paymentRecoveryCrashChild.testkit.ts"), ...args], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
      children.push(child);
      child.stdout!.on("data", (d) => (log += d));
      child.stderr!.on("data", (d) => (log += d));
      const exited = new Promise<void>((r) => child.on("exit", () => r()));
      const blocked = async () => {
        const [rows] = await watcher.query("SELECT COUNT(*) AS n FROM information_schema.processlist WHERE db = ? AND state LIKE 'Waiting for table%'", [db]);
        return Number((rows as any[])[0].n) > 0;
      };
      for (let i = 0; !(await blocked()); i++) {
        if (child.exitCode !== null || i > 600) throw new Error(`el proceso no llegó a la escritura bloqueada:\n${log.slice(-3000)}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      await seen?.();
      child.kill("SIGKILL");
      await exited;
    } finally {
      await locker.query("UNLOCK TABLES");
      await locker.end();
      await watcher.end();
    }
    // La sentencia que quedó esperando termina o se deshace sola
    await new Promise((r) => setTimeout(r, 500));
  };

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "paymtx");
    const faked = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      outbound.push(String(input instanceof URL ? input.href : typeof input === "string" ? input : input.url));
      return faked(input, init);
    }) as typeof fetch;
    // Toda conexión TCP fuera de esta máquina queda anotada (las pasarelas usan http/https, no solo fetch)
    net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
      const o = Array.isArray(args[0]) ? args[0][0] : args[0];
      const host = typeof o === "object" ? (o.path ? "localhost" : (o.host ?? "localhost")) : typeof args[1] === "string" ? args[1] : "localhost";
      if (!/^(127\.|localhost$|::1$)/.test(host) && !URL_!.includes(host)) {
        outbound.push(`tcp://${host}`);
        throw new Error(`Salida de red bloqueada en pruebas: ${host}`);
      }
      return (realConnect as any).apply(this, args);
    } as typeof net.Socket.prototype.connect;
    const admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "products.createCategory", { slug: "ropa", name: "Ropa" }, admin)).status).toBe(200);
    expect((await ess.m("a", "products.createLocation", { slug: "tienda", name: "Tienda" }, admin)).status).toBe(200);
    const [c] = await q("SELECT id FROM categories LIMIT 1");
    const [l] = await q("SELECT id FROM locations LIMIT 1");
    expect((await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "24.20", productType: "own" }, admin)).status).toBe(200);
    product = (await q("SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, admin)).status).toBe(200);
    await migrate("a");
    only("a");
  }, 600_000);
  afterAll(async () => {
    net.Socket.prototype.connect = realConnect;
    delete process.env.PAYMENT_RECOVERY_TENANTS;
    for (const c of children) c.kill("SIGKILL");
    await ess?.close();
  });

  describe("proceso matado de verdad (despliegue o reinicio)", () => {
    it("antes de guardar el aviso: no hubo OK; el reenvío de Redsys lo completa una sola vez", async () => {
      const o = await newOrder();
      const body = notice(o.mo, o.total);
      await killMidway("payment_notifications", ["notice", ess.ids.a, Buffer.from(JSON.stringify(body)).toString("base64")], async () => {
        expect((await reservation(o.mo)).status).toBe("pending_payment");
      });
      expect((await post(body)).text).toBe("OK");
      await vi.waitFor(async () => expect((await noticesOf(o.mo)).every((n) => n.status !== "processing" || n.duplicates > 0)).toBe(true), { timeout: 10_000 });
      await sweep(LEASE_MS);
      await vi.waitFor(async () => expect((await noticesOf(o.mo)).map((n) => n.status)).toEqual(["done"]), { timeout: 10_000 });
      expect(await counts(o.mo)).toEqual(complete);
      expect(mailsTo(o.email)).toHaveLength(1);
    });

    it("después de guardarlo y de marcar pagado, a mitad de sus efectos: el barrido lo termina sin duplicar", async () => {
      const o = await newOrder();
      await killMidway("bookings", ["notice", ess.ids.a, Buffer.from(JSON.stringify(notice(o.mo, o.total))).toString("base64")], async () => {
        expect((await noticesOf(o.mo)).map((n) => n.status)).toEqual(["processing"]);
        expect((await reservation(o.mo)).status).toBe("paid");
        expect((await open(o.mo)).length).toBeGreaterThan(0);
      });
      await sweep(LEASE_MS);
      await sweep(2 * LEASE_MS);
      expect((await noticesOf(o.mo)).map((n) => n.status)).toEqual(["done"]);
      expect(await open(o.mo)).toEqual([]);
      expect(await counts(o.mo)).toEqual(complete);
    });

    it("durante el barrido, emitiendo la factura: se retoma al caducar la reserva; una factura", async () => {
      const o = await newOrder();
      await payAndDie(o.mo, o.total);
      await killMidway("invoices", ["sweep", ess.ids.a], async () => {
        expect((await effects(o.mo)).some((e) => e.status === "running")).toBe(true);
      });
      // Antes de caducar nadie toca lo que el proceso muerto tenía reclamado
      await sweep();
      expect((await effects(o.mo)).some((e) => e.status === "running")).toBe(true);
      await sweep(LEASE_MS);
      await sweep(2 * LEASE_MS);
      expect(await open(o.mo)).toEqual([]);
      expect(await counts(o.mo)).toEqual(complete);
      expect(mailsTo(o.email).length).toBeLessThanOrEqual(1);
    });
  });

  describe("desactivar con pendientes y reanudar", () => {
    it("desactivado no toca nada; al reanudar se completa una vez, sin duplicar lo hecho mientras tanto", async () => {
      // Copias a la empresa y avisos internos: lo que genera un pedido normal es el máximo por pedido
      const internal = () => ess.mails.filter((m) => !m.to.some((t) => t.email.endsWith("@comprador.example"))).length;
      process.env.NOTIFY_EMAIL = "avisos@empresa.example";
      let start = internal();
      const normal = await newOrder();
      await payAndDie(normal.mo, normal.total);
      await sweep();
      const perOrder = internal() - start;
      start = internal();
      const paid = await newOrder();
      await payAndDie(paid.mo, paid.total);
      const saved = await newOrder();
      await receiveAndDie(notice(saved.mo, saved.total));
      const snapshot = async () => [await effects(paid.mo), await noticesOf(saved.mo), await counts(paid.mo), await counts(saved.mo)];
      const before = await snapshot();

      process.env.PAYMENT_RECOVERY_TENANTS = "";
      try {
        expect((await sweep(LEASE_MS)).skipped).toBe("apagado");
        expect(await snapshot()).toEqual(before);
        // Redsys reenvía mientras está apagado: camino de siempre, que puede completar lo que falte del pedido
        expect((await post(notice(paid.mo, paid.total))).text).toBe("OK");
        await new Promise((r) => setTimeout(r, 2000));
        expect(await effects(paid.mo)).toEqual(before[0]);
      } finally {
        only("a");
      }
      await sweep(LEASE_MS);
      await sweep(2 * LEASE_MS);
      for (const o of [paid, saved]) {
        expect(await open(o.mo), o.mo).toEqual([]);
        expect(await counts(o.mo), o.mo).toEqual(complete);
        expect(mailsTo(o.email), o.mo).toHaveLength(1);
      }
      expect((await noticesOf(saved.mo)).map((n) => n.status)).toEqual(["done"]);
      console.log(`[copias] internos por pedido normal: ${perOrder}; por los dos con desactivación: ${internal() - start}`);
      expect(perOrder).toBeGreaterThan(0);
      expect(internal() - start).toBeLessThanOrEqual(2 * perOrder);
      delete process.env.NOTIFY_EMAIL;
    });

    it("un aviso guardado que se procesa SIN la recuperación (reenvío apagado) no se repite al reanudar", async () => {
      const o = await newOrder();
      await receiveAndDie(notice(o.mo, o.total));
      process.env.PAYMENT_RECOVERY_TENANTS = "";
      try {
        await post(notice(o.mo, o.total));
        await vi.waitFor(async () => expect((await reservation(o.mo)).invoiceId).toBeTruthy(), { timeout: 15_000 });
        await vi.waitFor(() => expect(mailsTo(o.email)).toHaveLength(1), { timeout: 15_000 });
        await new Promise((r) => setTimeout(r, 1000));
      } finally {
        only("a");
      }
      await sweep(LEASE_MS);
      expect((await noticesOf(o.mo)).map((n) => n.status)).toEqual(["done"]);
      expect(await counts(o.mo)).toEqual(complete);
      expect(mailsTo(o.email)).toHaveLength(1);
    });
  });

  it("dos empresas encendidas: cada barrido ve y ejecuta solo lo suyo", async () => {
    await migrate("b");
    only("a", "b");
    try {
      const o = await newOrder();
      await payAndDie(o.mo, o.total);
      // La misma clave de efecto y el mismo pedido en la otra empresa conviven sin mezclarse
      const now = Date.now();
      await q("INSERT INTO post_payment_effects (effect_key, kind, subject_type, subject_id, status, next_attempt_at, created_at, updated_at) VALUES (?, 'order_holds', 'order', ?, 'pending', 0, ?, ?)", [`order:${o.mo}:holds`, o.mo, now, now], "b");
      const mine = await effects(o.mo);
      await sweep(LEASE_MS, "b");
      expect(await effects(o.mo)).toEqual(mine);
      expect((await effects(o.mo, "b")).map((e) => e.status)).toEqual(["skipped"]);
      await sweep();
      expect(await open(o.mo)).toEqual([]);
      expect(await effects(o.mo, "b")).toHaveLength(1);
      expect((await q("SELECT COUNT(*) AS n FROM invoices", [], "b"))[0].n).toBe(0);
    } finally {
      only("a");
    }
  });

  it("sin disponibilidad, con la recuperación encendida: incidencia, sin sobreventa, sin efectos ni confirmación", async () => {
    const { appendLog, cancelEntry, CANCEL_AUTO_ABANDONED } = await import("./paymentRevival");
    const { reservations } = await import("../drizzle/schema");
    const { eq } = await import("drizzle-orm");
    await q("INSERT INTO spa_treatments (slug, name, price, maxPersons, isActive) VALUES ('masaje', 'Masaje', '50.00', 10, 1)");
    const [t] = await q("SELECT MAX(id) AS id FROM spa_treatments");
    await q("INSERT INTO spa_slots (treatmentId, date, startTime, endTime, capacity, bookedCount, status) VALUES (?, '2030-05-10', '10:00', '11:00', 1, 0, 'disponible')", [t.id]);
    const [s] = await q("SELECT MAX(id) AS id FROM spa_slots");
    const email = "spa@comprador.example";
    const order = async (mo: string) => {
      const held = await inTenant(async () => (await import("./inventoryHoldsDb")).holdSpaSlotAndCreateReservation(
        { slotId: Number(s.id), treatmentId: Number(t.id), date: "2030-05-10", units: 1 },
        { productId: Number(t.id), productName: "Masaje", bookingDate: "2030-05-10", people: 1, amountTotal: 5000, customerName: "Spa Prueba", customerEmail: mo === "SPALATE001" ? email : "otra@comprador.example", merchantOrder: mo },
      ));
      expect(held.ok).toBe(true);
      return mo;
    };
    const late = await order("SPALATE001");
    await inTenant(async () => {
      const d = (await (await import("./db")).getDb())!;
      await d.update(reservations).set({ status: "cancelled", changesLog: appendLog(cancelEntry(CANCEL_AUTO_ABANDONED, "Sistema")) } as any).where(eq(reservations.merchantOrder, late));
      await (await import("./inventoryHoldsDb")).applyPaymentToInventoryHolds(late, false);
    });
    const other = await order("SPAOTHER01");
    await post(notice(other, 5000, "C1"));
    await vi.waitFor(async () => expect((await reservation(other)).status).toBe("paid"), { timeout: 15_000 });
    await post(notice(late, 5000, "D1"));
    await vi.waitFor(async () => expect((await noticesOf(late)).map((n) => n.status)).toEqual(["review"]), { timeout: 15_000 });
    await sweep(LEASE_MS);
    expect((await reservation(late)).status).toBe("cancelled");
    expect(await effects(late)).toEqual([]);
    expect(await counts(late)).toEqual({ invoices: 0, bookings: 0, transactions: 0 });
    expect(mailsTo(email)).toHaveLength(0);
    expect((await q("SELECT bookedCount AS c FROM spa_slots WHERE id = ?", [s.id]))[0].c).toBe(1);
  });

  it("reembolso que llega antes de ejecutar los efectos: no se confirma el servicio y queda visible", async () => {
    const o = await newOrder();
    await payAndDie(o.mo, o.total);
    await q("UPDATE reservations SET changes_log = JSON_ARRAY(JSON_OBJECT('action', 'stripe_refund_full', 'ts', 1)) WHERE merchant_order = ?", [o.mo]);
    await sweep();
    expect(mailsTo(o.email)).toHaveLength(0);
    expect((await effects(o.mo)).find((e) => e.kind === "mail_resv_customer")).toMatchObject({ status: "skipped", last_error: expect.stringMatching(/reembolso/) });
    expect((await effects(o.mo)).find((e) => e.kind === "owner_resv")).toMatchObject({ status: "skipped" });
  });

  it("REAV: cortado al crear el expediente y repetido después: un expediente y factura sin IVA repercutido", async () => {
    await q("UPDATE experiences SET fiscalRegime = 'reav', providerPercent = '60', agencyMarginPercent = '40' WHERE id = ?", [product]);
    try {
      const o = await newOrder();
      await payAndDie(o.mo, o.total);
      await asRoot("CREATE TRIGGER fallo_provocado BEFORE INSERT ON reav_expedients FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado'");
      try {
        await sweep();
      } finally {
        await asRoot("DROP TRIGGER fallo_provocado");
      }
      const r = await reservation(o.mo);
      const expedients = () => one("SELECT COUNT(*) AS n FROM reav_expedients WHERE reservationId = ?", [r.id]);
      expect(await expedients()).toBe(0);
      await sweep(60 * 60_000);
      await sweep(3 * 60 * 60_000);
      expect(await open(o.mo)).toEqual([]);
      expect(await expedients()).toBe(1);
      await q("UPDATE post_payment_effects SET status = 'pending', next_attempt_at = 0, attempts = 1 WHERE subject_id = ? AND kind IN ('resv_reav', 'resv_invoice')", [o.mo]);
      await sweep(LEASE_MS);
      expect(await expedients()).toBe(1);
      expect(await counts(o.mo)).toEqual(complete);
      expect(Number((await q("SELECT taxAmount AS v FROM invoices WHERE reservationId = ?", [r.id]))[0].v)).toBe(0);
    } finally {
      await q("UPDATE experiences SET fiscalRegime = 'general' WHERE id = ?", [product]);
    }
  });

  it("sesiones recurrentes de un pedido: cortado al conceder y repetido: un derecho y un aviso", async () => {
    await inTenant(async () => {
      const { saveOffer } = await import("./recurringSessionsDb");
      await saveOffer({ productId: product, variantId: 0, title: "Sesiones", weekday: 1, startTime: "07:30", timezone: "Europe/Madrid", durationMinutes: 30, sessionsCount: 4, leadMinutes: 60, active: true });
    });
    mode.shop = true;
    try {
      const o = await newOrder();
      await payAndDie(o.mo, o.total);
      const rights = () => one("SELECT COUNT(*) AS n FROM recurring_session_entitlements WHERE merchant_order = ?", [o.mo]);
      await asRoot("CREATE TRIGGER fallo_provocado BEFORE INSERT ON recurring_session_entitlements FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado'");
      try {
        await sweep();
      } finally {
        await asRoot("DROP TRIGGER fallo_provocado");
      }
      expect(await rights()).toBe(0);
      await sweep(60 * 60_000);
      expect(await rights()).toBe(1);
      const mails = mailsTo(o.email).length;
      await q("UPDATE post_payment_effects SET status = 'pending', next_attempt_at = 0, attempts = 1 WHERE subject_id = ? AND kind = 'shop_recurring'", [o.mo]);
      await sweep(LEASE_MS);
      expect(await rights()).toBe(1);
      expect(mailsTo(o.email)).toHaveLength(mails);
    } finally {
      mode.shop = false;
    }
  });

  it("ningún barrido ha usado una pasarela ni ha salido a la red", async () => {
    await sweep(24 * 60 * 60_000);
    expect(gateway.filter((g) => g !== "buildRedsysForm")).toEqual([]);
    // El formulario de Redsys solo se construye al abrir un pago en el checkout, nunca al recuperar
    const atCheckout = gateway.length;
    for (let i = 0; i < 3; i++) await sweep((i + 2) * 24 * 60 * 60_000);
    expect(gateway.length).toBe(atCheckout);
    expect(outbound.filter((u) => !u.startsWith("https://api.brevo.com/") && !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(u))).toEqual([]);
  });

  it("medida: sentencias y conexiones en reposo y con cola; planes sobre 50.000 filas por tabla", async () => {
    const root = await mysql.createConnection({ uri: URL_! });
    const db = await dbName();
    const status = async (name: string) => Number(((await root.query(`SHOW GLOBAL STATUS LIKE '${name}'`))[0] as any[])[0].Value);
    const statements = async (fn: () => Promise<unknown>) => {
      await root.query("TRUNCATE mysql.general_log");
      const before = await status("Connections");
      await root.query("SET GLOBAL log_output = 'TABLE', GLOBAL general_log = 'ON'");
      const t0 = performance.now();
      try {
        await fn();
      } finally {
        await root.query("SET GLOBAL general_log = 'OFF'");
      }
      const ms = performance.now() - t0;
      const [rows] = await root.query(`SELECT CONVERT(argument USING utf8mb4) AS s, thread_id FROM mysql.general_log
        WHERE command_type IN ('Query','Execute') AND thread_id <> CONNECTION_ID()`);
      const list = (rows as any[]).filter((r) => !/general_log/.test(r.s));
      return { total: list.length, recovery: list.filter((r) => /payment_notifications|post_payment_effects/.test(r.s)).length, threads: new Set(list.map((r) => r.thread_id)).size, newConnections: (await status("Connections")) - before, ms: Math.round(ms) };
    };
    try {
      await sweep(48 * 60 * 60_000);
      await asRoot("DELETE FROM payment_notifications");
      await asRoot("DELETE FROM post_payment_effects");
      const idle = await statements(() => sweep());

      const queued = [await newOrder(), await newOrder(), await newOrder(), await newOrder(), await newOrder()];
      for (const o of queued) await payAndDie(o.mo, o.total);
      const busy = await statements(() => sweep());
      for (const o of queued) expect(await open(o.mo)).toEqual([]);

      const waiting = [await newOrder(), await newOrder(), await newOrder()];
      for (const o of waiting) await receiveAndDie(notice(o.mo, o.total));
      const notices = await statements(() => sweep(LEASE_MS));

      // Volumen: 50.000 avisos y 50.000 efectos ya cerrados, más unos pocos pendientes e incidencias
      const c = await connect();
      try {
        await c.query("SET SESSION cte_max_recursion_depth = 100000");
        await c.query(`INSERT INTO payment_notifications (provider, route, merchant_order, fingerprint, operation_key, authorized, amount_cents, currency, response_code, auth_code, status, next_attempt_at, purge_after, received_at)
          WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50000)
          SELECT 'redsys', 'shop', CONCAT('V', i), SHA2(CONCAT('f', i), 256), SHA2(CONCAT('o', i), 256), 1, 100, '978', '0000', 'x',
            IF(i % 5000 = 0, 'review', IF(i % 1000 = 1, 'pending', 'done')), IF(i % 1000 = 1, 1, NULL), IF(i % 1000 = 1, NULL, 9999999999999), i FROM n`);
        await c.query(`INSERT INTO post_payment_effects (effect_key, kind, subject_type, subject_id, status, next_attempt_at, deadline_at, created_at, updated_at)
          WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50000)
          SELECT CONCAT('v:', i), 'resv_client', 'order', CONCAT('V', i DIV 12),
            IF(i % 5000 = 0, 'failed', IF(i % 1000 = 1, 'pending', 'done')), IF(i % 1000 = 1, 1, NULL), IF(i % 2 = 0, 1, NULL), i, i FROM n`);
        await c.query("ANALYZE TABLE payment_notifications, post_payment_effects");
        const now = Date.now();
        const plans: Array<[string, string]> = [
          ["avisos vencidos", `SELECT id FROM payment_notifications WHERE status IN ('pending','processing') AND next_attempt_at <= ${now} ORDER BY next_attempt_at, id LIMIT 10`],
          ["aviso repetido", "SELECT id, status FROM payment_notifications WHERE provider = 'redsys' AND route = 'shop' AND (fingerprint = 'a' OR operation_key = 'b') ORDER BY id LIMIT 1"],
          ["segundo cobro", "SELECT id FROM payment_notifications WHERE merchant_order = 'V7' AND provider = 'redsys' AND route = 'shop' AND authorized = 1 AND id < 9999999 LIMIT 1"],
          ["protegidos de la limpieza", "SELECT DISTINCT merchant_order FROM payment_notifications WHERE merchant_order IN ('V1','V2','V3') AND authorized = 1 AND status <> 'done'"],
          ["purga", `SELECT id FROM payment_notifications WHERE purge_after <= ${now} ORDER BY purge_after LIMIT 200`],
          ["incidencias de avisos", "SELECT id FROM payment_notifications WHERE status IN ('review','failed') OR (status = 'pending' AND attempts >= 3) ORDER BY id DESC LIMIT 200"],
          ["efectos vencidos", `SELECT id, kind FROM post_payment_effects WHERE status IN ('pending','running') AND next_attempt_at <= ${now} AND kind IN ('resv_client','resv_invoice') ORDER BY next_attempt_at, id LIMIT 10`],
          ["efectos fuera de plazo", `SELECT * FROM post_payment_effects WHERE status = 'pending' AND deadline_at <= ${now} LIMIT 10`],
          ["efectos cortados sin repetir", `SELECT * FROM post_payment_effects WHERE status = 'running' AND next_attempt_at <= ${now} AND kind IN ('order_ghl') LIMIT 10`],
          ["efectos de un pedido", `SELECT effect_key FROM post_payment_effects WHERE subject_type = 'order' AND subject_id = 'V7' AND status IN ('pending','running') AND next_attempt_at <= ${now} ORDER BY id LIMIT 200`],
          ["¿cobrado con el libro?", "SELECT id FROM post_payment_effects WHERE subject_type = 'order' AND subject_id = 'V7' LIMIT 1"],
          ["incidencias de efectos", "SELECT id FROM post_payment_effects WHERE status IN ('failed','unknown') OR (status = 'skipped' AND last_error LIKE 'bloqueado:%') OR (status = 'pending' AND attempts >= 3) ORDER BY id DESC LIMIT 200"],
        ];
        const table: string[] = [];
        const scans: string[] = [];
        for (const [name, sql] of plans) {
          const [[plan]] = (await c.query(`EXPLAIN ${sql}`)) as any;
          const t0 = performance.now();
          await c.query(sql);
          table.push(`[plan] ${name}: type=${plan.type} key=${plan.key} rows=${plan.rows} extra=${plan.Extra} ${(performance.now() - t0).toFixed(1)} ms`);
          if (plan.type === "ALL") scans.push(name);
        }
        const [sizes] = await c.query("SELECT table_name AS t, ROUND(data_length / 1048576, 1) AS d, ROUND(index_length / 1048576, 1) AS i FROM information_schema.tables WHERE table_schema = ? AND table_name IN ('payment_notifications','post_payment_effects')", [db]);
        const idleBig = await statements(() => sweep());
        console.log([`[medida] en reposo ${JSON.stringify(idle)}`, `[medida] 5 pedidos en cola ${JSON.stringify(busy)}`, `[medida] 3 avisos en cola ${JSON.stringify(notices)}`, `[medida] con 50.000 filas ${JSON.stringify(idleBig)}`, ...table, `[medida] tamaño MB ${JSON.stringify(sizes)}`].join("\n"));
        // Ninguna consulta de las tareas ni de la ruta de cobro recorre la tabla entera
        expect(scans.filter((s) => !s.startsWith("incidencias"))).toEqual([]);
        expect(idle.recovery).toBeLessThanOrEqual(6);
      } finally {
        await c.end();
      }
    } finally {
      await root.end();
    }
  }, 600_000);
});
