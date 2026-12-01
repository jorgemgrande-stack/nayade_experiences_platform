/**
 * Lecturas de rentabilidad contra MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL; BD aislada creada y borrada aquí):
 * todas las facturas expedidas sin tope y el historial de varias contrataciones externas en una consulta.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../scripts/db/migrationLib";
import { lineOf, totals } from "./invoicing/rules";
import { MysqlInvoicingStore } from "./invoicing/store";
import { MysqlExternalStore } from "./external/store";
import type { NewInvoice } from "./invoicing/types";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "profitability_reads_test";
const DIR = path.resolve(__dirname, "../db/crm/migrations");
const T = Date.UTC(2026, 10, 1, 7);

const draft = (n: number): NewInvoice => {
  const lines = [lineOf(1, "Cuota", 1, 100, 2100)];
  return { sourceKey: `external:${n}:2026-11`, kind: "invoice", paymentStatus: "paid", companyId: 7, billingRef: `external:${n}`, paymentRef: `stripe:in:in_${n}`, originalInvoiceId: null, operationDate: "2026-11-01", periodStart: null, periodEnd: null, periodLabel: "2026-11", currency: "EUR", ...totals(lines), customer: null, notes: null, createdBy: "operator:test", createdAt: T, lines };
};

describe.skipIf(!URL_)("lecturas de rentabilidad con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    for (const m of loadMigrations(DIR).migrations) for (const s of splitStatements(m.up)) await pool.query(s);
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("listBilled: más de 500, sin borradores ni el otro entorno, con las referencias que evitan contar dos veces", async () => {
    const test = new MysqlInvoicingStore(pool, "test");
    for (let n = 1; n <= 620; n++) await test.insertDraft(draft(n));
    await pool.query("UPDATE invoices SET status = 'issued' WHERE livemode = 0");
    await test.insertDraft(draft(900));
    const all = await test.listBilled();
    expect(all).toHaveLength(620);
    expect(all.find((x) => x.billingRef === "external:1")).toMatchObject({ kind: "invoice", status: "issued", companyId: 7, paymentRef: "stripe:in:in_1", periodLabel: "2026-11", operationDate: "2026-11-01", baseCents: 100 });
    expect(await new MysqlInvoicingStore(pool, "live").listBilled()).toEqual([]);
  }, 180_000);

  it("eventsOf devuelve lo mismo que events contratación a contratación", async () => {
    const store = new MysqlExternalStore(pool, "test");
    // El historial solo depende del id de la contratación (sin clave foránea)
    for (const [externalId, at] of [[1, T + 2], [2, T], [1, T + 1]] as const) await store.event({ externalId, kind: "invoice_paid", ref: `in_${externalId}_${at}`, detail: { baseCents: 100 }, actor: "stripe", at });
    const many = await store.eventsOf([1, 2, 3]);
    for (const id of [1, 2, 3]) expect(many.get(id)).toEqual(await store.events(id));
    expect(many.get(1)!.map((e) => e.at)).toEqual([T + 1, T + 2]);
    expect((await store.eventsOf([])).size).toBe(0);
  }, 60_000);
});
