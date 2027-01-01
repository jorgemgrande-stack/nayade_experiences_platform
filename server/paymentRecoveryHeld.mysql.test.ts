/**
 * NINGÚN camino aplica una migración retenida (0119) sin `--include-held`: alta de empresa, `migrate-tenants` tal como lo
 * lanzan la publicación a production y a live, y el ejecutor `scripts/db/migrate.ts`. Órdenes reales y MySQL real y
 * aislado (opt-in, REGISTRY_TEST_DATABASE_URL); las comprobaciones de código y de flujos corren siempre.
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
import { verifyTenantSchema } from "./_core/ops/schemaVerify";
import { tenantMigrations } from "./controlPlane/schemaVersions";
import { DRILL_ALLOWED } from "../scripts/deploy/esRailwayLib";
import { ledgerProblems, loadMigrations, requiredMigrations, type LedgerState } from "../scripts/db/migrationLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ROOT = path.resolve(__dirname, "..");
const DIR = path.join(ROOT, "db/migrations");
const ID = "0119_payment_recovery";
const TABLES = ["payment_notifications", "post_payment_effects"];
const OP: Actor = { type: "operator", id: "test" };

/** Código de producción (sin pruebas) de una carpeta. */
function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" ? [] : sources(rel);
    return /\.(ts|cjs|mjs|sh)$/.test(e.name) && !/\.(test|testkit)\./.test(e.name) ? [rel] : [];
  });
}

