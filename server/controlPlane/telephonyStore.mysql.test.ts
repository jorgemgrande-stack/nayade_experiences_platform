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
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { issuePartnerLink, loadPartner, partnerInput, savePartner } from "./telephonyPartner";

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

  it("programa de socios: cifrado en reposo, versión, escrituras simultáneas, clave equivocada y entrega del enlace", async () => {
    const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    const LINK = "https://my.zadarma.com/registration/?ref=PRUEBA-MYSQL";
    const input = (over: Record<string, unknown> = {}) => partnerInput.parse({
      model: "partner_program", referralUrl: LINK, referralVerifiedOn: "2026-12-17", commissionBps: 700, commissionLifetime: true, settlementTerms: "texto ficticio", currency: "EUR", withdrawalMinMinor: { paypal: 100, transfer: 300 },
      contract: { state: "none", reference: null, signedOn: null }, resellerRequirements: { cnmcRegistered: null, minMonthlyMinor: null }, reconciliation: { state: "not_started", checkedOn: null, note: null }, expectedUpdatedAt: null, ...over,
    });
    expect((await loadPartner(store, ring)).updatedAt).toBeNull();
    const first = await savePartner(store, ring, input(), "operator:test");
    // En la base solo hay texto cifrado
    const [raw] = await pool.query<mysql.RowDataPacket[]>("SELECT cipher, key_id FROM telephony_partner_program");
    expect(String(raw[0]!.cipher)).not.toMatch(/zadarma|PRUEBA|ficticio/);
    expect(raw[0]!.key_id).toBe("k1");
    expect((await loadPartner(store, ring)).doc).toMatchObject({ referralUrl: LINK, commissionBps: 700 });
    // La traza guarda nombres de campos, nunca valores
    const entries = await store.listAudit("telephony.partner", 5);
    expect(JSON.stringify(entries)).toContain("telephony.partner.update");
    // Sin id ni marca de tiempo: un número de 13 cifras puede contener «700» según la hora y no es un valor guardado
    const trail = JSON.stringify(entries.map(({ id: _id, at: _at, ...rest }) => rest));
    expect(trail).not.toMatch(/PRUEBA|ficticio|700/);
    // Escrituras simultáneas sobre la misma versión: solo una gana
    const outcomes = await Promise.allSettled([1, 2, 3].map((n) => savePartner(store, ring, input({ commissionBps: 700 + n, expectedUpdatedAt: first.updatedAt }), "operator:test")));
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    // Con otra clave el valor no se lee: «ilegible», sin inventar nada
    const other = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    expect(await loadPartner(store, other)).toMatchObject({ unreadable: true });
    await expect(issuePartnerLink(store, other, "empresa-a")).rejects.toThrow(/no está abierto/);
    // Entrega del enlace: solo con la modalidad abierta en la configuración central
    await expect(issuePartnerLink(store, ring, "empresa-a")).rejects.toThrow(/no está abierto/);
    const cfg = (await store.getConfig())!;
    await store.saveConfig({ ...cfg.config, mode: "simulated", modalities: ["existing_account", "partner_link"] }, cfg.updatedAt, { actor: "operator:test", action: "telephony.config.update" });
    expect(await issuePartnerLink(store, ring, "empresa-a")).toEqual({ url: LINK });
    expect(await store.listAudit("telephony.partner.link_issued", 5)).toHaveLength(1);
    // Sin la comprobación en el panel del proveedor el enlace deja de entregarse (G1); con ella vuelve a abrirse
    const cur = await loadPartner(store, ring);
    const sinComprobar = await savePartner(store, ring, input({ referralVerifiedOn: null, expectedUpdatedAt: cur.updatedAt }), "operator:test");
    await expect(issuePartnerLink(store, ring, "empresa-a")).rejects.toThrow(/no está abierto/);
    await savePartner(store, ring, input({ referralVerifiedOn: "2026-12-17", expectedUpdatedAt: sinComprobar.updatedAt }), "operator:test");
    expect(await issuePartnerLink(store, ring, "empresa-a")).toEqual({ url: LINK });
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
