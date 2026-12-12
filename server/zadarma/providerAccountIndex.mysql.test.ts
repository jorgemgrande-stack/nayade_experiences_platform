/**
 * Índice global de cuentas de telefonía sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): la migración 0021 se aplica con el
 * aplicador real del registro, la unicidad aguanta altas simultáneas (cada una con su propia conexión) y la reversión conserva los datos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { migrateRegistry } from "../_core/tenantRegistry/migrate";
import { MysqlProviderAccountIndex, emailRef } from "./accountIndex";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const run = crypto.randomBytes(3).toString("hex");
const uid = () => String(100000 + Math.floor(Math.random() * 800000)) + crypto.randomBytes(2).toString("hex");

describe.skipIf(!URL_)("índice global de cuentas de telefonía (registro 0021, MySQL real)", () => {
  const dbName = `idx_zda_${crypto.randomBytes(3).toString("hex")}`;
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let idx: MysqlProviderAccountIndex;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 4 });
    await admin.query(`CREATE DATABASE ${dbName} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${dbName}`;
    pool = mysql.createPool({ uri: u.toString(), multipleStatements: true, connectionLimit: 40 });
    await migrateRegistry(pool, path.resolve(__dirname, "../../db/registry"), { dryRun: false });
    idx = new MysqlProviderAccountIndex(pool);
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin?.end();
  });

  it("la migración crea la tabla y el marcador del registro llega a 0021", async () => {
    const [v] = await pool.query("SELECT v FROM registry_meta WHERE k = 'schema_version'");
    expect(String((v as any[])[0].v) >= "0021").toBe(true);
    const [t] = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'tenant_provider_accounts'");
    expect((t as any[])[0].n).toBe(1);
  });

  it("25 empresas piden a la vez el mismo usuario del proveedor: exactamente una lo consigue y sigue siendo suya al repetir", async () => {
    const user = uid();
    const r = await Promise.all(Array.from({ length: 25 }, (_, i) => idx.claim(`empresa-${i}`, "zadarma", "user", user)));
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.filter((x) => !x.ok).every((x) => !x.ok && x.reason === "taken")).toBe(true);
    const [rows] = await pool.query("SELECT tenant_id FROM tenant_provider_accounts WHERE ref = ?", [user]);
    const owner = (rows as any[])[0].tenant_id as string;
    expect(await idx.claim(owner, "zadarma", "user", user)).toEqual({ ok: true, alreadyOwned: true });
  });

  it("una empresa pide a la vez dos usuarios distintos: solo uno; los correos pueden ser varios pero nunca de dos empresas", async () => {
    const [x, y] = [uid(), uid()];
    const r = await Promise.all([idx.claim("solo-una", "zadarma", "user", x), idx.claim("solo-una", "zadarma", "user", y)]);
    expect(r.filter((q) => q.ok)).toHaveLength(1);
    expect(r.find((q) => !q.ok)).toEqual({ ok: false, reason: "tenant_has_other" });
    const e1 = emailRef(`a-${uid()}@x.example`);
    const e2 = emailRef(`b-${uid()}@x.example`);
    expect((await idx.claim("solo-una", "zadarma", "email", e1)).ok).toBe(true);
    expect((await idx.claim("solo-una", "zadarma", "email", e2)).ok).toBe(true);
    expect(await idx.claim("otra", "zadarma", "email", e1)).toEqual({ ok: false, reason: "taken" });
    const dos = await Promise.all(Array.from({ length: 10 }, (_, i) => idx.claim(`e-${i}`, "zadarma", "email", emailRef(`mismo-${run}@x.example`))));
    expect(dos.filter((q) => q.ok)).toHaveLength(1);
  });

  it("referencias mal formadas se rechazan antes de tocar la base", async () => {
    await expect(idx.claim("Empresa Mala", "zadarma", "user", "1")).rejects.toThrow();
    await expect(idx.claim("ok", "zadarma", "user", "'; DROP TABLE x;--")).rejects.toThrow();
  });

  it("la reversión (down) deja el marcador en 0020 y CONSERVA la tabla; reaplicar no pierde nada", async () => {
    const down = fs.readFileSync(path.resolve(__dirname, "../../db/registry/0021_zadarma_accounts.down.sql"), "utf8");
    const before = (await pool.query("SELECT COUNT(*) AS n FROM tenant_provider_accounts"))[0] as any[];
    await pool.query(down);
    const [v] = await pool.query("SELECT v FROM registry_meta WHERE k = 'schema_version'");
    expect((v as any[])[0].v).toBe("0020");
    const [t] = await pool.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'tenant_provider_accounts'");
    expect((t as any[])[0].n).toBe(1);
    await migrateRegistry(pool, path.resolve(__dirname, "../../db/registry"), { dryRun: false });
    const after = (await pool.query("SELECT COUNT(*) AS n FROM tenant_provider_accounts"))[0] as any[];
    expect(after[0].n).toBe(before[0].n);
  });
});
