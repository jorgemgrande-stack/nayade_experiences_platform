/**
 * Migración 0053 (permanencia mínima estructurada de crm_contracts) y su reversión contra MySQL REAL desechable
 * (opt-in: REGISTRY_TEST_DATABASE_URL; BD aislada creada y borrada aquí; nunca una base real).
 *
 * Con contratos EXISTENTES (insertados antes de 0053): al aplicar, todos quedan «no informada» (NULL) sin perder ni cambiar ninguna
 * otra columna ni fila; al revertir (.down.sql) desaparecen solo las 4 columnas y el resto sigue idéntico; se puede volver a aplicar.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { MysqlCrmStore } from "./crm/mysqlStore";
import { loadMigrations, splitStatements } from "../scripts/db/migrationLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "crm_migration_0053_test";
const DIR = path.resolve(__dirname, "../db/crm/migrations");
const NEW_COLS = ["minimum_term", "minimum_term_until", "minimum_term_validated_at", "minimum_term_validated_by"];

describe.skipIf(!URL_)("migración 0053 del CRM contra MySQL real desechable, con contratos existentes", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  const up = () => fs.readFileSync(path.join(DIR, "0053_contract_minimum_term.sql"), "utf8");
  const down = () => fs.readFileSync(path.join(DIR, "0053_contract_minimum_term.down.sql"), "utf8");
  const run = async (sql: string) => {
    for (const s of splitStatements(sql)) await pool.query(s);
  };
  const columns = async () => ((await pool.query("SHOW COLUMNS FROM crm_contracts"))[0] as Array<{ Field: string }>).map((c) => c.Field);
  const rows = async () => (await pool.query("SELECT * FROM crm_contracts ORDER BY id"))[0] as Array<Record<string, unknown>>;
  const without = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !NEW_COLS.includes(k)));

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    const { migrations, errors } = loadMigrations(DIR);
    if (errors.length) throw new Error(errors.join("; "));
    // Todas las anteriores a 0053 (el estado de las bases existentes)
    for (const m of migrations.filter((x) => x.number < 53)) for (const s of splitStatements(m.up)) await pool.query(s);
    await pool.query("INSERT INTO crm_companies (id, name, created_at) VALUES (1, 'Empresa ficticia 1', 1), (2, 'Empresa ficticia 2', 1)");
    await pool.query(
      "INSERT INTO crm_contracts (company_id, modules, status, currency, auto_renew, notice_days, conditions, end_date, renewal_date, created_at) VALUES (1, '[]', 'active', 'EUR', 1, 0, 'Condiciones ficticias A', NULL, 1800000000000, 1), (1, '[]', 'signed', 'EUR', 0, 30, NULL, 1900000000000, NULL, 2), (2, '[]', 'draft', 'EUR', 1, NULL, 'Texto libre: no se establece permanencia mínima', NULL, NULL, 3)",
    );
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("aplicar 0053: los contratos existentes quedan «no informada» (NULL) sin perder ni cambiar nada más; la reversión quita solo las 4 columnas; se puede reaplicar", async () => {
    const before = await rows();
    expect(before).toHaveLength(3);
    expect(await columns()).not.toContain("minimum_term");

    await run(up());
    const after = await rows();
    expect(await columns()).toEqual(expect.arrayContaining(NEW_COLS));
    expect(after).toHaveLength(3);
    // Mismas filas y mismos valores en TODAS las columnas anteriores; las nuevas, NULL
    expect(after.map(without)).toEqual(before.map(without));
    for (const r of after) for (const c of NEW_COLS) expect(r[c], `${c} de ${r.id}`).toBeNull();

    // Uso normal: valida una persona; el enum solo admite none/until_date
    await pool.query("UPDATE crm_contracts SET minimum_term='none', minimum_term_validated_at=5, minimum_term_validated_by='operator:ana' WHERE id=1");
    await pool.query("UPDATE crm_contracts SET minimum_term='until_date', minimum_term_until=1999999999999 WHERE id=2");
    await expect(pool.query("UPDATE crm_contracts SET minimum_term='otra' WHERE id=3")).rejects.toBeTruthy();
    // El almacén real lee y escribe los campos nuevos (mapeo y tipos numéricos)
    const store = new MysqlCrmStore(pool);
    expect(await store.get("contracts", 3)).toMatchObject({ minimumTerm: null, minimumTermUntil: null });
    await store.update("contracts", 3, { minimumTerm: "until_date", minimumTermUntil: 2000000000000, minimumTermValidatedAt: 7, minimumTermValidatedBy: "operator:ana" });
    expect(await store.get("contracts", 3)).toMatchObject({ minimumTerm: "until_date", minimumTermUntil: 2000000000000, minimumTermValidatedAt: 7, minimumTermValidatedBy: "operator:ana" });
    await pool.query("UPDATE crm_contracts SET minimum_term=NULL, minimum_term_until=NULL, minimum_term_validated_at=NULL, minimum_term_validated_by=NULL WHERE id=3");
    const withData = await rows();

    // Reversión: desaparecen solo esas columnas; el resto de columnas y filas, intactas
    await run(down());
    const reverted = await rows();
    expect(await columns()).not.toEqual(expect.arrayContaining(["minimum_term"]));
    for (const c of NEW_COLS) expect(await columns()).not.toContain(c);
    expect(reverted).toHaveLength(3);
    expect(reverted).toEqual(withData.map(without));
    expect(reverted.map((r) => r.id)).toEqual(before.map((r) => r.id));

    // Reaplicar: otra vez «no informada» en todos (los datos de la columna se perdieron con la reversión, como se documenta)
    await run(up());
    const again = await rows();
    expect(again.map(without)).toEqual(before.map(without));
    for (const r of again) for (const c of NEW_COLS) expect(r[c]).toBeNull();
  });
});
