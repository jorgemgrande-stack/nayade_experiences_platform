/**
 * Flujo de caja del día con devoluciones (aplicación real sobre MySQL, opt-in con REGISTRY_TEST_DATABASE_URL): el cobro
 * sigue contando el día en que entró y la devolución el día en que salió, sea el mismo día o días distintos. Una anulación
 * sin devolución registrada sigue sin contar. Datos ficticios; cobros solo en efectivo simulado.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { startEssentialApp, data, type EssentialApp, type Res } from "./essentialApp.testkit";
import { _resetTpvSeedMarkerCache } from "./tpvSeedMarker";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const key = (s: string) => `k-${s}-${Math.random().toString(36).slice(2, 10)}`;
const madridDay = (ms: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date(ms));

describe.skipIf(!URL_)("Control diario: flujo de caja con devoluciones", () => {
  let ess: EssentialApp;
  let adA = "", adB = "", operator = "";
  let productId = 0, sessionId = 0, seq = 0;
  const today = madridDay(Date.now());
  const yesterdayMs = Date.now() - 86_400_000;
  const yesterday = madridDay(yesterdayMs);

  const ok = (r: Res) => {
    if (r.status !== 200) throw new Error(`${r.status} ${r.text.slice(0, 300)}`);
    return data(r);
  };
  /** Los movimientos de cobro y devolución de unas referencias concretas en un día. */
  const flow = async (co: "a" | "b", cookie: string, date: string, refs: string[]) => {
    const f = ok(await ess.q(co, "dailyControl.getCashFlow", { date }, cookie));
    return (f.events as any[])
      .filter((e) => (e.kind.startsWith("cobro_") || e.kind === "devolucion") && refs.includes(e.reference))
      .map((e) => [e.kind, e.amountEur])
      .sort();
  };
  const totals = async (co: "a" | "b", cookie: string, date: string) => {
    const { kpis } = ok(await ess.q(co, "dailyControl.getCashFlow", { date }, cookie));
    return [kpis.cobrosEur, kpis.devolucionesEur, kpis.netoEur];
  };

  /** Reserva pagada de 121 € (sin venta de caja) y su anulación con devolución total, hecha hoy. */
  const refundedReservation = async (paidAt: number) => {
    const number = `RES-FC-${++seq}`;
    await ess.sql("a", "INSERT INTO reservations (product_id, product_name, booking_date, people, amount_total, amount_paid, status, status_reservation, status_payment, customer_name, customer_email, merchant_order, reservation_number, extras_json, created_at, updated_at, paid_at) VALUES (1, 'Actividad QA', ?, 1, 12100, 12100, 'paid', 'CONFIRMADA', 'PAGADO', 'Cliente Sintetico', 'qa@example.com', ?, ?, '[]', ?, ?, ?)", [today, `M-FC-${seq}`, number, paidAt, paidAt, paidAt]);
    const [res] = await ess.sql("a", "SELECT id FROM reservations WHERE reservation_number = ?", [number]);
    const r = ok(await ess.m("a", "cancellations.createManualRequest", { fullName: "Cliente Sintetico", email: "qa@example.com", activityDate: today, reason: "otra" }, adA));
    ok(await ess.m("a", "cancellations.linkToReservation", { requestId: r.requestId, reservationId: res.id }, adA));
    ok(await ess.m("a", "cancellations.acceptRequest", { id: r.requestId, compensationType: "devolucion", refundAmount: 121, sendEmail: false }, adA));
    const [dev] = await ess.sql("a", "SELECT transactionNumber AS n FROM transactions WHERE type = 'reembolso' AND reservationId_tx = ?", [res.id]);
    return { number, refund: String(dev.n) };
  };

  const sell = async () => {
    const id = ok(await ess.m("b", "tpv.createSale", {
      sessionId,
      items: [{ productType: "experience", productId, productName: "Servicio", quantity: 1, unitPrice: 20 }],
      payments: [{ method: "cash", amount: 20 }],
      idempotencyKey: key("venta"),
    }, operator)).sale.id as number;
    const [s] = await ess.sql("b", "SELECT ticketNumber FROM tpv_sales WHERE id = ?", [id]);
    return { id, ticket: String(s.ticketNumber) };
  };
  const giveBack = async (saleId: number, action: "refund" | "cancel") => {
    const req = ok(await ess.m("b", "tpv.requestReturn", { saleId, action, reason: "El cliente lo devuelve", idempotencyKey: key("dev") }, operator));
    ok(await ess.m("b", "tpv.decideReturn", { id: req.id, approve: true }, adB));
  };
  const paidYesterday = async (saleId: number) => {
    await ess.sql("b", "UPDATE tpv_sales SET paidAt = ? WHERE id = ?", [yesterdayMs, saleId]);
    await ess.sql("b", "UPDATE reservations SET paid_at = ? WHERE id = (SELECT reservationId FROM tpv_sales WHERE id = ?)", [yesterdayMs, saleId]);
  };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "flujocaja");
    adA = await ess.login("a", "admin");
    await ess.markPaid("a");
    adB = await ess.login("b", "admin");
    operator = await ess.login("b", "agente");
    const reg = mysql.createPool({ uri: process.env.REGISTRY_DATABASE_URL!, connectionLimit: 1 });
    try {
      await reg.query("INSERT INTO registry_meta (k, v) VALUES ('tpv_acquired_rights_seed', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [JSON.stringify({ at: Date.now(), version: "tpv-2026-11-10/1", granted: 0 })]);
    } finally {
      await reg.end();
    }
    _resetTpvSeedMarkerCache();
    for (const cap of ["reports-advanced", "roles-custom", "multi-site"]) await ess.setCapability("b", cap, "active");
    ok(await ess.m("b", "products.createCategory", { slug: "servicios", name: "Servicios" }, adB));
    ok(await ess.m("b", "products.createLocation", { slug: "local", name: "Local" }, adB));
    const [c] = await ess.sql("b", "SELECT id FROM categories LIMIT 1");
    const [l] = await ess.sql("b", "SELECT id FROM locations LIMIT 1");
    ok(await ess.m("b", "products.create", { slug: "servicio", title: "Servicio", categoryId: c.id, locationId: l.id, basePrice: "20.00", taxRate: "21" }, adB));
    productId = (await ess.sql("b", "SELECT id FROM experiences WHERE slug = 'servicio'"))[0].id;
    await ess.sql("b", "UPDATE experiences SET isPresentialSale = 1 WHERE id = ?", [productId]);
    const registerId = ok(await ess.m("b", "tpv.createRegister", { name: "Caja" }, adB)).id;
    sessionId = ok(await ess.m("b", "tpv.openSession", { registerId, openingAmount: 100, idempotencyKey: key("ab") }, operator)).id;
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("reserva cobrada y devuelta el mismo día: cobro y devolución, neto cero", async () => {
    const r = await refundedReservation(Date.now());
    expect(await flow("a", adA, today, [r.number, r.refund])).toEqual([["cobro_reserva", 121], ["devolucion", -121]]);
    expect(await totals("a", adA, today)).toEqual([121, 121, 0]);
  });

  it("reserva cobrada un día y devuelta otro: el cobro se queda en su día y la devolución en el suyo", async () => {
    const todayBefore = await totals("a", adA, today);
    const r = await refundedReservation(yesterdayMs);
    expect(await flow("a", adA, yesterday, [r.number, r.refund])).toEqual([["cobro_reserva", 121]]);
    expect(await flow("a", adA, today, [r.number, r.refund])).toEqual([["devolucion", -121]]);
    expect(await totals("a", adA, yesterday)).toEqual([121, 0, 121]);
    expect(await totals("a", adA, today)).toEqual([todayBefore[0], todayBefore[1] + 121, todayBefore[2] - 121]);
  });

  it("caja: devolución y anulación autorizadas el mismo día dejan cobro y devolución", async () => {
    for (const action of ["refund", "cancel"] as const) {
      const s = await sell();
      await giveBack(s.id, action);
      expect(await flow("b", adB, today, [s.ticket])).toEqual([["cobro_tpv", 20], ["devolucion", -20]]);
    }
    expect(await totals("b", adB, today)).toEqual([40, 40, 0]);
  });

  it("caja: venta de ayer devuelta hoy", async () => {
    const s = await sell();
    await paidYesterday(s.id);
    await giveBack(s.id, "refund");
    expect(await flow("b", adB, yesterday, [s.ticket])).toEqual([["cobro_tpv", 20]]);
    expect(await flow("b", adB, today, [s.ticket])).toEqual([["devolucion", -20]]);
    expect(await totals("b", adB, yesterday)).toEqual([20, 0, 20]);
  });

  /** Reembolso contable sobre la reserva de una venta de caja, con su fecha. */
  const refundTx = async (saleId: number, amount: number, at: number) => {
    const number = `DEV-FC-${++seq}`;
    const [s] = await ess.sql("b", "SELECT reservationId AS r FROM tpv_sales WHERE id = ?", [saleId]);
    await ess.sql("b", "INSERT INTO transactions (transactionNumber, type, amount, currency, status, paymentMethod, reservationId_tx, processedAt) VALUES (?, 'reembolso', ?, 'EUR', 'completado', 'transferencia', ?, ?)", [number, -amount, s.r, new Date(at)]);
    return number;
  };

  it("caja: una línea reembolsada antes no oculta la devolución posterior del ticket", async () => {
    const s = await sell();
    const partial = await refundTx(s.id, 5, Date.now() - 60_000);
    await giveBack(s.id, "refund");
    expect(await flow("b", adB, today, [s.ticket, partial])).toEqual([["cobro_tpv", 20], ["devolucion", -20], ["devolucion", -5]]);
  });

  it("caja: el reembolso anotado después de devolver en caja es el mismo dinero y no se resta dos veces", async () => {
    const s = await sell();
    await giveBack(s.id, "refund");
    const later = await refundTx(s.id, 20, Date.now() + 60_000);
    expect(await flow("b", adB, today, [s.ticket, later])).toEqual([["cobro_tpv", 20], ["devolucion", -20]]);
  });

  it("anulación sin devolución (venta registrada por error): sigue sin contar", async () => {
    const before = await totals("b", adB, today);
    const s = await sell();
    ok(await ess.m("b", "dailyControl.cancelOperation", { type: "tpv", id: s.id }, adB));
    expect(await flow("b", adB, today, [s.ticket])).toEqual([]);
    expect(await totals("b", adB, today)).toEqual(before);
  });
});
