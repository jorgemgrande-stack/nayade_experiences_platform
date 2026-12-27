/**
 * rewriteRefs (desde deleteGlobal con «desvincular en todas») reescribe las páginas dentro del cerrojo de página: un guardado
 * del editor en curso no se pierde. Opt-in (REGISTRY_TEST_DATABASE_URL), con esquema completo sobre MySQL.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import path from "node:path";
import crypto from "node:crypto";
import mysql from "mysql2/promise";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = `globales_cerrojo_${crypto.randomBytes(3).toString("hex")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!URL_)("bloques globales: reescribir referencias respeta el cerrojo de página", () => {
  let admin: mysql.Pool;
  const before = { url: process.env.DATABASE_URL, size: process.env.DB_POOL_CONNECTIONS, mode: process.env.TENANT_MODE };
  const registry = () => import("./_core/dbRegistry");

  beforeAll(async () => {
    const root = mysql.createPool({ uri: URL_!, connectionLimit: 1 });
    await root.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    await root.end();
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    const { MysqlSchemaApplier } = await import("./_core/provisioning/mysqlAdapters");
    await new MysqlSchemaApplier({ baselinePath: path.resolve(__dirname, "../db/baseline/0000_baseline.sql"), migrationsDir: process.env.TEST_MIGRATIONS_DIR ?? path.resolve(__dirname, "../db/migrations") }).apply(u.toString());
    admin = mysql.createPool({ uri: u.toString(), connectionLimit: 2 });
    process.env.DATABASE_URL = u.toString();
    process.env.DB_POOL_CONNECTIONS = "4";
    delete process.env.TENANT_MODE;
    const seed = await mysql.createConnection({ uri: u.toString() });
    await seed.query("SET SESSION sql_mode = ''");
    await seed.query("INSERT INTO static_pages (slug, title, isPublished) VALUES ('inicio', 'Inicio', 1)");
    await seed.end();
  }, 300_000);

  beforeEach(async () => {
    (await registry())._resetRegistryForTests();
    const { savePageBlocks } = await import("./db");
    await savePageBlocks("inicio", [{ blockType: "global_ref", sortOrder: 0, data: { id: "r1", globalKey: "cabecera", accent: "auto" }, isVisible: true }]);
  });

  afterAll(async () => {
    (await registry())._resetRegistryForTests();
    process.env.DATABASE_URL = before.url;
    if (before.size === undefined) delete process.env.DB_POOL_CONNECTIONS;
    else process.env.DB_POOL_CONNECTIONS = before.size;
    if (before.mode !== undefined) process.env.TENANT_MODE = before.mode;
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`).catch(() => undefined);
    await admin?.end();
  }, 60_000);

  it("espera al cerrojo de la página: mientras otra sesión la guarda, no reescribe", async () => {
    const { withPageLock } = await import("./pageBuilderDb");
    const { sqlGlobalsRepo } = await import("./studioGlobalBlocksSqlRepo");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let enteredLock!: () => void;
    const entered = new Promise<void>((r) => (enteredLock = r));
    const editor = withPageLock("inicio", async () => {
      enteredLock();
      await held;
    });
    await entered;
    let finished = false;
    const rewrite = sqlGlobalsRepo().rewriteRefs("cabecera", (blocks) => blocks).then((r) => ((finished = true), r));
    await sleep(600);
    expect(finished).toBe(false); // sin el cerrojo, ya habría terminado
    release();
    await editor;
    const out = await rewrite;
    expect(out.published).toEqual(["inicio"]);
  }, 30_000);

  it("sin otra sesión guardando, reescribe como siempre", async () => {
    const { sqlGlobalsRepo } = await import("./studioGlobalBlocksSqlRepo");
    const out = await sqlGlobalsRepo().rewriteRefs("cabecera", (blocks) => blocks);
    expect(out).toEqual({ published: ["inicio"], drafts: [] });
  }, 30_000);
});
