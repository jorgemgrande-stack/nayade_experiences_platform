/**
 * CRM 0061 con MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL; BD aislada creada y borrada aquí): el perfil fiscal
 * de un alta de módulos (sin pedido) se guarda, las autorizaciones se conceden y revocan, y la reversión se niega si
 * ya hay datos de esos cobros.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";
import { MysqlStripeStore } from "../stripe/store";
import { buildConsent, toBuyerProfile } from "../stripe/buyerProfile";
import { invoiceDocumentOf, invoiceRecordOf } from "../stripe/fiscalDocuments";
import type { GwInvoice } from "../stripe/gateway";
import { linesOf, MysqlInvoiceLineStore } from "../stripe/invoiceLines";
import { MysqlModuleAuthorizationStore } from "./authorizations";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "module_purchase_controls_test";
const now = Date.UTC(2026, 11, 13, 9);

describe.skipIf(!URL_)("controles de la compra suelta con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  const all = loadMigrations(path.resolve(__dirname, "../../db/crm/migrations"));
  const m61 = all.migrations.find((m) => m.number === 61)!;
  const run = async (sql: string) => {
    for (const s of splitStatements(sql)) await pool.query(s);
  };

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    if (all.errors.length) throw new Error(all.errors.join("; "));
    for (const m of all.migrations) await run(m.up);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("autorizar, renovar y revocar conserva el historial y separa modos", async () => {
    const test = new MysqlModuleAuthorizationStore(pool, "test");
    const live = new MysqlModuleAuthorizationStore(pool, "live");
    const grant = { tenantId: "empresa-prueba", productKey: "connect-whatsapp-ai", reason: "Autorizado para la prueba", grantedBy: "operator:test", grantedAt: now, expiresAt: null };
    await test.grant(grant);
    await test.grant({ ...grant, grantedAt: now + 1 });
    expect((await test.list("empresa-prueba")).map((a) => a.revokedAt)).toEqual([now + 1, null]);
    expect(await live.list("empresa-prueba")).toEqual([]);
    expect(await test.revoke("empresa-prueba", "connect-whatsapp-ai", "operator:test", now + 2)).toMatchObject({ revokedAt: now + 2 });
    expect(await test.revoke("empresa-prueba", "connect-whatsapp-ai", "operator:test", now + 3)).toBeNull();
    await pool.query("DELETE FROM module_purchase_authorizations");
  });

  it("el perfil fiscal de un alta sin pedido se guarda; con él, la reversión se niega", async () => {
    await run(m61.down!);
    await run(m61.up);
    const store = new MysqlStripeStore(pool, "test");
    const id = 1_000_000_000;
    const consent = buildConsent(id, "business", { terms: true, termsVersion: "v1" }, { terms: "v1", privacy: null, precontract: null, withdrawal: "pending" }, "web", now);
    await store.saveBuyerProfile(toBuyerProfile(id, { type: "business", legalName: "Cliente Ficticio SL", taxId: "B12345674", line1: "Calle Inventada 1", city: "Ciudad", postalCode: "28001", country: "ES" }, consent, now), "user:7");
    expect(await store.buyerProfile(id)).toMatchObject({ orderId: id, type: "business" });
    // Factura, sus líneas y su documento fiscal del mismo alta: ninguna restricción los rechaza
    const inv = { id: "in_prueba_1", status: "paid", subscriptionId: "sub_prueba_1", customerId: "cus_prueba_1", amountPaid: 2900, currency: "EUR", billingReason: "subscription_create", periodStart: 1_800_000_000, subtotal: 2900, total: 2900, taxCents: null, customerCountry: "ES", customerPostalCode: "28001", customerTaxIds: 1, number: "T-1", hostedInvoiceUrl: null, paidAt: 1_800_000_000, lines: [{ id: "il_prueba_1", subscriptionItemId: "si_1", priceId: "price_1", quantity: 1, amount: 2900, taxCents: null, proration: false, periodStart: 1_800_000_000, periodEnd: 1_802_000_000 }] } as GwInvoice;
    const rec = invoiceRecordOf(inv, { orderId: id, purpose: "initial", buyerScenario: "business:es_mainland", now, refundedCents: 0 });
    await store.upsertInvoiceRecord(rec);
    await new MysqlInvoiceLineStore(pool, "test").upsertLines(await linesOf(inv.id, id, inv.lines!, async () => null), now);
    expect((await store.enqueueFiscalDocument(invoiceDocumentOf(rec, now))).created).toBe(true);
    await expect(run(m61.down!)).rejects.toThrow();
  });
});
