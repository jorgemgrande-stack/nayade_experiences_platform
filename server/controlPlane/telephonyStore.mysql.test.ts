/**
 * Tablas centrales de telefonía y sonda de empresa sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): registro 0022 con el
 * aplicador real, reglas de duplicados y solapes, y la sonda contra una base con la migración 0102 de empresa.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { migrateRegistry } from "../_core/tenantRegistry/migrate";
import { MysqlTelephonyStore } from "./telephonyStore";
import { mysqlTelephonyProbe } from "./telephonyCompanies";
import type { NewEntry } from "../../shared/zadarmaEconomics";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("telefonía central (MySQL real)", () => {
  const suffix = crypto.randomBytes(3).toString("hex");
  const dbName = `tel_cp_${suffix}`;
  const tenantDb = `tel_emp_${suffix}`;
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let store: MysqlTelephonyStore;
  const dsn = (db: string) => {
    const u = new URL(URL_!);
    u.pathname = `/${db}`;
    return u.toString();
  };

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 2 });
    await admin.query(`CREATE DATABASE ${dbName} CHARACTER SET utf8mb4`);
    await admin.query(`CREATE DATABASE ${tenantDb} CHARACTER SET utf8mb4`);
    pool = mysql.createPool({ uri: dsn(dbName), multipleStatements: true, connectionLimit: 10 });
    await migrateRegistry(pool, path.resolve(__dirname, "../../db/registry"), { dryRun: false });
    store = new MysqlTelephonyStore(pool);
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin?.query(`DROP DATABASE IF EXISTS ${tenantDb}`);
    await admin?.end();
  });

  const audit = { actor: "operator:test", action: "telephony.economics.test" };
  const entry: NewEntry = { kind: "settlement", tenantId: null, period: "2026-11", date: "2026-12-01", amountMinor: 500, currency: "EUR", reference: "LIQ-1", note: null };

  it("configuración versionada", async () => {
    expect(await store.getConfig()).toBeNull();
    const a = await store.saveConfig({ mode: "off" }, null, { actor: "operator:test", action: "telephony.config.update" });
    await expect(store.saveConfig({ mode: "live" }, null, audit)).rejects.toThrow(/ha cambiado/);
    await store.saveConfig({ mode: "simulated" }, a.updatedAt, { actor: "operator:test", action: "telephony.config.update" });
    expect((await store.getConfig())!.config).toEqual({ mode: "simulated" });
    expect(await store.listAudit("telephony.config", 10)).toHaveLength(2);
  });

  it("reimportaciones simultáneas no duplican; un importe distinto es conflicto; anular libera", async () => {
    const out = await Promise.all(Array.from({ length: 5 }, () => store.addEntries([entry], "csv", audit)));
    expect(out.reduce((s, o) => s + o.inserted, 0)).toBe(1);
    expect((await store.addEntries([{ ...entry, amountMinor: 600 }], "csv", audit)).conflicts).toEqual([0]);
    const [saved] = await store.listEntries();
    await store.voidEntry(saved!.id, "importe erróneo", audit);
    expect((await store.addEntries([{ ...entry, amountMinor: 600 }], "manual", audit)).inserted).toBe(1);
    expect(await store.listEntries()).toHaveLength(2);
  });

  it("porcentajes sin solapes y atribución actualizable", async () => {
    const rate = await store.addRate({ rateBps: 800, validFrom: "2026-01-01", validTo: null, note: null }, audit);
    await expect(store.addRate({ rateBps: 500, validFrom: "2026-06-01", validTo: null, note: null }, audit)).rejects.toThrow(/vigente/);
    await store.closeRate(rate.id, "2026-05-31", audit);
    await store.addRate({ rateBps: 500, validFrom: "2026-06-01", validTo: null, note: null }, audit);
    expect(await store.listRates()).toHaveLength(2);
    await store.setAttribution({ tenantId: "a", state: "unconfirmed", attributedFrom: null, note: null }, audit);
    await store.setAttribution({ tenantId: "a", state: "confirmed", attributedFrom: "2026-01-01", note: "prueba" }, audit);
    expect(await store.listAttributions()).toEqual([expect.objectContaining({ tenantId: "a", state: "confirmed", attributedFrom: "2026-01-01" })]);
  });

  it("la sonda lee una empresa sin tablas y con la migración 0102, en solo lectura", async () => {
    const probe = mysqlTelephonyProbe(async () => dsn(tenantDb), (u) => mysql.createConnection({ uri: u }));
    expect(await probe("x")).toMatchObject({ installed: false });
    const c = await mysql.createConnection({ uri: dsn(tenantDb), multipleStatements: true });
    await c.query(fs.readFileSync(path.resolve(__dirname, "../../db/migrations/0102_zadarma_numeracion.sql"), "utf8"));
    await c.query("INSERT INTO zadarma_account (id, mode, state) VALUES (1, 'simulated', 'active')");
    await c.query("INSERT INTO zadarma_numbers (e164, country, status) VALUES ('+351000000000', 'PT', 'active')");
    await c.query("INSERT INTO zadarma_settings (name, data) VALUES ('onboarding', ?), ('snapshot', ?)", [JSON.stringify({ accountPath: "create", compatibleNumber: "+351000000001" }), JSON.stringify({ syncedAt: "2030-01-02T03:04:05.000Z" })]);
    await c.end();
    const read = await probe("x");
    expect(read).toMatchObject({ accountPath: "create", lastSyncAt: Date.parse("2030-01-02T03:04:05.000Z") });
    expect(JSON.stringify(read)).not.toContain("+351");
    expect(read).toMatchObject({ installed: true, linkState: "active", numbers: [{ status: "active", country: "PT", count: 1 }], orders: [] });
  });
});
