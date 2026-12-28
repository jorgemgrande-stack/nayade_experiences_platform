/**
 * Diagnóstico económico (orden `diagnostico-economico`): solo lectura, sin datos personales y con el esquema REAL en MySQL
 * con datos SINTÉTICOS. La parte con base de datos es opt-in (REGISTRY_TEST_DATABASE_URL).
 */
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MysqlSchemaApplier } from "./_core/provisioning/mysqlAdapters";
import { COMPROBACIONES, MAX_IDS, diagnosticarEmpresa, diagnosticoEconomico, type Resultado } from "./controlPlane/diagnosticoEconomico";
import { DRILL_WAITS_FOR_END, isAllowedDrill } from "../scripts/deploy/esRailwayLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe("diagnostico-economico (sin base de datos)", () => {
  it("la orden está permitida en restore-drill solo sin --apply y se espera hasta su fin", () => {
    const base = "node dist-cp/backup-job.js diagnostico-economico";
    expect(isAllowedDrill(base)).toBe(true);
    expect(isAllowedDrill(`${base} --only acme,otra-empresa`)).toBe(true);
    expect(isAllowedDrill(`${base} --apply`)).toBe(false);
    expect(DRILL_WAITS_FOR_END.test(base)).toBe(true);
  });

  it("todas las consultas son un único SELECT y los nombres no se repiten", () => {
    for (const c of COMPROBACIONES) {
      expect(c.sql, c.nombre).toMatch(/^SELECT /);
      expect(c.sql, c.nombre).not.toMatch(/;|\bFOR UPDATE\b|\bINTO\b/i);
      expect(c.descripcion.length, c.nombre).toBeGreaterThan(20);
    }
    expect(new Set(COMPROBACIONES.map((c) => c.nombre)).size).toBe(COMPROBACIONES.length);
  });

  it("un fallo de conexión no escribe el mensaje ni la cadena de conexión", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const res = await diagnosticoEconomico({
      empresas: async () => [{ id: "acme", status: "active" }],
      dsn: async () => "mysql://usuario:clave@servidor.interno/base",
      conectar: async () => {
        throw Object.assign(new Error("connect mysql://usuario:clave@servidor.interno/base"), { code: "ECONNREFUSED" });
      },
      out: (l) => lines.push(l),
    });
    expect(res).toEqual({ ok: false });
    expect(JSON.stringify(lines)).not.toMatch(/clave|servidor\.interno|usuario:/);
    expect(lines).toContainEqual({ orden: "diagnostico-economico", tenant: "acme", error: "ECONNREFUSED" });
  });
});

