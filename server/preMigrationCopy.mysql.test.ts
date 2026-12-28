/**
 * De extremo a extremo con MySQL real y AISLADO (opt-in, REGISTRY_TEST_DATABASE_URL; CI o un contenedor local),
 * lanzando la orden real `backupJob.ts` con datos sintéticos:
 * rechazo sin empresa piloto → copia comprobada → migrar UNA → retención agresiva → cobro posterior → restaurar en
 * base nueva → qué se perdería → conmutación rechazada → conmutación aceptada (la base anterior se conserva).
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
import { restoredUserFor } from "./_core/ops/backupRestore";
import { verifyTenantSchema } from "./_core/ops/schemaVerify";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const OP: Actor = { type: "operator", id: "test" };
const ROOT = path.resolve(__dirname, "..");
const withDb = (url: string, db: string) => {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
};

describe.skipIf(!URL_)("copia previa, migración de una empresa y vuelta atrás (orden real, entorno aislado)", () => {
  const run = crypto.randomBytes(3).toString("hex");
  const A = `pil-a-${run}`;
  const B = `pil-b-${run}`;
  const REG = `pilreg_${run}`;
  const registryKeys = `k1:${crypto.randomBytes(32).toString("base64")}`;
  const restored: string[] = [];
  let admin: mysql.Pool;
  let regPool: mysql.Pool;
  let svc: TenantRegistryService;
  let servers: DatabaseServers;
  let work: string;
  let env: NodeJS.ProcessEnv;
  let copyId = "";

  const conn = async (id: string) => mysql.createConnection({ uri: (await svc.getActiveDsn(id))! });
  const query = async (uri: string, sql: string) => {
    const c = await mysql.createConnection({ uri });
    try {
      return (await c.query(sql))[0] as Array<Record<string, unknown>>;
    } finally {
      await c.end();
    }
  };
  const checkouts = async (uri: string) => (await query(uri, "SELECT session_id FROM payment_checkouts ORDER BY session_id")).map((r) => r.session_id);
  const lastMigration = async (id: string) => String((await query((await svc.getActiveDsn(id))!, "SELECT MAX(id) m FROM __elephant_migrations"))[0].m);
  const addCheckout = async (id: string, session: string) => {
    const c = await conn(id);
    await c.query("INSERT INTO payment_checkouts (session_id, mode, account_id, quote_id, amount_cents, currency, status, created_at) VALUES (?, 'test', 'acct_sintetica', 1, 1000, 'eur', 'paid', ?)", [session, Date.now()]);
    await c.end();
  };
  /** La orden de operación tal como la lanza restore-drill; devuelve las líneas JSON de una sola línea. */
  const job = (args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "server/controlPlane/backupJob.ts", ...args], { cwd: ROOT, env: { ...env, ...extra }, encoding: "utf8", timeout: 240_000 });
    const out = `${r.stdout}\n${r.stderr}`;
    const json = r.stdout.split("\n").flatMap((l) => {
      try {
        return l.startsWith("{") ? [JSON.parse(l) as Record<string, any>] : [];
      } catch {
        return [];
      }
    });
    return { code: r.status, out, json };
  };

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 3 });
    work = fs.mkdtempSync(path.join(os.tmpdir(), "es-pil-"));
    await admin.query(`CREATE DATABASE \`${REG}\``);
    regPool = mysql.createPool({ uri: withDb(URL_!, REG), connectionLimit: 4, multipleStatements: true });
    await migrateRegistry(regPool, path.join(ROOT, "db/registry"), { dryRun: false });
    const store = new MysqlTenantRegistryStore(regPool);
    svc = new TenantRegistryService(store, () => keyringFromEnv({ REGISTRY_KEYS: registryKeys, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv));
    const u = new URL(URL_!);
    const serverList = [{ alias: "srv", host: u.hostname, port: Number(u.port || 3306), adminUrlEnv: "PIL_ADMIN" }];
    servers = new DatabaseServers({ servers: serverList, placement: "least_used" }, { PIL_ADMIN: URL_! } as NodeJS.ProcessEnv);
    env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      HOME: process.env.HOME,
      NODE_ENV: "test",
      REGISTRY_ADMIN_DATABASE_URL: withDb(URL_!, REG),
      REGISTRY_KEYS: registryKeys,
      REGISTRY_ACTIVE_KEY_ID: "k1",
      BACKUP_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`,
      BACKUP_ACTIVE_KEY_ID: "k1",
      BACKUP_STORAGE: "fs",
      BACKUP_FS_DIR: path.join(work, "store"),
      PROVISIONING_DB_SERVERS: JSON.stringify(serverList),
      PIL_ADMIN: URL_!,
    };

    // Empresas como las de production hoy: esquema hasta 0105
    const before = path.join(work, "mig-0105");
    fs.mkdirSync(before);
    for (const f of fs.readdirSync(path.join(ROOT, "db/migrations"))) if (f.endsWith(".sql") && Number(f.slice(0, 4)) <= 105) fs.copyFileSync(path.join(ROOT, "db/migrations", f), path.join(before, f));
    const prov = new ProvisioningService({
      registry: svc,
      reader: store,
      databases: new MultiServerDatabaseProvisioner(servers, { usage: () => registryServerUsage(regPool) }),
      schema: new MysqlSchemaApplier({ baselinePath: path.join(ROOT, "db/baseline/0000_baseline.sql"), migrationsDir: before }),
      seeder: new MysqlTenantSeeder(),
      entitlements: new EntitlementAdmin(regPool),
      quotas: new QuotaAdmin(regPool),
      store: new MysqlProvisioningStore(regPool),
    });
    for (const id of [A, B]) {
      const r = await prov.run({ tenantId: id, displayName: id, adminEmail: `admin@${id}.example`, platformDomain: "elephantsource.example" }, OP);
      expect(r.status).toBe("completed");
      await addCheckout(id, "cs_antes_de_la_copia");
    }
  }, 600_000);

  afterAll(async () => {
    const [dbs] = await admin.query<mysql.RowDataPacket[]>("SELECT SCHEMA_NAME AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE ? OR SCHEMA_NAME LIKE ? OR SCHEMA_NAME = ?", [`${databaseNameFor(A)}%`, `${databaseNameFor(B)}%`, REG]);
    for (const r of dbs) await admin.query(`DROP DATABASE IF EXISTS \`${r.n}\``);
    for (const user of [userNameFor(A), userNameFor(B), ...restored.map(restoredUserFor)]) await admin.query("DROP USER IF EXISTS ?@'%'", [user]);
    await servers?.end();
    await regPool?.end();
    await admin?.end();
    fs.rmSync(work, { recursive: true, force: true });
  }, 120_000);

  it("se niega sin empresa piloto, con dos, con una desconocida y en bloque fuera de «live»: nada cambia", async () => {
    for (const args of [[], ["--only", `${A},${B}`], ["--only", "no-existe"], ["--entorno-de-pruebas"]]) {
      const r = job(["migrate-tenants", ...args, "--apply"], { RAILWAY_ENVIRONMENT_NAME: "production" });
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain("Orden fallida");
    }
    for (const id of [A, B]) expect(await lastMigration(id)).toMatch(/^0105_/);
  }, 300_000);

  it("sin copia posible no se migra", async () => {
    const r = job(["migrate-tenants", "--only", A, "--apply"], { BACKUP_STORAGE: "" });
    expect(r.code, r.out).toBe(1);
    expect(r.json.find((j) => j.tenant === A && j.resultado)).toMatchObject({ resultado: "failed" });
    expect(await lastMigration(A)).toMatch(/^0105_/);
  }, 300_000);

  it("migra solo la elegida, con copia restaurada y comprobada antes y esquema verificado después", async () => {
    const r = job(["migrate-tenants", "--only", A, "--apply"]);
    expect(r.code, r.out).toBe(0);
    const res = r.json.find((j) => j.tenant === A && j.resultado)!;
    expect(res).toMatchObject({ resultado: "migrated" });
    copyId = res.copiaPrevia;
    expect(copyId).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{8}$/);
    expect(await lastMigration(B)).toMatch(/^0105_/);
    expect(job(["verify-tenant-schema", "--only", A]).code).toBe(0);
    const b = job(["verify-tenant-schema", "--only", B]);
    expect(b.code).toBe(1);
    expect(b.json[0].problems.join()).toContain("0106_");
    // No queda ninguna base desechable de la comprobación
    const [left] = await admin.query<mysql.RowDataPacket[]>("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'es\\_vfy\\_%'");
    expect(left).toHaveLength(0);
  }, 600_000);

  it("la verificación detecta un esquema incompleto y una regla de cobros antigua", async () => {
    const dsn = (await svc.getActiveDsn(B))!;
    const dir = path.join(ROOT, "db/migrations");
    const before = await verifyTenantSchema(dsn, dir);
    expect(before.ok).toBe(false);
    expect(before.problems.join("\n")).toContain("contribution_subscription");
    expect(before.problems.join("\n")).toContain("falta la tabla knowledge_suggestions");
  }, 120_000);

  it("la retención más agresiva no toca la copia previa", async () => {
    expect(job(["run", "--only", A, "--no-platform"]).code).toBe(0);
    expect(job(["run", "--only", A, "--no-platform"]).code).toBe(0);
    const ret = job(["retention", "--apply"], { BACKUP_KEEP_DAILY: "0", BACKUP_KEEP_WEEKLY: "0", BACKUP_KEEP_MONTHLY: "0" });
    expect(ret.code, ret.out).toBe(0);
    expect(ret.out).toMatch(/"deleted": 1/);
    const list = job(["pre-migration-copies", A]);
    expect(list.json[0].copias).toEqual([{ copyId, verified: true }]);
  }, 600_000);

  it("restaura la copia en una base nueva sin tocar la actual y dice qué se perdería", async () => {
    await addCheckout(A, "cs_cobrado_despues");
    const live = (await svc.getActiveDsn(A))!;
    const r = job(["restore-tenant", A, "--pre-migration", copyId, "--apply"]);
    expect(r.code, r.out).toBe(0);
    const rep = r.json.find((j) => j.database)!;
    restored.push(rep.database);
    expect(rep).toMatchObject({ switched: false, verification: { ok: true, problems: [] }, isolation: { ok: true, events: 0, routines: 0, otherGrants: 0, tenantsChecked: 2 } });
    // Verificación profunda sobre el esquema real del programa, con las consultas que hace
    const checks = rep.verification.checks;
    expect(checks.tables).toBeGreaterThan(100);
    expect(checks.queries).toBeGreaterThan(100);
    expect(checks.foreignKeys).toBeGreaterThan(0);
    expect(checks.triggers).toBeGreaterThan(0);
    expect(checks.checks).toBeGreaterThan(0);
    console.log("CHECKS", JSON.stringify(checks), JSON.stringify(rep.metrics));
    expect(rep.metrics.copyDumpMs).toBeGreaterThan(0);
    expect(rep.metrics.restoreMs).toBeGreaterThan(0);
    expect(rep.metrics.restoredDatabaseBytes).toBeGreaterThan(0);
    const side = withDb(URL_!, rep.database);
    expect(await checkouts(side)).toEqual(["cs_antes_de_la_copia"]);
    expect(String((await query(side, "SELECT MAX(id) m FROM __elephant_migrations"))[0].m)).toMatch(/^0105_/);
    const loss = r.json.find((j) => j.seperderiaAlConmutar)!.seperderiaAlConmutar;
    expect(loss.tables.find((t: any) => t.table === "payment_checkouts")).toMatchObject({ added: 1, critical: true });
    expect(await svc.getActiveDsn(A)).toBe(live);
    expect(await checkouts(live)).toEqual(["cs_antes_de_la_copia", "cs_cobrado_despues"]);
  }, 600_000);

  it("no conmuta sin aceptar la pérdida exacta; aceptada, la base anterior conserva el cobro", async () => {
    const live = (await svc.getActiveDsn(A))!;
    const refused = job(["restore-tenant", A, "--pre-migration", copyId, "--apply", "--switch"]);
    expect(refused.code).toBe(1);
    const needed = /--accept-loss (\d+)/.exec(refused.out)![1];
    restored.push(/Base restaurada conservada: (\w+)/.exec(refused.out)![1]);
    expect(await svc.getActiveDsn(A)).toBe(live);

    await new Promise((r) => setTimeout(r, 1100)); // el nombre de la base restaurada lleva el segundo
    const ok = job(["restore-tenant", A, "--pre-migration", copyId, "--apply", "--switch", "--accept-loss", needed]);
    expect(ok.code, ok.out).toBe(0);
    const rep = ok.json.find((j) => j.database)!;
    restored.push(rep.database);
    expect(rep.switched).toBe(true);
    const now = (await svc.getActiveDsn(A))!;
    expect(now).not.toBe(live);
    expect(await checkouts(now)).toEqual(["cs_antes_de_la_copia"]);
    expect(await checkouts(withDb(URL_!, databaseNameFor(A)))).toContain("cs_cobrado_despues");
  }, 900_000);
});
