/**
 * Conciliación de pagos (orden `conciliacion-pagos`): solo lectura, sin datos personales y con el esquema REAL (baseline +
 * migraciones) en MySQL con datos SINTÉTICOS. La parte con base de datos es opt-in (REGISTRY_TEST_DATABASE_URL).
 */
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MysqlSchemaApplier } from "./_core/provisioning/mysqlAdapters";
import { abrirSoloLectura, codigoError, conciliacionPagos, conciliarEmpresa, consultas, limpiarFila, type Comprobacion, type ConciliacionDeps } from "./controlPlane/conciliacionPagos";
import { DRILL_WAITS_FOR_END, isAllowedDrill } from "../scripts/deploy/esRailwayLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe("conciliacion-pagos (sin base de datos)", () => {
  it("la orden está permitida en restore-drill solo sin --apply y se espera hasta su fin", () => {
    const base = "node dist-cp/backup-job.js conciliacion-pagos";
    expect(isAllowedDrill(base)).toBe(true);
    expect(isAllowedDrill(`${base} --only acme,otra-empresa`)).toBe(true);
    expect(isAllowedDrill(`${base} --apply`)).toBe(false);
    expect(DRILL_WAITS_FOR_END.test(base)).toBe(true);
  });

  it("todas las consultas son un único SELECT", () => {
    for (const c of consultas(Date.now())) {
      expect(c.sql, c.nombre).toMatch(/^SELECT /);
      expect(c.sql, c.nombre).not.toMatch(/;|\bFOR UPDATE\b|\bINTO\b/i);
    }
  });

  it("la salida omite cualquier cadena que pueda llevar datos personales y los errores salen solo como código", () => {
    expect(limpiarFila({ a: "ana@ejemplo.invalid", b: "Ana Pérez", c: "paid,failed", d: "12.50", e_ms: "0" })).toEqual({ a: "[omitido]", b: "[omitido]", c: "paid,failed", d: "12.50", e_ms: "1970-01-01T00:00:00.000Z" });
    expect(codigoError(Object.assign(new Error("Access denied for user 'x'@'10.0.0.1'"), { code: "ER_ACCESS_DENIED_ERROR" }))).toBe("ER_ACCESS_DENIED_ERROR");
    expect(codigoError(new Error("mysql://u:p@h/db"))).toBe("ERROR");
  });

  it("un fallo de conexión no escribe el mensaje ni la cadena de conexión", async () => {
    const lines: unknown[] = [];
    const d: ConciliacionDeps = {
      empresas: async () => [{ id: "acme", status: "active" }, { id: "vieja", status: "deleted" }],
      dsn: async () => "mysql://usuario:clave@servidor.interno/base",
      conectar: async () => {
        throw Object.assign(new Error("connect mysql://usuario:clave@servidor.interno/base"), { code: "ECONNREFUSED" });
      },
      out: (l) => lines.push(l),
    };
    expect(await conciliacionPagos(d)).toEqual({ ok: false });
    expect(JSON.stringify(lines)).not.toMatch(/clave|servidor\.interno|usuario/);
    expect(lines[0]).toEqual({ orden: "conciliacion-pagos", tenant: "acme", error: "ECONNREFUSED" });
  });
});