describe.skipIf(!URL_)("diagnostico-economico contra MySQL real (esquema de la app, datos sintéticos)", () => {
  const db = `diag_${Date.now().toString(36)}`;
  const DENTRO = new Date("2026-06-15T12:00:00Z");
  const FUERA = new Date("2026-12-01T12:00:00Z");
  let admin: mysql.Connection;
  let dsn = "";

  const conectar = () => mysql.createConnection({ uri: dsn });
  const sql = async (q: string, p?: unknown[]) => (await admin.query(q, p))[0] as Array<Record<string, unknown>>;
  const huella = async () => JSON.stringify(await sql("CHECKSUM TABLE tpv_sales, tpv_sale_payments, reservations, invoices, quotes, transactions, bookings, reservation_operational"));
  const revisar = async () => {
    const conn = await conectar();
    try {
      return new Map((await diagnosticarEmpresa(conn)).map((r) => [r.nombre, r] as [string, Resultado]));
    } finally {
      await conn.end();
    }
  };

  const venta = async (id: number, o: Record<string, unknown> = {}, cobro: string | null = "50.00") => {
    await admin.query("INSERT INTO tpv_sales SET ?", [{ id, ticketNumber: `TK-SECRETO-${id}`, sessionId: 1, customerName: "Nombre Secreto", customerEmail: "secreto@ejemplo.invalid", customerPhone: "600999888", total: "50.00", status_ts: "paid", createdAt: DENTRO.getTime(), paidAt: DENTRO.getTime(), ...o }]);
    if (cobro) await admin.query("INSERT INTO tpv_sale_payments SET ?", [{ saleId: id, method_tsp: "cash", amount_tsp: cobro, status_tsp: "completed", createdAt: DENTRO.getTime() }]);
  };
  const reserva = (id: number, o: Record<string, unknown> = {}) =>
    admin.query("INSERT INTO reservations SET ?", [{ id, product_id: 1, product_name: "Producto Secreto", booking_date: "2027-01-10", amount_total: 5000, amount_paid: 5000, status: "paid", customer_name: "Nombre Secreto", customer_email: "secreto@ejemplo.invalid", merchant_order: `PED-${id}`, channel: "TPV_FISICO", created_at: DENTRO.getTime(), updated_at: DENTRO.getTime(), paid_at: DENTRO.getTime(), ...o }]);
  const booking = (id: number, reservationId: number) =>
    admin.query("INSERT INTO bookings SET ?", [{ id, bookingNumber: `B${id}`, experienceId: 1, clientName: "Nombre Secreto", clientEmail: "secreto@ejemplo.invalid", scheduledDate: DENTRO, numberOfPersons: 1, totalAmount: "50.00", reservationId, createdAt: DENTRO }]);
  const apunte = (id: number, o: Record<string, unknown>) =>
    admin.query("INSERT INTO transactions SET ?", [{ id, transactionNumber: `T${id}`, amount: "50.00", status: "completado", clientName: "Nombre Secreto", createdAt: DENTRO, ...o }]);
  const factura = (id: number, o: Record<string, unknown>) =>
    admin.query("INSERT INTO invoices SET ?", [{ id, invoiceNumber: `FAC-2026-${1000 + id}`, clientName: "Nombre Secreto", clientEmail: "secreto@ejemplo.invalid", subtotal: "50.00", total: "50.00", status: "cobrada", issuedAt: DENTRO, ...o }]);
  const presupuesto = (id: number, o: Record<string, unknown> = {}) =>
    admin.query("INSERT INTO quotes SET ?", [{ id, quoteNumber: `PRE-${id}`, leadId: 1, agentId: 1, title: "Título Secreto", subtotal: "100.00", total: "100.00", status: "aceptado", ...o }]);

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

  it("sobre una base vacía ejecuta todas las comprobaciones y no encuentra nada", async () => {
    const r = await revisar();
    expect(Array.from(r.values()).filter((c) => c.noEjecutada || c.total !== 0)).toEqual([]);
  });

  it("operaciones sanas no aparecen", async () => {
    // Venta TPV completa con su factura; ticket sin factura; venta anulada con su apunte reembolsado y factura abonada
    await reserva(1);
    await venta(1, { reservationId: 1, invoiceId: 1 });
    await booking(1, 1);
    await apunte(1, { tpvSaleId: 1, reservationId_tx: 1 });
    await factura(1, { reservationId: 1 });
    await reserva(2, { status: "cancelled", status_reservation: "ANULADA" });
    await venta(2, { reservationId: 2, status_ts: "cancelled", invoiceId: 2 });
    await apunte(2, { tpvSaleId: 2, reservationId_tx: 2, status: "reembolsado", operationStatus: "reembolsada" });
    await factura(2, { reservationId: 2, status: "abonada" });
    await factura(3, { reservationId: 2, invoiceType: "abono", total: "-50.00", creditNoteForId: 2, status: "generada" });
    // Plan de pagos: varias facturas de la misma reserva y presupuesto son legítimas
    await admin.query("INSERT INTO payment_plans SET ?", [{ id: 1, quote_id: 1, total_amount_cents: 10000, created_by: 1 }]).catch(() => undefined);
    await presupuesto(1, { payment_plan_id: 1 });
    await reserva(3, { quote_id: 1, channel: "TELEFONO" });
    await apunte(3, { reservationId_tx: 3 });
    await factura(4, { quoteId: 1, reservationId: 3 });
    await factura(5, { quoteId: 1, reservationId: 3 });
    // Factura directa sin operación de origen; apunte localizado por presupuesto; cupón canjeado sin apunte
    await factura(6, {});
    await presupuesto(2);
    await reserva(4, { quote_id: 2, channel: "EMAIL" });
    await apunte(4, { quoteId: 2 });
    await reserva(5, { channel: "MANUAL", origin_source: "coupon_redemption" });
    const r = await revisar();
    expect(Array.from(r.values()).filter((c) => c.noEjecutada || c.total !== 0)).toEqual([]);
  });

  it("detecta cada anomalía con importe y periodo, sin modificar nada ni escribir datos personales", async () => {
    // Pagada sin reserva: una dentro de la ventana y otra fuera
    await venta(10, {});
    await venta(11, { createdAt: FUERA.getTime(), paidAt: FUERA.getTime() });
    // Reserva que no existe
    await venta(12, { reservationId: 9999 });
    await apunte(12, { tpvSaleId: 12 });
    // Con reserva pero sin operación ni apunte
    await reserva(13);
    await venta(13, { reservationId: 13 });
    // Apunte por otro importe y cobros que no suman
    await reserva(14);
    await booking(14, 14);
    await venta(14, { reservationId: 14 }, "30.00");
    await apunte(14, { tpvSaleId: 14, reservationId_tx: 14, amount: "60.00" });
    // Pendiente con cobro; anulada con ingreso vigente; factura enlazada que no existe; venta no registrada
    await venta(15, { status_ts: "pending", paidAt: null });
    await venta(16, { status_ts: "cancelled" });
    await apunte(16, { tpvSaleId: 16 });
    await reserva(17);
    await booking(17, 17);
    await venta(17, { reservationId: 17, invoiceId: 8888 });
    await apunte(17, { tpvSaleId: 17, reservationId_tx: 17 });
    await venta(18, { status_ts: "cancelled", notes: "Nombre Secreto · [VENTA NO REGISTRADA] TK: error" }, null);
    // Reserva 0
    await booking(20, 0);
    await apunte(20, { reservationId_tx: 0 });
    await admin.query("INSERT INTO reservation_operational SET ?", [{ id: 20, reservation_id: 0, created_at: DENTRO }]);
    // Facturas huérfanas
    await factura(30, { reservationId: 7777 });
    await factura(31, { quoteId: 7777 });
    await reserva(32, { status: "cancelled", channel: "TELEFONO" });
    await factura(32, { reservationId: 32 });
    await factura(33, { reservationId: 32, invoiceType: "abono", total: "-20.00", creditNoteForId: 32, status: "generada" });
    await presupuesto(34, { status: "rechazado" });
    await factura(34, { quoteId: 34 });
    await venta(35, { status_ts: "refunded", invoiceId: 35 });
    await factura(35, {});
    // Duplicadas
    await reserva(40);
    await booking(40, 40);
    await apunte(40, { reservationId_tx: 40 });
    await factura(40, { reservationId: 40 });
    await factura(41, { reservationId: 40, total: "45.00" });
    await presupuesto(42);
    await factura(42, { quoteId: 42 });
    await factura(43, { quoteId: 42 });
    // Cobrada sin apunte
    await reserva(50, { channel: "TELEFONO", amount_paid: 1234 });

    const antes = await huella();
    const lines: Array<Record<string, any>> = [];
    const res = await diagnosticoEconomico({ empresas: async () => [{ id: "acme", status: "active" }], dsn: async () => dsn, conectar, out: (l) => lines.push(l) });
    expect(res).toEqual({ ok: true });
    expect(await huella()).toBe(antes);

    const r = await revisar();
    const ids = (n: string) => [...r.get(n)!.ids].sort((a, b) => a - b);
    expect(Array.from(r.values()).filter((c) => c.noEjecutada)).toEqual([]);
    expect(r.get("tpv_pagadas_sin_reservation_id")).toMatchObject({ total: 2, importe_cent: 10000, periodo: { total: 1, importe_cent: 5000 }, primera: "2026-06-15", ultima: "2026-12-01", ids: [10, 11] });
    expect(ids("tpv_pagadas_sin_reserva_vinculada")).toEqual([10, 11, 12]);
    expect(ids("tpv_pagadas_reserva_sin_booking")).toEqual([13]);
    expect(ids("tpv_pagadas_sin_apunte")).toEqual([10, 11, 13]);
    expect(r.get("tpv_apunte_importe_distinto")).toMatchObject({ ids: [14], importe_cent: 1000 });
    expect(r.get("tpv_pagadas_cobros_no_cuadran")).toMatchObject({ ids: [14], importe_cent: 2000 });
    expect(ids("tpv_pendientes_con_cobros")).toEqual([15]);
    expect(ids("tpv_anuladas_con_ingreso_vigente")).toEqual([16]);
    expect(ids("tpv_factura_enlazada_inexistente")).toEqual([17]);
    expect(ids("tpv_venta_no_registrada")).toEqual([18]);
    expect(r.get("bookings_reserva_cero")).toMatchObject({ ids: [20], importe_cent: 5000 });
    expect(r.get("apuntes_reserva_cero")).toMatchObject({ ids: [20], importe_cent: 5000 });
    expect(r.get("estado_operativo_reserva_cero")).toMatchObject({ ids: [20], importe_cent: 0 });
    expect(ids("facturas_reserva_inexistente")).toEqual([30]);
    expect(ids("facturas_presupuesto_inexistente")).toEqual([31]);
    expect(r.get("facturas_reserva_anulada")).toMatchObject({ ids: [32], importe_cent: 3000 });
    expect(ids("facturas_presupuesto_descartado")).toEqual([34]);
    expect(ids("facturas_venta_tpv_anulada")).toEqual([35]);
    expect(r.get("facturas_duplicadas_por_reserva")).toMatchObject({ ids: [41], importe_cent: 4500 });
    expect(ids("facturas_duplicadas_por_presupuesto")).toEqual([43]);
    expect(r.get("reservas_pagadas_sin_apunte")).toMatchObject({ ids: [50], importe_cent: 1234 });

    expect(lines.filter((l) => l.catalogo)).toHaveLength(COMPROBACIONES.length);
    expect(lines.find((l) => l.comprobacion === "tpv_pagadas_sin_reservation_id")).toMatchObject({ tenant: "acme", total: 2, importe_eur: 100, periodo: { total: 1, importe_eur: 50 } });
    // Las líneas con datos (sin las descripciones fijas) no llevan nada personal ni referencias
    const salida = JSON.stringify(lines.filter((l) => !l.catalogo));
    expect(salida).not.toMatch(/Secret|secreto|600999888|TK-|FAC-|PRE-|PED-|@|mysql:/);
  }, 120_000);

  it(`devuelve como máximo ${MAX_IDS} ids y primero los de la ventana`, async () => {
    for (let i = 0; i < MAX_IDS + 3; i++) await venta(100 + i, { createdAt: FUERA.getTime(), paidAt: FUERA.getTime() });
    const c = (await revisar()).get("tpv_pagadas_sin_reservation_id")!;
    expect(c.total).toBe(MAX_IDS + 5);
    expect(c.ids).toHaveLength(MAX_IDS);
    expect(c.ids[0]).toBe(10);
  });

  it("solo envía SET, START, SELECT y ROLLBACK, y el servidor rechaza escrituras en esa sesión", async () => {
    const conn = await conectar();
    const enviadas: string[] = [];
    try {
      await diagnosticarEmpresa({ query: (q, p) => (enviadas.push(q), conn.query(q, p)) });
      await expect(conn.query("DELETE FROM invoices")).rejects.toMatchObject({ code: "ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION" });
    } finally {
      await conn.end();
    }
    expect(enviadas.filter((q) => !/^(SELECT |ROLLBACK$|SET SESSION |START TRANSACTION READ ONLY$)/.test(q))).toEqual([]);
  });

  it("una empresa sin las tablas del TPV no falla: esas comprobaciones quedan «sin tabla»", async () => {
    await admin.query("DROP TABLE tpv_sales, tpv_sale_payments");
    const lines: Array<Record<string, any>> = [];
    const res = await diagnosticoEconomico({ empresas: async () => [{ id: "acme", status: "active" }], dsn: async () => dsn, conectar, out: (l) => lines.push(l) });
    expect(res).toEqual({ ok: true });
    const resumen = lines.find((l) => l.tenant === "acme" && l.noEjecutadas)!;
    expect(resumen.noEjecutadas.tpv_venta_no_registrada).toBe("sin tabla");
    expect(lines.find((l) => l.comprobacion === "facturas_duplicadas_por_reserva")!.total).toBe(1);
  });
});
