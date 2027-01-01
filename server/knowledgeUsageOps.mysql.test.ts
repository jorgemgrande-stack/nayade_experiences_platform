/**
 * Órdenes reales de `backup-job knowledge-usage` (0121) contra MySQL aislado (opt-in, REGISTRY_TEST_DATABASE_URL): copia,
 * aplicar solo con ella, las órdenes ordinarias posteriores y la vuelta atrás.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { MysqlTenantRegistryStore } from "./_core/tenantRegistry/mysqlStore";
import { TenantRegistryService, type Actor } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { migrateRegistry } from "./_core/tenantRegistry/migrate";
import { ProvisioningService } from "./_core/provisioning/service";
import { MysqlProvisioningStore, MysqlSchemaApplier, MysqlTenantSeeder, databaseNameFor, userNameFor } from "./_core/provisioning/mysqlAdapters";
import { DatabaseServers, MultiServerDatabaseProvisioner, registryServerUsage } from "./_core/provisioning/servers";
import { EntitlementAdmin } from "./_core/modules/mysqlEntitlements";
import { QuotaAdmin } from "./_core/erm/mysqlQuotas";
import { diagnoseTenant } from "./_core/ops/diagnostics";
import { heldTenantMigrations, tenantMigrations } from "./controlPlane/schemaVersions";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ROOT = path.resolve(__dirname, "..");
const DIR = path.join(ROOT, "db/migrations");
const ID = "0121_knowledge_usage";
const OP: Actor = { type: "operator", id: "test" };

describe.skipIf(!URL_)("0121 por empresa: órdenes reales contra MySQL", () => {
  const run = crypto.randomBytes(3).toString("hex");
  const A = `uso-a-${run}`;
  const B = `uso-b-${run}`;
  const REG = `usoreg_${run}`;
  const registryKeys = `k1:${crypto.randomBytes(32).toString("base64")}`;
  const withDb = (db: string) => {
    const u = new URL(URL_!);
    u.pathname = `/${db}`;
    return u.toString();
  };
  let admin: mysql.Pool;
  let regPool: mysql.Pool;
  let svc: TenantRegistryService;
  let store: MysqlTenantRegistryStore;
  let servers: DatabaseServers;
  let work: string;
  let env: NodeJS.ProcessEnv;
  const dsns: Record<string, string> = {};

  const query = async (tenant: string, sql: string) => {
    const c = await mysql.createConnection({ uri: dsns[tenant] });
    try {
      return (await c.query(sql))[0] as Array<Record<string, unknown>>;
    } finally {
      await c.end();
    }
  };
  const column = async (t = A) => (await query(t, "SHOW COLUMNS FROM knowledge_entries LIKE 'usage_class'")).length;
  const recorded = async (t = A) => (await query(t, `SELECT id FROM __elephant_migrations WHERE id = '${ID}'`)).length;
  const job = (args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "server/controlPlane/backupJob.ts", ...args], { cwd: ROOT, env: { ...env, ...extra }, encoding: "utf8", timeout: 240_000 });
    return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
  };
  const uso = (action: string, more: string[] = [], tenant = A, environment = "live", extra: NodeJS.ProcessEnv = {}) =>
    job(["knowledge-usage", action, tenant, ...more, "--entorno", environment, "--actor", "gh:1:prueba"], extra);
  const ok = (r: { code: number | null; out: string }) => {
    expect(r.code, r.out).toBe(0);
    return r.out;
  };
  const takeCopy = () => {
    const out = ok(uso("copia"));
    return /"copia":"(\d{8}T\d{6}Z-[0-9a-f]{8})"/.exec(out)![1];
  };
  const events = async (t = A) => (await store.listEvents(t, 500)).map((e) => e.action).filter((a) => a.startsWith("knowledge_usage."));

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 3 });
    work = fs.mkdtempSync(path.join(os.tmpdir(), "es-uso-"));
    await admin.query(`CREATE DATABASE \`${REG}\``);
    regPool = mysql.createPool({ uri: withDb(REG), connectionLimit: 4, multipleStatements: true });
    await migrateRegistry(regPool, path.join(ROOT, "db/registry"), { dryRun: false });
    store = new MysqlTenantRegistryStore(regPool);
    svc = new TenantRegistryService(store, () => keyringFromEnv({ REGISTRY_KEYS: registryKeys, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv));
    const u = new URL(URL_!);
    const serverList = [{ alias: "srv", host: u.hostname, port: Number(u.port || 3306), adminUrlEnv: "USO_ADMIN" }];
    servers = new DatabaseServers({ servers: serverList, placement: "least_used" }, { USO_ADMIN: URL_! } as NodeJS.ProcessEnv);
    env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      HOME: process.env.HOME,
      NODE_ENV: "test",
      RAILWAY_ENVIRONMENT_NAME: "live",
      REGISTRY_ADMIN_DATABASE_URL: withDb(REG),
      REGISTRY_KEYS: registryKeys,
      REGISTRY_ACTIVE_KEY_ID: "k1",
      BACKUP_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`,
      BACKUP_ACTIVE_KEY_ID: "k1",
      BACKUP_STORAGE: "fs",
      BACKUP_FS_DIR: path.join(work, "store"),
      PROVISIONING_DB_SERVERS: JSON.stringify(serverList),
      USO_ADMIN: URL_!,
    };
    const prov = new ProvisioningService({
      registry: svc,
      reader: store,
      databases: new MultiServerDatabaseProvisioner(servers, { usage: () => registryServerUsage(regPool) }),
      schema: new MysqlSchemaApplier({ baselinePath: path.join(ROOT, "db/baseline/0000_baseline.sql"), migrationsDir: DIR }),
      seeder: new MysqlTenantSeeder(),
      entitlements: new EntitlementAdmin(regPool),
      quotas: new QuotaAdmin(regPool),
      store: new MysqlProvisioningStore(regPool),
    });
    for (const t of [A, B]) {
      expect((await prov.run({ tenantId: t, displayName: t, adminEmail: `admin@${t}.example`, platformDomain: "elephantsource.example" }, OP)).status).toBe("completed");
      dsns[t] = (await svc.getActiveDsn(t))!;
    }
  }, 900_000);

  afterAll(async () => {
    for (const t of [A, B]) {
      const [dbs] = await admin.query<mysql.RowDataPacket[]>("SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE ?", [`${databaseNameFor(t)}%`]);
      for (const r of dbs) await admin.query(`DROP DATABASE IF EXISTS \`${r.n}\``);
      await admin.query("DROP USER IF EXISTS ?@'%'", [userNameFor(t)]);
    }
    await admin.query(`DROP DATABASE IF EXISTS \`${REG}\``);
    await servers?.end();
    await regPool?.end();
    await admin?.end();
    fs.rmSync(work, { recursive: true, force: true });
  }, 120_000);

  it("simulación y estado no escriben; sin copia verificada no se aplica", async () => {
    const sim = ok(uso("simular"));
    expect(sim).toContain('"estado":"pendiente"');
    expect(sim).toContain(`"aplicaria":["${ID}"]`);
    ok(uso("estado"));
    expect(await events()).toEqual([]);
    for (const more of [[], ["--copia", "20270101T000000Z-00000000"]]) expect(uso("aplicar", more).code).toBe(1);
    expect(await column()).toBe(0);
  }, 600_000);

  it("en production rechaza cualquier empresa que no sea big-elephant y migrate-tenants no la aplica", async () => {
    const PROD = { RAILWAY_ENVIRONMENT_NAME: "production" };
    for (const action of ["estado", "simular", "copia", "aplicar", "revertir"]) {
      const r = uso(action, [], A, "production", PROD);
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain("solo se trata en big-elephant");
    }
    const bulk = job(["migrate-tenants", "--include-held", ID, "--only", A, "--apply"], PROD);
    expect(bulk.code, bulk.out).toBe(1);
    expect(await column()).toBe(0);
  }, 600_000);

  it("si entraría algo más que la 0121, se detiene", async () => {
    const [dep] = await query(A, "SELECT * FROM __elephant_migrations WHERE id LIKE '0118%'");
    await query(A, "DELETE FROM __elephant_migrations WHERE id LIKE '0118%'");
    const r = uso("aplicar", ["--copia", takeCopy()]);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("dependencia sin aplicar: 0118");
    expect(await column()).toBe(0);
    await query(A, `INSERT INTO __elephant_migrations (id, checksum) VALUES ('${dep.id}', '${dep.checksum}')`);
  }, 900_000);

  it("aplica con la copia; la otra empresa no se toca y las órdenes ordinarias siguen en verde", async () => {
    const out = ok(uso("aplicar", ["--copia", takeCopy()]));
    expect(out).toContain('"resultado":"aplicada"');
    expect([await column(), await recorded()]).toEqual([1, 1]);
    expect([await column(B), await recorded(B)]).toEqual([0, 0]);
    expect(ok(uso("aplicar"))).toContain('"resultado":"ya_aplicada"');
    expect(await events()).toContain("knowledge_usage.migration_applied");
    expect(ok(job(["migrate-tenants", "--only", A]))).toContain('"resultado":"up_to_date"');
    ok(job(["migrate-tenants", "--only", A, "--apply"]));
    ok(job(["verify-tenant-schema", "--only", A]));
    ok(job(["check-data-exports", "--only", A]));
    const diag = await diagnoseTenant({ reader: store, registry: svc, expectedSchemaVersion: tenantMigrations().at(-1), heldSchemaVersions: heldTenantMigrations() }, A);
    expect(diag.checks.find((c) => c.name === "schema_up_to_date")?.ok).toBe(true);
    const ledger = spawnSync(process.execPath, ["--import", "tsx", "scripts/db/migrate.ts", "status", "--dir", "db/migrations"], { cwd: ROOT, env: { ...env, MIGRATE_DATABASE_URL: dsns[A] }, encoding: "utf8", timeout: 120_000 });
    expect(ledger.status, `${ledger.stdout}\n${ledger.stderr}`).toBe(0);
  }, 900_000);

  it("revertir copia primero, quita la columna y la anotación; se puede volver a aplicar con una copia nueva", async () => {
    await query(A, "INSERT INTO knowledge_entries (kind, title, answer, level, usage_class, channels, tags, status, origin, source, hash) VALUES ('info','t','r','restricted','confidential','[]','[]','draft','manual','manual','h')");
    const old = takeCopy();
    const out = ok(uso("revertir"));
    expect(out).toContain('"resultado":"revertida"');
    expect(out).toContain('"confidential":1');
    expect([await column(), await recorded()]).toEqual([0, 0]);
    expect((await query(A, "SELECT level FROM knowledge_entries WHERE hash = 'h'"))[0].level).toBe("restricted");
    ok(job(["verify-tenant-schema", "--only", A]));
    expect(ok(uso("revertir"))).toContain('"resultado":"no_aplicada"');
    const stale = uso("aplicar", ["--copia", old]);
    expect(stale.code, stale.out).toBe(1);
    expect(stale.out).toContain("cambió después");
  }, 900_000);

  it("una aplicación cortada (columna sin anotar) detiene aplicar y la resuelve revertir", async () => {
    await query(A, "ALTER TABLE knowledge_entries ADD COLUMN usage_class VARCHAR(16) NOT NULL DEFAULT 'information' AFTER level");
    const r = uso("aplicar", ["--copia", takeCopy()]);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("a medias");
    expect(ok(uso("revertir"))).toContain('"resultado":"revertida"');
    expect([await column(), await recorded()]).toEqual([0, 0]);
    expect(ok(uso("aplicar", ["--copia", takeCopy()]))).toContain('"resultado":"aplicada"');
  }, 900_000);
});