describe.skipIf(!URL_)("conciliacion-pagos contra MySQL real (esquema de la app, datos sintéticos)", () => {
  const db = `conc_${Date.now().toString(36)}`;
  const hace = (min: number) => Date.now() - min * 60_000;
  let admin: mysql.Connection;
  let dsn = "";

  const conectar = () => mysql.createConnection({ uri: dsn });
  const sql = async (q: string, p?: unknown[]) => (await admin.query(q, p))[0] as Array<Record<string, unknown>>;
  const huella = async () => {
    const t = ["reservations", "invoices", "quotes", "payment_events", "payment_checkouts", "transactions", "bookings"];
    return JSON.stringify(await sql(`CHECKSUM TABLE ${t.join(", ")}`));
  };
  const revisar = async () => {
    const conn = await conectar();
    try {
      const res = await conciliarEmpresa(conn);
      return new Map(res.map((r) => [r.nombre, r] as [string, Comprobacion]));
    } finally {
      await conn.end();
    }
  };

  const reserva = (id: number, order: string, o: Partial<Record<string, unknown>> = {}) =>
    admin.query("INSERT INTO reservations SET ?", [{ id, product_id: 1, product_name: "Producto Secreto", booking_date: "2027-01-10", amount_total: 5000, amount_paid: 5000, status: "paid", customer_name: "Nombre Secreto", customer_email: "secreto@ejemplo.invalid", customer_phone: "600999888", merchant_order: order, channel: "ONLINE_DIRECTO", created_at: hace(120), updated_at: hace(120), paid_at: hace(120), ...o }]);
  const factura = (id: number, o: Partial<Record<string, unknown>>) =>
    admin.query("INSERT INTO invoices SET ?", [{ id, invoiceNumber: `FAC-2026-${1000 + id}`, clientName: "Nombre Secreto", clientEmail: "secreto@ejemplo.invalid", subtotal: "50.00", total: "50.00", status: "cobrada", ...o }]);
  const presupuesto = (id: number, o: Partial<Record<string, unknown>> = {}) =>
    admin.query("INSERT INTO quotes SET ?", [{ id, quoteNumber: `PRE-${id}`, leadId: 1, agentId: 1, title: "Título Secreto", subtotal: "100.00", total: "100.00", status: "aceptado", ...o }]);
  const checkout = (session: string, o: Partial<Record<string, unknown>>) =>
    admin.query("INSERT INTO payment_checkouts SET ?", [{ session_id: session, mode: "live", account_id: "acct_SECRETA", amount_cents: 5000, currency: "eur", status: "paid", kind: "shop_order", created_at: hace(130), paid_at: hace(120), ...o }]);
  const operacion = async (reservationId: number) => {
    await admin.query("INSERT INTO bookings SET ?", [{ bookingNumber: `B${reservationId}`, experienceId: 1, clientName: "x", clientEmail: "x@x.invalid", scheduledDate: new Date(), numberOfPersons: 1, totalAmount: "50.00", reservationId }]);
    await admin.query("INSERT INTO transactions SET ?", [{ transactionNumber: `T${reservationId}`, amount: "50.00", reservationId_tx: reservationId }]);
  };

  beforeAll(async () => {
    const u = new URL(URL_!);
    u.pathname = "/";
    const root = await mysql.createConnection({ uri: u.toString() });
    await root.query(`CREATE DATABASE \`${db}\``);
    await root.end();
    u.pathname = `/${db}`;
    dsn = u.toString();
    await new MysqlSchemaApplier({ baselinePath: path.resolve(__dirname, "../db/baseline/0000_baseline.sql"), migrationsDir: path.resolve(__dirname, "../db/migrations") }).apply(dsn);
    admin = await conectar();
  }, 300_000);
  afterAll(async () => {
    await admin?.query(`DROP DATABASE \`${db}\``);
    await admin?.end();
  });

  it("sobre una base sin pagos ejecuta todas las comprobaciones y no encuentra nada", async () => {
    const r = await revisar();
    expect(Array.from(r.values()).filter((c) => c.noEjecutada || c.total !== 0)).toEqual([]);
  });

  it("un pedido y un presupuesto sanos no aparecen", async () => {
    await reserva(1, "SANO1");
    await factura(1, { reservationId: 1 });
    await admin.query("UPDATE reservations SET invoiceId = 1 WHERE id = 1");
    await operacion(1);
    await checkout("cs_sano", { merchant_order: "SANO1" });
    await presupuesto(1, { paidAt: new Date(Date.now() - 7_200_000) });
    await factura(2, { quoteId: 1, subtotal: "100.00", total: "100.00" });
    await checkout("cs_sano_q", { kind: "quote", quote_id: 1, amount_cents: 10000 });
    const r = await revisar();
    expect(Array.from(r.values()).filter((c) => c.total !== 0)).toEqual([]);
  });

  it("detecta cada anomalía sin modificar nada y sin datos personales ni referencias", async () => {
    await admin.query("INSERT INTO payment_events (event_id, account_id, mode, type, outcome, received_at) VALUES ?", [[
      ["evt_SECRETO_1", "acct_SECRETA", "live", "checkout.session.completed", "processing", hace(60)],
      ["evt_SECRETO_2", "acct_SECRETA", "live", "checkout.session.completed", "processing", hace(2)],
      ["evt_SECRETO_3", "acct_SECRETA", "live", "checkout.session.completed", "failed", hace(60)],
    ]]);
    // Cobrado por Stripe y pedido sin aplicar; presupuesto cobrado sin aplicar
    await reserva(10, "PEND1", { status: "pending_payment", amount_paid: 0, paid_at: null });
    await checkout("cs_pend", { merchant_order: "PEND1" });
    await presupuesto(10, { status: "enviado" });
    await checkout("cs_pend_q", { kind: "quote", quote_id: 10, amount_cents: 10000 });
    // Sesión pendiente antigua
    await checkout("cs_vieja", { merchant_order: "VIEJA", status: "pending", paid_at: null, created_at: hace(3000) });
    // Dos facturas para la misma reserva (y por tanto para el pedido)
    await reserva(20, "DUP1");
    await factura(20, { reservationId: 20 });
    await factura(21, { reservationId: 20 });
    await operacion(20);
    // Pagada sin factura ni operación
    await reserva(30, "SINF1");
    // Presupuesto pagado sin factura; otro con factura y cobro por importe distinto
    await presupuesto(30, { paidAt: new Date(Date.now() - 7_200_000) });
    await presupuesto(31, { paidAt: new Date(Date.now() - 7_200_000) });
    await factura(31, { quoteId: 31, total: "80.00" });
    await checkout("cs_dist_q", { kind: "quote", quote_id: 31, amount_cents: 9000 });
    // Redsys: autorizado sin aplicar; restaurante cobrado sin confirmar
    await reserva(40, "REDS1", { status: "failed", redsys_ds_response: "0000", channel: "TELEFONO", amount_paid: 0 });
    await admin.query("INSERT INTO restaurant_bookings SET ?", [{ id: 1, locator: "LOC1", restaurantId: 1, shiftId: 1, date: "2027-01-10", time: "14:00", guests: 2, depositAmount: "10.00", guestName: "Nombre Secreto", guestEmail: "secreto@ejemplo.invalid", status: "pending_payment", paymentStatus: "paid", merchantOrder: "REST1", paidAt: new Date(Date.now() - 7_200_000), updatedAt: new Date(Date.now() - 7_200_000) }]);

    const antes = await huella();
    const lines: Array<Record<string, unknown>> = [];
    const res = await conciliacionPagos({ empresas: async () => [{ id: "acme", status: "active" }], dsn: async () => dsn, conectar, out: (l) => lines.push(l) });
    expect(res).toEqual({ ok: true });
    expect(await huella()).toBe(antes);

    const r = await revisar();
    const total = (n: string) => r.get(n)!.total;
    expect(Array.from(r.values()).filter((c) => c.noEjecutada)).toEqual([]);
    expect(total("eventos_processing_antiguos")).toBe(1);
    expect(total("eventos_sin_aplicar")).toBe(1);
    expect(r.get("checkout_pedido_sin_aplicar")!.muestra).toMatchObject([{ reservas: "10", estados: "pending_payment" }]);
    expect(r.get("checkout_presupuesto_sin_aplicar")!.muestra).toMatchObject([{ presupuesto_id: 10 }]);
    expect(total("checkout_pendiente_mas_de_25h")).toBe(1);
    expect(r.get("facturas_multiples_por_reserva")!.muestra).toMatchObject([{ reserva_id: 20, facturas: 2 }]);
    expect(r.get("facturas_duplicadas_por_pedido")!.muestra).toMatchObject([{ reservas: "20", facturas: 2 }]);
    expect(r.get("importe_pedido_distinto_de_facturas")!.muestra).toMatchObject([{ reservas: "20" }]);
    expect(r.get("pedido_pagado_sin_factura")!.muestra).toMatchObject([{ reserva_id: 30 }]);
    expect(r.get("pedido_pagado_sin_operacion_o_apunte")!.muestra).toMatchObject([{ reserva_id: 30, con_operacion: 0, con_apunte: 0 }]);
    expect(r.get("presupuesto_pagado_sin_factura")!.muestra).toMatchObject([{ presupuesto_id: 30 }]);
    expect(r.get("importe_checkout_distinto_del_presupuesto")!.muestra).toMatchObject([{ presupuesto_id: 31 }]);
    expect(r.get("importe_factura_distinto_del_presupuesto")!.muestra).toMatchObject([{ presupuesto_id: 31 }]);
    expect(r.get("redsys_autorizado_sin_aplicar")!.muestra).toMatchObject([{ reserva_id: 40 }]);
    expect(total("restaurante_pagado_sin_confirmar")).toBe(1);
    expect(total("restaurante_pagado_sin_apunte")).toBe(1);

    const salida = JSON.stringify(lines);
    expect(salida).not.toMatch(/Secret|secreto|600999888|evt_|cs_|acct_|PEND1|DUP1|SINF1|REST1|FAC-|PRE-|LOC1|@|\[omitido\]|mysql:/);
  }, 120_000);

  it("la sesión es de solo lectura: el servidor rechaza cualquier escritura, dentro y fuera de la transacción", async () => {
    const conn = await conectar();
    try {
      await abrirSoloLectura(conn);
      await expect(conn.query("UPDATE payment_events SET outcome = 'applied'")).rejects.toMatchObject({ code: "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION" });
      await expect(conn.query("DELETE FROM invoices")).rejects.toMatchObject({ code: "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION" });
      await conn.query("ROLLBACK");
      await expect(conn.query("INSERT INTO payment_events (event_id, mode, type, outcome, received_at) VALUES ('x','live','x','x',0)")).rejects.toMatchObject({ code: "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION" });
    } finally {
      await conn.end();
    }
  });

  it("solo envía SET, START, SELECT y ROLLBACK", async () => {
    const conn = await conectar();
    const enviadas: string[] = [];
    try {
      await conciliarEmpresa({ query: (q, p) => (enviadas.push(q), conn.query(q, p)) });
    } finally {
      await conn.end();
    }
    expect(enviadas.filter((q) => !/^(SELECT |ROLLBACK$|SET SESSION |START TRANSACTION READ ONLY$)/.test(q))).toEqual([]);
  });

  it("una empresa sin las tablas de Stripe no falla: esas comprobaciones quedan «sin tabla»", async () => {
    await admin.query("DROP TABLE payment_events, payment_checkouts, restaurant_bookings");
    const lines: Array<Record<string, any>> = [];
    const res = await conciliacionPagos({ empresas: async () => [{ id: "acme", status: "active" }], dsn: async () => dsn, conectar, out: (l) => lines.push(l) });
    expect(res).toEqual({ ok: true });
    expect(lines[0].noEjecutadas.eventos_processing_antiguos).toBe("sin tabla");
    expect(lines[0].hallazgos.facturas_multiples_por_reserva).toBe(1);
  });
});
