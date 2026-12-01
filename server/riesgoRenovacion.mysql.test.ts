/**
 * Riesgo de renovación del agregado por empresa (fila 56, punto 1; Core #1141) contra MySQL real (opt-in,
 * REGISTRY_TEST_DATABASE_URL; BD propia `f56d_riesgo_renovacion` creada y borrada aquí, con todas las migraciones del
 * CRM). La regla (60 días o menos sin renovación automática, o cobro fallido) se prueba sin MySQL en
 * controlPlane.companyEconomics.test.ts. Aquí se comprueba que sale lo mismo con los contratos leídos del almacén
 * MySQL del CRM (fechas y `auto_renew` tal como se guardan) y con los cobros fallidos de `invoices`, con la misma
 * lectura que hace `GET /cp/v1/revenue/companies`. Datos sintéticos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../scripts/db/migrationLib";
import { CrmService } from "./crm/service";
import { MysqlCrmStore } from "./crm/mysqlStore";
import { lineOf, totals } from "./invoicing/rules";
import { MysqlInvoicingStore } from "./invoicing/store";
import type { NewInvoice } from "./invoicing/types";
import { buildCompanyEconomics, CONTRACT_SCAN, RISK_DAYS } from "./revenue/companyEconomics";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "f56d_riesgo_renovacion";
const DAY = 86_400_000;
const T = Date.UTC(2026, 11, 1, 12);

const draft = (n: number, companyId: number, paymentStatus: NewInvoice["paymentStatus"]): NewInvoice => {
  const lines = [lineOf(1, "Cuota", 1, 5000, 2100)];
  return { sourceKey: `f56d:${n}`, kind: "invoice", paymentStatus, companyId, billingRef: "charge:1", paymentRef: null, originalInvoiceId: null, operationDate: "2026-11-01", periodStart: null, periodEnd: null, periodLabel: null, currency: "EUR", ...totals(lines), customer: null, notes: null, createdBy: "operator:test", createdAt: T, lines };
};

describe.skipIf(!URL_)("riesgo de renovación con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let crmStore: MysqlCrmStore;
  let crm: CrmService;
  let inv: MysqlInvoicingStore;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    const { migrations, errors } = loadMigrations(path.resolve(__dirname, "../db/crm/migrations"));
    if (errors.length) throw new Error(errors.join("; "));
    for (const m of migrations) for (const s of splitStatements(m.up)) await pool.query(s);
    crmStore = new MysqlCrmStore(pool);
    crm = new CrmService({ store: crmStore, now: () => T });
    inv = new MysqlInvoicingStore(pool, "test");
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  async function company(name: string, c: { autoRenew: boolean; renewalDate: number | null; status?: "active" | "draft" } | null) {
    const id = (await crm.createCompany({ name }, "operator:test")).id;
    if (c) {
      const k = await crm.createContract({ companyId: id, amountCents: 5000, currency: "EUR", billingInterval: "month", startDate: T - 300 * DAY, renewalDate: c.renewalDate, autoRenew: c.autoRenew }, "operator:test");
      await crmStore.update("contracts", k.id, { status: c.status ?? "active" });
    }
    return id;
  }

  it("contratos y cobros fallidos leídos de MySQL: en riesgo a 60 días sin renovación automática o con un cobro fallido; a 61 días, con renovación automática o sin contratos vigentes, no", async () => {
    const limite = await company("Vence a 60 días SL", { autoRenew: false, renewalDate: T + RISK_DAYS * DAY });
    const fuera = await company("Vence a 61 días SL", { autoRenew: false, renewalDate: T + RISK_DAYS * DAY + 1 });
    const auto = await company("Renueva sola SL", { autoRenew: true, renewalDate: T + 10 * DAY });
    const fallido = await company("Cobro fallido SL", { autoRenew: true, renewalDate: T + 300 * DAY });
    const ambos = await company("Ambos motivos SL", { autoRenew: false, renewalDate: T + DAY });
    const borrador = await company("Solo borrador SL", { autoRenew: false, renewalDate: T + DAY, status: "draft" });
    const sinContratos = await company("Sin contratos SL", null);

    // Facturas expedidas con cobro fallido (y una pendiente, que no es riesgo) en el entorno de pruebas
    for (const [i, cid, st] of [[1, fallido, "failed"], [2, ambos, "failed"], [3, auto, "pending"], [4, borrador, "failed"]] as const) await inv.insertDraft(draft(i, cid, st));
    await pool.query("UPDATE invoices SET status = 'issued' WHERE livemode = 0");
    // Un cobro fallido del otro entorno no cuenta
    await new MysqlInvoicingStore(pool, "live").insertDraft(draft(5, auto, "failed"));
    await pool.query("UPDATE invoices SET status = 'issued' WHERE livemode = 1");

    // Lo que persiste: fechas y auto_renew tal como los guarda el CRM
    const [row] = await pool.query<mysql.RowDataPacket[]>("SELECT auto_renew, renewal_date FROM crm_contracts WHERE company_id = ?", [limite]);
    expect(row[0]).toMatchObject({ auto_renew: 0, renewal_date: T + RISK_DAYS * DAY });

    // Misma lectura que GET /cp/v1/revenue/companies
    const ids = [limite, fuera, auto, fallido, ambos, borrador, sinContratos];
    const contracts = await crmStore.list("contracts", {}, { limit: CONTRACT_SCAN, desc: true });
    const rows = buildCompanyEconomics({ companyIds: ids, contracts, totals: await inv.totalsByCompany(ids), now: T });
    expect(rows.map((r) => [r.companyId, r.renewalRisk])).toEqual([
      [limite, { atRisk: true, reasons: ["renewal_soon"] }],
      [fuera, { atRisk: false, reasons: [] }],
      [auto, { atRisk: false, reasons: [] }],
      [fallido, { atRisk: true, reasons: ["failed_payment"] }],
      [ambos, { atRisk: true, reasons: ["renewal_soon", "failed_payment"] }],
      [borrador, null],
      [sinContratos, null],
    ]);
    expect(rows[3].billing).toMatchObject({ failedCount: 1, pendingCount: 1 });
    expect(rows[2].billing).toMatchObject({ failedCount: 0, pendingCount: 1 });
  }, 60_000);
});
