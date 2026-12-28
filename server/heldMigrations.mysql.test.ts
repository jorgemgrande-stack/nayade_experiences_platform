/**
 * Migraciones retenidas (`-- held:`) con MySQL real y aislado (opt-in, REGISTRY_TEST_DATABASE_URL), con una retenida
 * sintética sobre una copia de db/migrations: ni está pendiente, ni se aplica, ni se exige sin nombrarla.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { MysqlSchemaApplier } from "./_core/provisioning/mysqlAdapters";
import { verifyTenantSchema } from "./_core/ops/schemaVerify";
import { tenantMigrations } from "./controlPlane/schemaVersions";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ROOT = path.resolve(__dirname, "..");
// La numeración debe ser consecutiva: la sintética va justo detrás de la última real
const NEXT = Math.max(...fs.readdirSync(path.join(ROOT, "db/migrations")).map((f) => Number(/^(\d{4})_/.exec(f)?.[1] ?? 0))) + 1;
const HELD = `${String(NEXT).padStart(4, "0")}_retenida_prueba`;

describe.skipIf(!URL_)("migración retenida: solo pidiéndola", () => {
  const db = `held_${crypto.randomBytes(4).toString("hex")}`;
  let admin: mysql.Connection;
  let dir: string;
  let dsn: string;
  const applier = (includeHeld?: string[]) => new MysqlSchemaApplier({ baselinePath: path.join(ROOT, "db/baseline/0000_baseline.sql"), migrationsDir: dir, includeHeld });

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "held-"));
    fs.cpSync(path.join(ROOT, "db/migrations"), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${HELD}.sql`), "-- held: prueba\nCREATE TABLE IF NOT EXISTS `retenida_prueba` (`id` INT NOT NULL, PRIMARY KEY (`id`));\n");
    fs.writeFileSync(path.join(dir, `${HELD}.down.sql`), "DROP TABLE IF EXISTS `retenida_prueba`;\n");
    admin = await mysql.createConnection({ uri: URL_! });
    await admin.query(`CREATE DATABASE \`${db}\``);
    const u = new URL(URL_!);
    u.pathname = `/${db}`;
    dsn = u.toString();
    await applier().apply(dsn);
  }, 240_000);

  afterAll(async () => {
    await admin?.query(`DROP DATABASE IF EXISTS \`${db}\``);
    await admin?.end();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);

  it("sin nombrarla no queda pendiente, no se aplica y no se exige", async () => {
    expect(await applier().plan(dsn)).toEqual([]);
    expect(tenantMigrations(dir)).not.toContain(HELD);
    expect(await verifyTenantSchema(dsn, dir)).toMatchObject({ ok: true, problems: [] });
  }, 60_000);

  it("nombrándola se exige, se aplica y queda verificada", async () => {
    expect((await verifyTenantSchema(dsn, dir, { includeHeld: [HELD] })).problems).toEqual([`migración sin aplicar: ${HELD}`, "falta la tabla retenida_prueba"]);
    expect(await applier([HELD]).plan(dsn)).toEqual([HELD]);
    await applier([HELD]).apply(dsn);
    expect(await verifyTenantSchema(dsn, dir, { includeHeld: [HELD] })).toMatchObject({ ok: true });
    // Ya anotada en el historial: se sigue comprobando aunque no se nombre
    await admin.query(`DROP TABLE \`${db}\`.retenida_prueba`);
    expect((await verifyTenantSchema(dsn, dir)).problems).toEqual(["falta la tabla retenida_prueba"]);
  }, 60_000);
});
