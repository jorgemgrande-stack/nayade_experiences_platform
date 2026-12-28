/**
 * Cobros sobre pedidos anulados (paymentRevival.ts), con la aplicación real sobre MySQL y avisos sintéticos
 * (opt-in, REGISTRY_TEST_DATABASE_URL). Ninguna llamada a pasarelas.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import express from "express";
import http from "node:http";
import mysql from "mysql2/promise";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

vi.mock("./shopOrdersDb", async (original) => ({ ...(await original<typeof import("./shopOrdersDb")>()), isGenericShopOrder: async () => false }));
vi.mock("./_core/expressAuth", async (original) => ({
  ...(await original<typeof import("./_core/expressAuth")>()),
  resolveSessionUser: async (req: { headers: Record<string, unknown> }) => (req.headers["x-test-admin"] ? { id: 1, role: "admin", isActive: true } : (await original<typeof import("./_core/expressAuth")>()).resolveSessionUser(req as never)),
}));

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const MERCHANT = "999008881";

describe.skipIf(!URL_)("cobros que llegan sobre pedidos anulados (MySQL real)", () => {
  let ess: EssentialApp;
  let admin = "";
  let product = 0;
  const KEY = Buffer.alloc(24, 7).toString("base64");

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "anulados");
    admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "products.createCategory", { slug: "ropa", name: "Ropa" }, admin)).status).toBe(200);
    expect((await ess.m("a", "products.createLocation", { slug: "tienda", name: "Tienda" }, admin)).status).toBe(200);
    const [c] = await ess.sql("a", "SELECT id FROM categories LIMIT 1");
    const [l] = await ess.sql("a", "SELECT id FROM locations LIMIT 1");
    expect((await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "24.20", productType: "own" }, admin)).status).toBe(200);
    product = (await ess.sql("a", "SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: MERCHANT, merchantTerminal: "1", merchantKey: KEY } }, admin)).status).toBe(200);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  const inTenant = async <T>(fn: () => Promise<T>) => (await import("./_core/dbRegistry")).withTenantDb(ess.ids.a, fn);

  let buyer = 0;
  const newOrder = async () => {
    const i = ++buyer;
    const r = await ess.m("a", "reservations.cartCheckout", { customerName: `Compradora ${i}`, customerEmail: `c${i}@comprador.example`, customerPhone: "600 111 222", origin: `https://${ess.host("a")}`, items: [{ productId: product, bookingDate: "", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, total: data(r).totalAmountCents as number };
  };

  type O = { mo: string; total: number };
  const raw = (auth: string, extra: Record<string, string> = {}) => ({ Ds_MerchantCode: MERCHANT, Ds_Currency: "978", Ds_AuthorisationCode: auth, ...extra });
  const notify = (o: O, auth = "111111", extra: Record<string, string> = {}, amount = o.total) =>
    inTenant(async () => (await import("./redsysRoutes")).applyPaymentResult({ merchantOrder: o.mo, isAuthorized: true, amount, responseCode: "0000", rawData: raw(auth, extra), provider: "redsys" }));

  /** Anula como la limpieza de abandonados (misma marca de origen). */
  const abandon = (o: O) => inTenant(async () => {
    const { appendLog, cancelEntry, CANCEL_AUTO_ABANDONED } = await import("./paymentRevival");
    const { reservations } = await import("../drizzle/schema");
    const { eq } = await import("drizzle-orm");
    const d = (await (await import("./db")).getDb())!;
    await d.update(reservations).set({ status: "cancelled", changesLog: appendLog(cancelEntry(CANCEL_AUTO_ABANDONED, "Sistema")) } as any).where(eq(reservations.merchantOrder, o.mo));
  });

  const rows = (mo: string) => ess.sql<any>("a", "SELECT id, status, status_reservation AS sr, invoiceId, amount_paid AS paid, changes_log AS log FROM reservations WHERE merchant_order = ? ORDER BY id", [mo]);
  const incidents = async (mo: string): Promise<string[]> => {
    const [r] = await rows(mo);
    const log = typeof r.log === "string" ? JSON.parse(r.log) : (r.log ?? []);
    return log.filter((e: any) => e.action === "cobro_no_aplicado").map((e: any) => e.reason);
  };
  const invoicesOf = async (mo: string) => Number((await ess.sql("a", "SELECT COUNT(*) AS n FROM invoices i JOIN reservations r ON r.id = i.reservationId WHERE r.merchant_order = ?", [mo]))[0].n);
  const resNumber = async (mo: string) => (await ess.sql<any>("a", "SELECT reservation_number AS n FROM reservations WHERE merchant_order = ? ORDER BY id", [mo]))[0].n as string;
  const asRoot = async (q: string) => {
    const [{ db }] = await ess.sql("a", "SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      await c.query(q);
    } finally {
      await c.end();
    }
  };
  const feed = async (co: "a" | "b") => {
    const r = await ess.q(co, "notifications.feed", undefined, await ess.login(co, "admin"));
    expect(r.status, r.text).toBe(200);
    return data(r).sections.find((s: any) => s.kind === "payment_incident");
  };

  it("anulada por una persona: ni avisos repetidos ni simultáneos la reviven; una sola incidencia", async () => {
    const o = await newOrder();
    await ess.sql("a", "UPDATE reservations SET reservation_number = ? WHERE merchant_order = ?", [`RES-P-${o.mo}`, o.mo]);
    expect((await ess.m("a", "cancellations.batchCancelDirect", { reservationNumbers: [`RES-P-${o.mo}`] }, admin)).status).toBe(200);
    await Promise.all(Array.from({ length: 4 }, () => notify(o)));
    await notify(o);
    expect((await rows(o.mo))[0].status).toBe("cancelled");
    expect(await invoicesOf(o.mo)).toBe(0);
    expect(await incidents(o.mo)).toEqual(["anulada_por_persona"]);
  }, 60_000);

  it("una persona anula desde Operaciones algo ya abandonado: deja de ser recuperable", async () => {
    const o = await newOrder();
    await abandon(o);
    const [r] = await rows(o.mo);
    expect((await ess.m("a", "operations.activities.cancelActivity", { reservationId: r.id }, admin)).status).toBe(200);
    await notify(o);
    expect((await rows(o.mo))[0].status).toBe("cancelled");
    expect(await incidents(o.mo)).toEqual(["anulada_por_persona"]);
  }, 60_000);

  it("cobrada y después anulada: el reenvío del aviso original no hace nada; un cargo nuevo es incidencia", async () => {
    const o = await newOrder();
    await notify(o, "222222");
    await ess.sql("a", "UPDATE reservations SET status = 'cancelled', status_reservation = 'ANULADA' WHERE merchant_order = ?", [o.mo]);
    await notify(o, "222222");
    expect(await incidents(o.mo)).toEqual([]);
    await notify(o, "333333");
    await notify(o, "333333");
    expect((await rows(o.mo))[0]).toMatchObject({ status: "cancelled", sr: "ANULADA" });
    expect(await incidents(o.mo)).toEqual(["anulada_por_persona"]);
    expect(await invoicesOf(o.mo)).toBe(1);
  }, 60_000);

  it("anulada por abandono y avisos simultáneos: se reactiva una vez, con una factura", async () => {
    const o = await newOrder();
    await abandon(o);
    await Promise.all(Array.from({ length: 5 }, () => notify(o)));
    expect((await rows(o.mo))[0]).toMatchObject({ status: "paid", sr: "CONFIRMADA", paid: o.total });
    expect(await invoicesOf(o.mo)).toBe(1);
    expect(await incidents(o.mo)).toEqual([]);
  }, 60_000);

  it("sin origen registrado, con importe, comercio o moneda distintos, o servicio pasado: se mantiene anulada", async () => {
    const cases: Array<[string, (o: O) => Promise<unknown>]> = [
      ["origen_desconocido", async (o) => { await ess.sql("a", "UPDATE reservations SET status = 'cancelled' WHERE merchant_order = ?", [o.mo]); await notify(o); }],
      ["importe_no_coincide", async (o) => { await abandon(o); await notify(o, "111111", {}, o.total - 1); }],
      ["comercio_o_moneda", async (o) => { await abandon(o); await notify(o, "111111", { Ds_MerchantCode: "111111111" }); }],
      ["comercio_o_moneda", async (o) => { await abandon(o); await notify(o, "111111", { Ds_Currency: "840" }); }],
      ["servicio_pasado", async (o) => { await abandon(o); await ess.sql("a", "UPDATE reservations SET booking_date = '2020-01-01' WHERE merchant_order = ?", [o.mo]); await notify(o); }],
    ];
    for (const [reason, run] of cases) {
      const o = await newOrder();
      await run(o);
      expect((await rows(o.mo))[0].status, reason).toBe("cancelled");
      expect(await incidents(o.mo), reason).toEqual([reason]);
      expect(await invoicesOf(o.mo)).toBe(0);
    }
  }, 120_000);

  it("reembolso registrado después de anular: no se reactiva", async () => {
    const o = await newOrder();
    await abandon(o);
    await ess.sql("a", "UPDATE reservations SET changes_log = JSON_ARRAY_APPEND(changes_log, '$', JSON_OBJECT('action', 'stripe_refund_full')) WHERE merchant_order = ?", [o.mo]);
    await notify(o);
    expect((await rows(o.mo))[0].status).toBe("cancelled");
    expect(await incidents(o.mo)).toEqual(["reembolso_o_disputa"]);
  }, 60_000);

  it("pedido ya pagado: el mismo cargo repetido no avisa; un segundo cargo sí, una vez y sin duplicar efectos", async () => {
    const o = await newOrder();
    await notify(o, "444444");
    await notify(o, "444444");
    expect(await incidents(o.mo)).toEqual([]);
    await Promise.all([notify(o, "555555"), notify(o, "555555")]);
    expect(await incidents(o.mo)).toEqual(["cobro_duplicado"]);
    expect(await invoicesOf(o.mo)).toBe(1);
  }, 60_000);

  it("anulada que vuelve a figurar pendiente, o marcada como no pagada: no se confirma", async () => {
    const a = await newOrder();
    await ess.sql("a", "UPDATE reservations SET status_reservation = 'ANULADA' WHERE merchant_order = ?", [a.mo]);
    await notify(a);
    expect((await rows(a.mo))[0].status).toBe("pending_payment");
    expect(await incidents(a.mo)).toEqual(["anulada_por_persona"]);
    const f = await newOrder();
    await ess.sql("a", "UPDATE reservations SET status = 'failed' WHERE merchant_order = ?", [f.mo]);
    await notify(f);
    expect((await rows(f.mo))[0].status).toBe("failed");
    expect(await incidents(f.mo)).toEqual(["reserva_no_pendiente"]);
  }, 60_000);

  it("base de datos que falla al reactivar: no queda nada a medias y el reintento lo completa", async () => {
    const o = await newOrder();
    await abandon(o);
    await asRoot("CREATE TRIGGER fallo_provocado BEFORE UPDATE ON reservations FOR EACH ROW BEGIN IF NEW.status = 'paid' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado'; END IF; END");
    try {
      await expect(notify(o)).rejects.toThrow();
      expect((await rows(o.mo))[0].status).toBe("cancelled");
    } finally {
      await asRoot("DROP TRIGGER IF EXISTS fallo_provocado");
    }
    await notify(o);
    expect((await rows(o.mo))[0].status).toBe("paid");
    expect(await invoicesOf(o.mo)).toBe(1);
  }, 60_000);

  it("sesión de Stripe caducada: la anulación queda marcada como automática y es recuperable", async () => {
    const o = await newOrder();
    await inTenant(async () => (await import("./paymentsConnect/shopPort")).realShopPort().applyExpired(o.mo, { sessionId: "cs_x" }));
    expect((await rows(o.mo))[0].status).toBe("cancelled");
    await notify(o);
    expect((await rows(o.mo))[0].status).toBe("paid");
  }, 60_000);

  it("reembolso de Stripe antes de que el cobro conste en el pedido: falla para reintentarse", async () => {
    const o = await newOrder();
    const incident = { kind: "refund_full" as const, eventId: "evt_1", sessionId: "cs_1", paymentIntent: "pi_1", chargedCents: o.total, refundedCents: o.total, currency: "eur", reason: null };
    const port = async () => (await import("./paymentsConnect/shopPort")).realShopPort();
    await expect(inTenant(async () => (await port()).applyIncident(o.mo, incident))).rejects.toThrow(/reintentará/);
    await notify(o);
    await inTenant(async () => (await port()).applyIncident(o.mo, incident));
    await inTenant(async () => (await port()).applyIncident(o.mo, incident));
    const [r] = await rows(o.mo);
    expect((typeof r.log === "string" ? JSON.parse(r.log) : r.log).filter((e: any) => e.action === "stripe_refund_full")).toHaveLength(1);
  }, 60_000);

  // ── Plazas reales ──
  let slotSeq = 0;
  async function spaOrder(slot: { slotId: number; treatmentId: number; date: string }) {
    const mo = `7${String(Date.now()).slice(-5)}S${++slotSeq}`;
    const held = await inTenant(async () => (await import("./inventoryHoldsDb")).holdSpaSlotAndCreateReservation(
      { ...slot, units: 1 },
      { productId: slot.treatmentId, productName: "Masaje", bookingDate: slot.date, people: 1, amountTotal: 5000, customerName: "Spa", customerEmail: "s@comprador.example", merchantOrder: mo },
    ));
    expect(held.ok).toBe(true);
    return { mo, total: 5000 };
  }
  async function spaSlot(capacity: number) {
    const date = "2030-05-10";
    await ess.sql("a", "INSERT INTO spa_treatments (slug, name, price, maxPersons, isActive) VALUES (?, 'Masaje', '50.00', 10, 1)", [`m-${Date.now()}-${++slotSeq}`]);
    const [t] = await ess.sql("a", "SELECT MAX(id) AS id FROM spa_treatments");
    await ess.sql("a", "INSERT INTO spa_slots (treatmentId, date, startTime, endTime, capacity, bookedCount, status) VALUES (?, ?, '10:00', '11:00', ?, 0, 'disponible')", [t.id, date, capacity]);
    const [s] = await ess.sql("a", "SELECT MAX(id) AS id FROM spa_slots");
    return { slotId: Number(s.id), treatmentId: Number(t.id), date };
  }
  const booked = async (slotId: number) => Number((await ess.sql("a", "SELECT bookedCount AS c FROM spa_slots WHERE id = ?", [slotId]))[0].c);
  const release = (o: O) => inTenant(async () => (await import("./inventoryHoldsDb")).applyPaymentToInventoryHolds(o.mo, false));

  it("dos pedidos abandonados y una sola plaza, cobrados a la vez: uno se reactiva y el otro queda en incidencia, sin sobreventa", async () => {
    const slot = await spaSlot(1);
    const first = await spaOrder(slot);
    await abandon(first);
    await release(first);
    const second = await spaOrder(slot);
    await abandon(second);
    await release(second);
    expect(await booked(slot.slotId)).toBe(0);
    await Promise.all([notify(first, "A1"), notify(second, "B1")]);
    const statuses = [(await rows(first.mo))[0].status, (await rows(second.mo))[0].status].sort();
    expect(statuses).toEqual(["cancelled", "paid"]);
    expect(await booked(slot.slotId)).toBe(1);
    expect([...(await incidents(first.mo)), ...(await incidents(second.mo))]).toEqual(["sin_disponibilidad"]);
  }, 60_000);

  it("plaza vendida a otro tras la anulación: el cobro tardío no sobrevende", async () => {
    const slot = await spaSlot(1);
    const late = await spaOrder(slot);
    await abandon(late);
    await release(late);
    const other = await spaOrder(slot);
    await notify(other, "C1");
    await notify(late, "D1");
    expect((await rows(late.mo))[0].status).toBe("cancelled");
    expect(await booked(slot.slotId)).toBe(1);
    expect(await incidents(late.mo)).toEqual(["sin_disponibilidad"]);
  }, 60_000);

  // ── Recuperación manual y restaurante (rutas reales) ──
  /** POST a la aplicación local (`fetch` está bloqueado en el banco de pruebas). */
  const httpPost = (url: string, body = "", headers: Record<string, string> = {}) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = http.request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers } }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
      });
      req.on("error", reject);
      req.end(body);
    });
  async function withRoutes<T>(fn: (base: string) => Promise<T>): Promise<T> {
    const router = (await import("./redsysRoutes")).default;
    const { withTenantDb } = await import("./_core/dbRegistry");
    const app = express();
    app.use((req, res, next) => void withTenantDb(ess.ids.a, () => new Promise<void>((done) => { res.on("finish", done); router(req, res, next); })).catch(next));
    const server = app.listen(0);
    try {
      return await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    } finally {
      server.close();
    }
  }

  it("recuperación manual con force=true: respeta las anulaciones de personas y recupera las de abandono", async () => {
    const person = await newOrder();
    await ess.sql("a", "UPDATE reservations SET reservation_number = ? WHERE merchant_order = ?", [`RES-F-${person.mo}`, person.mo]);
    await ess.m("a", "cancellations.batchCancelDirect", { reservationNumbers: [await resNumber(person.mo)] }, admin);
    const auto = await newOrder();
    await abandon(auto);
    await withRoutes(async (base) => {
      const post = (mo: string) => httpPost(`${base}/api/admin/recover-order/${mo}?force=true`, "", { "x-test-admin": "1" });
      expect((await post(person.mo)).status).toBe(409);
      expect((await post(auto.mo)).status).toBe(200);
    });
    expect((await rows(person.mo))[0].status).toBe("cancelled");
    expect((await rows(auto.mo))[0]).toMatchObject({ status: "paid", paid: auto.total });
  }, 60_000);

  it("restaurante: un depósito cobrado o denegado no cambia una reserva anulada; el cobro queda una vez como incidencia", async () => {
    const mo = "555555REST1";
    await ess.sql("a", "INSERT INTO restaurant_bookings (restaurantId, shiftId, locator, date, time, guests, guestName, guestEmail, depositAmount, status, paymentStatus, merchantOrder) VALUES (1, 1, 'REST-1', '2030-01-01', '14:00', 2, 'Comensal', 'x@comprador.example', '10.00', 'cancelled', 'pending', ?)", [mo]);
    const signed = (response: string) => {
      const params = Buffer.from(JSON.stringify({ Ds_Order: mo, Ds_Response: response, Ds_Amount: "1000", ...raw("R1") })).toString("base64");
      const k = Buffer.from(KEY, "base64");
      const cipher = crypto.createCipheriv("des-ede3-cbc", k, Buffer.alloc(8, 0));
      cipher.setAutoPadding(false);
      const padded = Buffer.alloc(16, 0);
      padded.write(mo);
      const derived = Buffer.concat([cipher.update(padded), cipher.final()]);
      return new URLSearchParams({ Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: crypto.createHmac("sha256", derived).update(params).digest("base64") });
    };
    await withRoutes(async (base) => {
      for (const code of ["0190", "0000", "0000"]) {
        expect((await httpPost(`${base}/api/redsys/restaurant-notification`, signed(code).toString())).text).toBe("OK");
      }
    });
    const [b] = await ess.sql("a", "SELECT id, status, paymentStatus FROM restaurant_bookings WHERE merchantOrder = ?", [mo]);
    expect(b).toMatchObject({ status: "cancelled", paymentStatus: "paid" });
    expect(await ess.sql("a", "SELECT id FROM restaurant_booking_logs WHERE bookingId = ? AND action = 'cobro_no_aplicado'", [b.id])).toHaveLength(1);
  }, 60_000);

  it("las incidencias se ven en la campana de su empresa, y solo en la suya", async () => {
    const section = await feed("a");
    expect(section.severity).toBe("critical");
    expect(section.total).toBeGreaterThan(5);
    await ess.markPaid("b");
    expect((await feed("b")).total).toBe(0);
  }, 60_000);
});