describe("retenidas: flujos, lista permitida y código (sin base de datos)", () => {
  it("ningún flujo de publicación pide una retenida y la lista permitida no lo admite", () => {
    const dir = path.join(ROOT, ".github/workflows");
    for (const f of fs.readdirSync(dir)) expect(fs.readFileSync(path.join(dir, f), "utf8"), f).not.toContain("include-held");
    const cmd = "node dist-cp/backup-job.js migrate-tenants --only piloto";
    for (const c of [`${cmd} --include-held ${ID}`, `${cmd} --include-held ${ID} --apply`, `${cmd} --apply --include-held ${ID}`])
      expect(DRILL_ALLOWED.some((r) => r.test(c)), c).toBe(false);
  });

  it("solo migrate-tenants pasa retenidas al aplicador; las demás altas y aplicaciones no", () => {
    const passing = [...sources("server"), ...sources("scripts")].filter((f) => /new (prov\.)?MysqlSchemaApplier\([\s\S]{0,400}?includeHeld/.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
    expect(passing).toEqual(["server/controlPlane/backupJob.ts"]);
  });

  it("una retenida sin aplicar no es un hueco ni se le exige a nadie; aplicada, sí se verifica", () => {
    const m = (id: string, held: boolean) => ({ id, number: Number(id.slice(0, 4)), name: id, up: "", down: "", irreversible: false, allowDestructive: false, held, checksum: id });
    const list = [m("0001_a", false), m("0002_b", true), m("0003_c", false)];
    const state = (ids: string[]): LedgerState => ({ applied: new Map(ids.map((i) => [i, i])), lane: null, inProgress: null, tables: new Set() });
    const lane = { name: "x", dir: "", requires: [] };
    expect(ledgerProblems(list, state(["0001_a", "0003_c"]), lane)).toEqual([]);
    expect(ledgerProblems(list, state(["0003_c"]), lane)[0]).toMatch(/Hueco: 0001_a/);
    expect(requiredMigrations(list, ["0001_a"]).map((x) => x.id)).toEqual(["0001_a", "0003_c"]);
    expect(requiredMigrations(list, ["0001_a", "0002_b"]).map((x) => x.id)).toEqual(["0001_a", "0002_b", "0003_c"]);
    expect(loadMigrations(DIR).migrations.filter((x) => x.held).map((x) => x.id)).toEqual([ID, "0121_knowledge_usage"]);
  });
});

describe.skipIf(!URL_)("retenidas: órdenes reales contra MySQL", () => {
  const run = crypto.randomBytes(3).toString("hex");
  const A = `held-a-${run}`;
  const REG = `heldreg_${run}`;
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
  let dsn = "";

  const query = async (sql: string) => {
    const c = await mysql.createConnection({ uri: dsn });
    try {
      return (await c.query(sql))[0] as Array<Record<string, unknown>>;
    } finally {
      await c.end();
    }
  };
  const present = async () => (await query("SHOW TABLES")).map((r) => String(Object.values(r)[0])).filter((t) => TABLES.includes(t)).sort();
  const registryVersion = async () => (await store.listTenants()).find((t) => t.id === A)!.schemaVersion;
  const node = (script: string, args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", script, ...args], { cwd: ROOT, env: { ...env, ...extra }, encoding: "utf8", timeout: 240_000 });
    return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
  };
  const job = (args: string[]) => node("server/controlPlane/backupJob.ts", args);
  const cli = (args: string[]) => node("scripts/db/migrate.ts", [...args, "--dir", "db/migrations"], { MIGRATE_DATABASE_URL: dsn });
  const dbName = () => new URL(dsn).pathname.slice(1);

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 3 });
    work = fs.mkdtempSync(path.join(os.tmpdir(), "es-held-"));
    await admin.query(`CREATE DATABASE \`${REG}\``);
    regPool = mysql.createPool({ uri: withDb(REG), connectionLimit: 4, multipleStatements: true });
    await migrateRegistry(regPool, path.join(ROOT, "db/registry"), { dryRun: false });
    store = new MysqlTenantRegistryStore(regPool);
    svc = new TenantRegistryService(store, () => keyringFromEnv({ REGISTRY_KEYS: registryKeys, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv));
    const u = new URL(URL_!);
    const serverList = [{ alias: "srv", host: u.hostname, port: Number(u.port || 3306), adminUrlEnv: "HELD_ADMIN" }];
    servers = new DatabaseServers({ servers: serverList, placement: "least_used" }, { HELD_ADMIN: URL_! } as NodeJS.ProcessEnv);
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
      HELD_ADMIN: URL_!,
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
    const r = await prov.run({ tenantId: A, displayName: A, adminEmail: `admin@${A}.example`, platformDomain: "elephantsource.example" }, OP);
    expect(r.status).toBe("completed");
    dsn = (await svc.getActiveDsn(A))!;
  }, 600_000);

  afterAll(async () => {
    const [dbs] = await admin.query<mysql.RowDataPacket[]>("SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE ? OR SCHEMA_NAME = ?", [`${databaseNameFor(A)}%`, REG]);
    for (const r of dbs) await admin.query(`DROP DATABASE IF EXISTS \`${r.n}\``);
    await admin.query("DROP USER IF EXISTS ?@'%'", [userNameFor(A)]);
    await servers?.end();
    await regPool?.end();
    await admin?.end();
    fs.rmSync(work, { recursive: true, force: true });
  }, 120_000);

  it("el alta de una empresa no la aplica", async () => {
    expect(await present()).toEqual([]);
    expect(await registryVersion()).toBe(tenantMigrations(DIR).at(-1));
  });

  it("migrate-tenants como lo lanzan production y live (con y sin --apply) no la aplica ni la anuncia", async () => {
    for (const args of [["migrate-tenants"], ["migrate-tenants", "--apply"], ["migrate-tenants", "--only", A, "--apply"], ["migrate-tenants", "--apply", "--entorno-de-pruebas"], ["verify-tenant-schema", "--only", A]]) {
      const r = job(args);
      expect(r.code, r.out).toBe(0);
      expect(r.out).not.toContain(ID);
      expect(await present()).toEqual([]);
    }
  }, 600_000);

  it("el ejecutor migrate.ts no la aplica: ni up, ni up --to, ni con un id que no es retenida", async () => {
    const confirm = ["--apply", "--confirm-database", dbName()];
    for (const extra of [[], ["--to", "0119"]]) {
      const r = cli(["up", ...extra, ...confirm]);
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain("Aplicando 0 migración(es)");
    }
    for (const bad of [["--include-held"], ["--include-held", "0118_knowledge_suggestions"], ["--include-held", "0119"]]) {
      const r = cli(["up", ...confirm, ...bad]);
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain("--include-held exige");
    }
    expect(cli(["status"]).out).toContain(`retenida ${ID}`);
    expect(await present()).toEqual([]);
  }, 600_000);

  it("migrate-tenants rechaza --include-held sin empresa o con un id que no es retenida", async () => {
    for (const args of [["--include-held", ID], ["--include-held", "0119", "--only", A], ["--include-held", "", "--only", A]]) {
      const r = job(["migrate-tenants", ...args, "--apply"]);
      expect(r.code, r.out).toBe(1);
      expect(await present()).toEqual([]);
    }
  }, 600_000);

  it("la verificación de esquema desde 0106 no la exige donde no está aplicada", async () => {
    expect(await verifyTenantSchema(dsn, DIR)).toMatchObject({ ok: true, problems: [] });
  }, 120_000);

  it("solo nombrándola se aplica, y después los caminos normales siguen funcionando", async () => {
    const r = cli(["up", "--include-held", ID, "--apply", "--confirm-database", dbName()]);
    expect(r.code, r.out).toBe(0);
    expect(await present()).toEqual(TABLES);
    for (const x of [cli(["status"]), cli(["up", "--apply", "--confirm-database", dbName()]), job(["migrate-tenants", "--apply"])]) expect(x.code, x.out).toBe(0);
    expect(await registryVersion()).toBe(tenantMigrations(DIR).at(-1));
    // Donde sí está aplicada, se verifica como las demás
    expect(await verifyTenantSchema(dsn, DIR)).toMatchObject({ ok: true, problems: [] });
    await query("DROP TABLE post_payment_effects");
    expect((await verifyTenantSchema(dsn, DIR)).problems).toContain("falta la tabla post_payment_effects");
  }, 600_000);
});
