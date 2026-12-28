/**
 * Avisos de Redsys simultáneos o cortados a medias, con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL).
 * Pedido DIRECTO (factura por reserva, sin la factura única de la tienda: se sustituye `isGenericShopOrder`).
 *  R1. La limpieza canceló el pedido y llegan varios avisos a la vez: uno lo restaura y se emite UNA factura.
 *  R2. Pedido pagado sin factura y varios reenvíos a la vez: UNA factura.
 *  R3. Fallo entre crear la factura y enlazarla con la reserva: no queda factura huérfana y el reenvío emite UNA.
 *  R4. Fallo entre crear el expediente REAV y enlazarlo: el reenvío reutiliza el expediente.
 *  R5. Reintentos controlados a la vez sobre un pedido pagado y sin cerrar: UN booking operativo y UNA transacción.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

vi.mock("./shopOrdersDb", async (original) => ({ ...(await original<typeof import("./shopOrdersDb")>()), isGenericShopOrder: async () => false }));

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Redsys: avisos simultáneos sobre un pedido directo (MySQL real)", () => {
  let ess: EssentialApp;
  let product = 0;

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "redsysipn");
    const admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "products.createCategory", { slug: "ropa", name: "Ropa" }, admin)).status).toBe(200);
    expect((await ess.m("a", "products.createLocation", { slug: "tienda", name: "Tienda" }, admin)).status).toBe(200);
    const [c] = await ess.sql("a", "SELECT id FROM categories LIMIT 1");
    const [l] = await ess.sql("a", "SELECT id FROM locations LIMIT 1");
    expect((await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "24.20", productType: "own" }, admin)).status).toBe(200);
    product = (await ess.sql("a", "SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    const key = Buffer.alloc(24, 7).toString("base64");
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: key } }, admin)).status).toBe(200);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  let buyer = 0;
  const newOrder = async () => {
    const i = ++buyer;
    const r = await ess.m("a", "reservations.cartCheckout", { customerName: `Compradora ${i}`, customerEmail: `c${i}@comprador.example`, customerPhone: "600 111 222", origin: `https://${ess.host("a")}`, items: [{ productId: product, bookingDate: "", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, total: data(r).totalAmountCents as number };
  };
  /** El tratamiento real del aviso, en el contexto de la empresa (lo que ejecuta la ruta tras validar la firma). */
  const notify = async (o: { mo: string; total: number }, retry = false) => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    const { applyPaymentResult } = await import("./redsysRoutes");
    await withTenantDb(ess.ids.a, () => applyPaymentResult({ merchantOrder: o.mo, isAuthorized: true, amount: o.total, responseCode: "0000", rawData: { Ds_MerchantCode: "999008881", Ds_Currency: "978" }, provider: "redsys", retry }));
  };
  const invoicesOf = async (mo: string) => Number((await ess.sql("a", "SELECT COUNT(*) AS n FROM invoices i JOIN reservations r ON r.id = i.reservationId WHERE r.merchant_order = ?", [mo]))[0].n);
  const linked = async (mo: string) => (await ess.sql("a", "SELECT status, invoiceId FROM reservations WHERE merchant_order = ?", [mo]))[0];
  const asRoot = async (q: string) => {
    const [{ db }] = await ess.sql("a", "SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      await c.query(q);
    } finally {
      await c.end();
    }
  };

  it("R1. pedido cancelado por la limpieza y avisos simultáneos: una sola factura", async () => {
    const counts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const o = await newOrder();
      // Anulado por la limpieza de abandonados (con su marca de origen, como la deja la tarea)
      await ess.sql("a", "UPDATE reservations SET status = 'cancelled', changes_log = JSON_ARRAY_APPEND(COALESCE(changes_log, JSON_ARRAY()), '$', JSON_OBJECT('action', 'cancel_auto_abandono')) WHERE merchant_order = ?", [o.mo]);
      await Promise.all(Array.from({ length: 5 }, () => notify(o)));
      counts.push(await invoicesOf(o.mo));
      expect((await linked(o.mo)).status).toBe("paid");
    }
    expect(counts).toEqual([1, 1, 1, 1]);
  }, 120_000);

  it("R2. pedido pagado sin factura y reenvíos simultáneos: una sola factura", async () => {
    const counts: number[] = [];
    for (let i = 0; i < 4; i++) {
      const o = await newOrder();
      await ess.sql("a", "UPDATE reservations SET status = 'paid', amount_paid = amount_total WHERE merchant_order = ?", [o.mo]);
      await Promise.all(Array.from({ length: 5 }, () => notify(o)));
      counts.push(await invoicesOf(o.mo));
      expect((await linked(o.mo)).invoiceId).toBeTruthy();
    }
    expect(counts).toEqual([1, 1, 1, 1]);
  }, 120_000);

  it("R5. reintentos controlados simultáneos: un solo booking operativo y una sola transacción contable", async () => {
    const counts: Array<[number, number, number]> = [];
    for (let i = 0; i < 4; i++) {
      const o = await newOrder();
      await ess.sql("a", "UPDATE reservations SET status = 'paid', amount_paid = amount_total WHERE merchant_order = ?", [o.mo]);
      await Promise.all(Array.from({ length: 5 }, () => notify(o, true)));
      const n = async (table: string, col = "reservationId") => Number((await ess.sql("a", `SELECT COUNT(*) AS n FROM ${table} x JOIN reservations r ON r.id = x.${col} WHERE r.merchant_order = ?`, [o.mo]))[0].n);
      counts.push([await invoicesOf(o.mo), await n("bookings"), await n("transactions", "reservationId_tx")]);
    }
    expect(counts).toEqual(Array(4).fill([1, 1, 1]));
  }, 120_000);

  it("R3. fallo al enlazar la factura: sin factura huérfana, y el reenvío emite una sola", async () => {
    const o = await newOrder();
    await asRoot("CREATE TRIGGER fallo_provocado BEFORE UPDATE ON reservations FOR EACH ROW BEGIN IF OLD.invoiceId IS NULL AND NEW.invoiceId IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado por la prueba'; END IF; END");
    try {
      await notify(o);
      expect(await invoicesOf(o.mo)).toBe(0);
    } finally {
      await asRoot("DROP TRIGGER IF EXISTS fallo_provocado");
    }
    await notify(o);
    expect(await invoicesOf(o.mo)).toBe(1);
    expect((await linked(o.mo)).invoiceId).toBeTruthy();
  }, 60_000);

  it("R4. fallo al enlazar el expediente REAV: el reenvío reutiliza el expediente en vez de abrir otro", async () => {
    await ess.sql("a", "UPDATE experiences SET fiscalRegime = 'reav', providerPercent = '60', agencyMarginPercent = '40' WHERE id = ?", [product]);
    const o = await newOrder();
    const expedients = async () => Number((await ess.sql("a", "SELECT COUNT(*) AS n FROM reav_expedients e JOIN reservations r ON r.id = e.reservationId WHERE r.merchant_order = ?", [o.mo]))[0].n);
    await asRoot("CREATE TRIGGER fallo_provocado BEFORE UPDATE ON reservations FOR EACH ROW BEGIN IF OLD.reav_expedient_id IS NULL AND NEW.reav_expedient_id IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado por la prueba'; END IF; END");
    try {
      await notify(o);
      expect(await expedients()).toBe(1);
      // El pedido queda sin factura (como si el proceso hubiera muerto aquí) para que el reenvío lo recupere
      await ess.sql("a", "UPDATE reservations SET invoiceId = NULL, invoiceNumber = NULL WHERE merchant_order = ?", [o.mo]);
    } finally {
      await asRoot("DROP TRIGGER IF EXISTS fallo_provocado");
    }
    await notify(o);
    expect(await expedients()).toBe(1);
    expect((await ess.sql("a", "SELECT reav_expedient_id AS id FROM reservations WHERE merchant_order = ?", [o.mo]))[0].id).toBeTruthy();
  }, 60_000);
});
