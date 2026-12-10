/**
 * Costes compartidos por mes contra MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL; BD propia `f94_shared_costs`
 * creada y borrada aquí con TODAS las migraciones del registro, incluida la 0019): carga de un mes FICTICIO, misma
 * huella sin cambios, sustitución expresa con versión, borrado en cascada de las líneas y reversión 0019.down.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { migrateRegistry } from "../tenantRegistry/migrate";
import { MysqlSharedCostStore, SharedCostMonthExists, sha256, validateSharedCosts } from "./sharedCosts";
import { MES_FICTICIO, TOTAL_FICTICIO_CENTS } from "./sharedCosts.fixture";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "f94_shared_costs";
const DIR = path.resolve(__dirname, "../../../db/registry");
const now = Date.UTC(2026, 11, 1, 12);

describe.skipIf(!URL_)("costes compartidos por mes con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let store: MysqlSharedCostStore;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4, multipleStatements: true });
    const run = await migrateRegistry(pool, DIR, { dryRun: false });
    expect(run.applied).toContain("0019");
    store = new MysqlSharedCostStore(pool);
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("carga el mes ficticio, lo relee con sus líneas y no cambia con la misma huella", async () => {
    const v = validateSharedCosts(MES_FICTICIO, { period: "2026-11", totalCents: TOTAL_FICTICIO_CENTS });
    expect(v.ok).toBe(true);
    const o = { fileName: "costes-2026-11.csv", fileSha256: sha256(MES_FICTICIO), note: "Mes ficticio", actor: "operator:test", now, replace: false };
    const first = await store.save({ ...v, period: "2026-11" }, o);
    expect(first).toMatchObject({ status: "created", month: { period: "2026-11", totalCents: 28475, vatCents: 5980, lineCount: 6, version: 1, loadedBy: "operator:test", loadedAt: now } });
    const read = await store.get("2026-11");
    expect(read!.month).toEqual(first.month);
    expect(read!.lines).toHaveLength(6);
    expect(read!.lines[0]).toMatchObject({ line: 1, provider: "Railway", concept: "Plan Pro y uso de servicios", amountCents: 18430, vatCents: 3870, currency: "EUR", evidence: "RW-2026-11-0001", category: "hosting" });
    expect(read!.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(28475);
    expect((await store.save({ ...v, period: "2026-11" }, o)).status).toBe("unchanged");
    expect(await store.list()).toHaveLength(1);
    expect(await store.get("2026-10")).toBeNull();
  });

  it("otro fichero del mismo mes exige replace; al sustituir se INSERTA la versión 2 (vigente) y la 1 se conserva intacta", async () => {
    const csv2 = MES_FICTICIO.replace("12.00,2.52", "15.00,3.15");
    const v2 = validateSharedCosts(csv2);
    const o = { fileName: "costes-2026-11-v2.csv", fileSha256: sha256(csv2), note: null, actor: "operator:test", now: now + 1, replace: false };
    await expect(store.save({ ...v2, period: "2026-11" }, o)).rejects.toBeInstanceOf(SharedCostMonthExists);
    const rep = await store.save({ ...v2, period: "2026-11" }, { ...o, replace: true });
    expect(rep.month).toMatchObject({ version: 2, totalCents: 28775, fileName: "costes-2026-11-v2.csv" });
    expect((await store.get("2026-11"))!.month.version).toBe(2);
    expect((await store.list()).map((m) => [m.period, m.version])).toEqual([["2026-11", 2]]);
    // Solo inserciones: las dos cargas están, con sus 6 líneas cada una, y la primera no cambió
    const [months] = await pool.query<mysql.RowDataPacket[]>("SELECT version, total_cents, file_sha256 FROM erm_shared_cost_months WHERE period = '2026-11' ORDER BY version");
    expect(months.map((m) => [Number(m.version), Number(m.total_cents)])).toEqual([
      [1, 28475],
      [2, 28775],
    ]);
    expect(String(months[0].file_sha256)).toBe(sha256(MES_FICTICIO));
    const [n] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM erm_shared_cost_lines");
    expect(Number(n[0].n)).toBe(12);
    // Un mes no puede tener dos cargas con la misma versión
    await expect(pool.query("INSERT INTO erm_shared_cost_months (period, version, total_cents, line_count, file_sha256, loaded_by, loaded_at) VALUES ('2026-11', 2, 1, 0, 'x', 'y', 0)")).rejects.toThrow();
  });

  it("la reversión 0019.down retrocede el marcador a 0018 y conserva tablas y cargas; reaplicar 0019 no pierde nada", async () => {
    await pool.query(fs.readFileSync(path.join(DIR, "0019_erm_shared_cost_months.down.sql"), "utf8"));
    const [v] = await pool.query<mysql.RowDataPacket[]>("SELECT v FROM registry_meta WHERE k = 'schema_version'");
    expect(v[0].v).toBe("0018");
    const [t] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'erm_shared_cost_%'");
    expect(Number(t[0].n)).toBe(2);
    const again = await migrateRegistry(pool, DIR, { dryRun: false });
    expect(again.applied[0]).toBe("0019"); // y las posteriores, que el marcador vuelve a recorrer
    const [v2] = await pool.query<mysql.RowDataPacket[]>("SELECT v FROM registry_meta WHERE k = 'schema_version'");
    expect(v2[0].v).toBe(again.applied.at(-1));
    expect((await store.list()).map((m) => [m.period, m.version])).toEqual([["2026-11", 2]]);
    expect((await store.get("2026-11"))!.lines).toHaveLength(6);
  }, 120_000);
});
