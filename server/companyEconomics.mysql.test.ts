/**
 * Totales de facturación por empresa contra MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL; BD aislada creada y borrada
 * aquí, con todas las migraciones del CRM): una consulta agregada, por entorno, sin el tope de 500 filas del listado.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../scripts/db/migrationLib";
import { lineOf, totals } from "./invoicing/rules";
import { MysqlInvoicingStore } from "./invoicing/store";
import type { NewInvoice } from "./invoicing/types";
import { buildCompanyEconomics } from "./revenue/companyEconomics";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "company_economics_test";
const DIR = path.resolve(__dirname, "../db/crm/migrations");
const T = Date.UTC(2026, 10, 1, 7);

const draft = (n: number, companyId: number, cents: number, paymentStatus: NewInvoice["paymentStatus"]): NewInvoice => {
  const lines = [lineOf(1, "Cuota", 1, cents, 2100)];
  return { sourceKey: `k:${n}`, kind: "invoice", paymentStatus, companyId, billingRef: "charge:1", paymentRef: null, originalInvoiceId: null, operationDate: "2026-11-01", periodStart: null, periodEnd: null, periodLabel: null, currency: "EUR", ...totals(lines), customer: null, notes: null, createdBy: "operator:test", createdAt: T, lines };
};

describe.skipIf(!URL_)("agregado económico por empresa con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let test: MysqlInvoicingStore;
  let live: MysqlInvoicingStore;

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
    // Las facturas referencian empresas del CRM solo por id: no hace falta crearlas
    test = new MysqlInvoicingStore(pool, "test");
    live = new MysqlInvoicingStore(pool, "live");
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("agrega por empresa y entorno, sin tope de filas; los borradores no suman", async () => {
    // 520 facturas de la empresa 7 (más que el tope de 500 del listado), marcadas como expedidas solo para la prueba
    for (let n = 0; n < 520; n++) await test.insertDraft(draft(n, 7, 100, n < 500 ? "paid" : "pending"));
    await pool.query("UPDATE invoices SET status = 'issued' WHERE livemode = 0 AND company_id = 7");
    await test.insertDraft(draft(900, 7, 99_999, "pending"));
    await test.insertDraft(draft(901, 8, 300, "pending"));
    await live.insertDraft(draft(902, 7, 5_000, "paid"));

    const rows = buildCompanyEconomics({ companyIds: [7, 8, 9], contracts: [], totals: await test.totalsByCompany([7, 8, 9]) });
    expect(rows[0].billing).toMatchObject({ invoices: 520, invoicedCents: 52_000, collectedCents: 50_000, pendingCents: 2_000, pendingCount: 20 });
    // Solo borradores o sin facturas: no hay dato, no es 0
    expect(rows[1]).toMatchObject({ billing: null, billingUnavailable: "no_data" });
    expect(rows[2]).toMatchObject({ billing: null, billingUnavailable: "no_data" });
    // El otro entorno no se mezcla
    expect((await live.totalsByCompany([7])).map((t) => [t.status, t.baseCents])).toEqual([["draft", 5_000]]);
    expect(await test.totalsByCompany([])).toEqual([]);
  }, 180_000);
});
