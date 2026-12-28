/**
 * Flujo individual de la 0119 (`backup-job payment-recovery`) y del interruptor por empresa: guardas sin base de datos
 * (siempre) y órdenes reales contra MySQL aislado (opt-in, REGISTRY_TEST_DATABASE_URL).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { MysqlTenantRegistryStore } from "./_core/tenantRegistry/mysqlStore";
import { TenantRegistryService, type Actor } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { migrateRegistry } from "./_core/tenantRegistry/migrate";
import { ProvisioningService } from "./_core/provisioning/service";
import { MysqlProvisioningStore, MysqlSchemaApplier, MysqlTenantSeeder, databaseNameFor, userNameFor } from "./_core/provisioning/mysqlAdapters";
import { DatabaseServers, MultiServerDatabaseProvisioner, registryServerUsage } from "./_core/provisioning/servers";
import { EntitlementAdmin } from "./_core/modules/mysqlEntitlements";
import { QuotaAdmin } from "./_core/erm/mysqlQuotas";
import { PaymentRecoveryRefused, requireEnvironment, requireTenantId, verifyTargetIdentity, type PaymentRecoveryDeps } from "./_core/ops/paymentRecoveryOps";
import { runRecoverySweep } from "./paymentRecovery/sweepJob";
import { restoredUserFor } from "./_core/ops/backupRestore";
import { DRILL_WAITS_FOR_END, PAYMENT_RECOVERY_VAR, isAllowedDrill, paymentRecoveryPlan } from "../scripts/deploy/esRailwayLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ROOT = path.resolve(__dirname, "..");
const DIR = path.join(ROOT, "db/migrations");
const ID = "0119_payment_recovery";
const TABLES = ["payment_notifications", "post_payment_effects"];
const OP: Actor = { type: "operator", id: "test" };
const BJ = "node dist-cp/backup-job.js payment-recovery";

describe("0119 por empresa: guardas (sin base de datos)", () => {
  it("escribir en live y, en production, solo big-elephant; entornos sin declarar o que no coinciden, rechazados", () => {
    expect(requireEnvironment("production", "production", { writes: true, tenantId: "big-elephant" })).toBe("production");
    for (const tenantId of ["quantum", "big-elephant-2", "*", ""])
      expect(() => requireEnvironment("production", "production", { writes: true, tenantId }), tenantId).toThrow(/solo se aplica y se activa en big-elephant/);
    expect(requireEnvironment("live", "live", { writes: true })).toBe("live");
    expect(requireEnvironment("production", "production", { writes: false })).toBe("production");
    expect(() => requireEnvironment("production", "production", { writes: true })).toThrow(/solo se aplica y se activa en big-elephant/);
    for (const [a, b] of [[undefined, "live"], ["live", undefined], ["live", "production"], ["production", "live"], ["otro", "otro"]] as const)
      expect(() => requireEnvironment(a, b, { writes: false }), `${a}/${b}`).toThrow(PaymentRecoveryRefused);
    for (const bad of [undefined, "", "*", "a1,b1", "A1", "--apply"]) expect(() => requireTenantId(bad), String(bad)).toThrow(PaymentRecoveryRefused);
  });

  it("la lista del drill admite UNA empresa y en production solo escribe en big-elephant", () => {
    const actor = "--actor gh:123:jorge";
    for (const c of [
      `${BJ} copia big-elephant --entorno production ${actor}`,
      `${BJ} aplicar big-elephant --entorno production ${actor}`,
      `${BJ} comprobar big-elephant --entorno production`,
      `${BJ} anotar big-elephant activada --entorno production ${actor}`,
      `${BJ} simular piloto --entorno live`,
      `${BJ} simular piloto --entorno production`,
      `${BJ} estado piloto --entorno production`,
      `${BJ} comprobar piloto --entorno live`,
      `${BJ} copia piloto --entorno live ${actor}`,
      `${BJ} aplicar piloto --entorno live ${actor}`,
      `${BJ} anotar piloto activada --entorno live ${actor}`,
      `${BJ} anotar piloto desactivada --entorno production ${actor}`,
    ]) {
      expect(isAllowedDrill(c), c).toBe(true);
      expect(DRILL_WAITS_FOR_END.test(c), c).toBe(true);
    }
    for (const c of [
      `${BJ} aplicar big-elephant-2 --entorno production ${actor}`,
      `${BJ} aplicar big-elephant,quantum --entorno production ${actor}`,
      `${BJ} aplicar piloto --entorno production ${actor}`,
      `${BJ} comprobar piloto --entorno production`,
      `${BJ} copia piloto --entorno production ${actor}`,
      `${BJ} copia a1,b1 --entorno live ${actor}`,
      `${BJ} anotar piloto activada --entorno production ${actor}`,
      `${BJ} aplicar a1,b1 --entorno live ${actor}`,
      `${BJ} aplicar * --entorno live ${actor}`,
      `${BJ} aplicar --entorno live ${actor}`,
      `${BJ} aplicar piloto --entorno live`,
      "node dist-cp/backup-job.js migrate-tenants --include-held 0119_payment_recovery --only piloto --apply",
    ])
      expect(isAllowedDrill(c), c).toBe(false);
  });

  it("interruptor: uno cada vez, conserva a los demás, nunca «*», en production solo activa big-elephant", () => {
    expect(PAYMENT_RECOVERY_VAR).toBe("PAYMENT_RECOVERY_TENANTS");
    const on = (current: string, tenant: string, env = "live") => paymentRecoveryPlan(env, current, { action: "activar", tenant });
    const off = (current: string, tenant: string, env = "live") => paymentRecoveryPlan(env, current, { action: "desactivar", tenant });
    expect(on("", "big-elephant")).toEqual({ problems: [], value: "big-elephant", change: true });
    expect(on("otra", "big-elephant")).toEqual({ problems: [], value: "otra,big-elephant", change: true });
    expect(on("big-elephant", "big-elephant").change).toBe(false);
    expect(off("otra,big-elephant,mas", "big-elephant")).toEqual({ problems: [], value: "otra,mas", change: true });
    expect(off("big-elephant", "big-elephant").value).toBe("");
    expect(off("otra", "big-elephant").change).toBe(false);
    for (const t of ["*", "a1,b1", ""]) expect(on("", t).problems, t).not.toEqual([]);
    expect(on("*", "big-elephant").problems.join()).toContain("*");
    expect(off("*", "big-elephant").problems.join()).toContain("*");
    expect(on("", "big-elephant", "production")).toEqual({ problems: [], value: "big-elephant", change: true });
    for (const t of ["quantum", "big-elephant-2"]) expect(on("big-elephant", t, "production").problems.join(), t).toContain("production");
  });

  it("el flujo rechaza aplicar y activar fuera de live (salvo el piloto) y comprueba el esquema antes de activar", () => {
    const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/deploy-elephant-source.yml"), "utf8");
    expect(wf).toContain('recuperacion-copia-ensayo|recuperacion-migracion-aplicar|recuperacion-activar) if [ "${ES_ENV}" != "live" ] && ! { [ "${ES_ENV}" = "production" ] && [ "${ES_ONLY}" = "big-elephant" ]; }');
    expect(wf).toContain('recuperacion-copia-ensayo) image; drill "copia ${ES_ONLY} --entorno ${ES_ENV} ${ACTOR}"');
    expect(wf).toContain('image; drill "comprobar ${ES_ONLY} --entorno ${ES_ENV}"; flag activar');
    expect(wf).not.toContain("include-held");
  });
});

describe.skipIf(!URL_)("0119 por empresa: órdenes reales contra MySQL", () => {
  const run = crypto.randomBytes(3).toString("hex");
  const A = `rec-a-${run}`;
  const B = `rec-b-${run}`;
  const REG = `recreg_${run}`;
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
  const present = async (t = A) => (await query(t, "SHOW TABLES")).map((r) => String(Object.values(r)[0])).filter((n) => TABLES.includes(n)).sort();
  const job = (args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "server/controlPlane/backupJob.ts", ...args], { cwd: ROOT, env: { ...env, ...extra }, encoding: "utf8", timeout: 240_000 });
    return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
  };
  const rec = (action: string, tenant = A, environment = "live", extra: NodeJS.ProcessEnv = {}) =>
    job(["payment-recovery", action, tenant, "--entorno", environment, "--actor", "gh:1:prueba"], extra);
  const copies = () => {
    const dir = path.join(work, "store", "pre-migration", A);
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".verified.json")).length : 0;
  };
  const events = async (t = A) => (await store.listEvents(t, 500)).map((e) => e.action).filter((a) => a.startsWith("payment_recovery."));
  const reset = async () => {
    for (const t of TABLES) await query(A, `DROP TABLE IF EXISTS \`${t}\``);
    await query(A, `DELETE FROM __elephant_migrations WHERE id = '${ID}'`);
  };
  const statements = () => fs.readFileSync(path.join(DIR, `${ID}.sql`), "utf8").split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 3 });
    work = fs.mkdtempSync(path.join(os.tmpdir(), "es-rec-"));
    await admin.query(`CREATE DATABASE \`${REG}\``);
    regPool = mysql.createPool({ uri: withDb(REG), connectionLimit: 4, multipleStatements: true });
    await migrateRegistry(regPool, path.join(ROOT, "db/registry"), { dryRun: false });
    store = new MysqlTenantRegistryStore(regPool);
    svc = new TenantRegistryService(store, () => keyringFromEnv({ REGISTRY_KEYS: registryKeys, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv));
    const u = new URL(URL_!);
    const serverList = [{ alias: "srv", host: u.hostname, port: Number(u.port || 3306), adminUrlEnv: "REC_ADMIN" }];
    servers = new DatabaseServers({ servers: serverList, placement: "least_used" }, { REC_ADMIN: URL_! } as NodeJS.ProcessEnv);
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
      REC_ADMIN: URL_!,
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

  it("simulación y estado no escriben; comprobar bloquea la activación sin esquema", async () => {
    const sim = rec("simular");
    expect(sim.code, sim.out).toBe(0);
    expect(sim.out).toContain('"estado":"pendiente"');
    expect(sim.out).toContain(`"aplicaria":["${ID}"]`);
    expect(rec("estado").code).toBe(0);
    const check = rec("comprobar");
    expect(check.code, check.out).toBe(1);
    expect(check.out).toContain("no se puede activar");
    expect(await present()).toEqual([]);
    expect(copies()).toBe(0);
    expect(await events()).toEqual([]);
  }, 600_000);

  it("production: solo lectura; aplicar, comprobar y migrate-tenants --include-held --apply se rechazan", async () => {
    const PROD = { RAILWAY_ENVIRONMENT_NAME: "production" };
    for (const action of ["simular", "estado"]) {
      const r = rec(action, A, "production", PROD);
      expect(r.code, r.out).toBe(0);
    }
    for (const r of [rec("aplicar", A, "production", PROD), rec("comprobar", A, "production", PROD), rec("aplicar", A, "live", PROD), rec("aplicar", A, "production")]) expect(r.code, r.out).toBe(1);
    const bulk = job(["migrate-tenants", "--include-held", ID, "--only", A, "--apply"], PROD);
    expect(bulk.code, bulk.out).toBe(1);
    expect(await present()).toEqual([]);
    expect(copies()).toBe(0);
  }, 600_000);

  it("con otra ejecución en curso no hace nada", async () => {
    const c = await mysql.createConnection({ uri: withDb(REG) });
    try {
      await c.query("SELECT GET_LOCK('es_payment_recovery_migration', 0)");
      const r = rec("aplicar");
      expect(r.code, r.out).toBe(1);
      expect(r.out).toContain("en curso");
      expect(await present()).toEqual([]);
    } finally {
      await c.end();
    }
  }, 600_000);

  it("la base registrada tiene que ser la de la empresa", async () => {
    const deps = (dsnOf: (id: string) => string): PaymentRecoveryDeps => ({
      reader: store,
      registry: { getActiveDsn: async (id) => dsnOf(id), recordEvent: async () => undefined },
      migrationsDir: DIR,
      schema: undefined as never,
      adminUrl: () => URL_!,
    });
    await expect(verifyTargetIdentity(deps((id) => dsns[id]), A)).resolves.toMatchObject({ database: databaseNameFor(A), serverAlias: "srv" });
    await expect(verifyTargetIdentity(deps(() => dsns[B]), A)).rejects.toThrow(/no corresponde/);
    await expect(verifyTargetIdentity(deps(() => dsns[A]), A)).rejects.toThrow(/otra empresa/);
  }, 120_000);

  it("aplica a una empresa con copia comprobada, es idempotente y deja historial; la otra no se toca", async () => {
    const r = rec("aplicar");
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('"resultado":"aplicada"');
    expect(await present()).toEqual(TABLES);
    expect(await present(B)).toEqual([]);
    expect(copies()).toBe(1);
    const again = rec("aplicar");
    expect(again.code, again.out).toBe(0);
    expect(again.out).toContain('"resultado":"ya_aplicada"');
    expect(copies()).toBe(1);
    expect((await events()).sort()).toEqual(["payment_recovery.migration_applied", "payment_recovery.migration_noop", "payment_recovery.migration_started"]);
    expect(await events(B)).toEqual([]);
    const check = rec("comprobar");
    expect(check.code, check.out).toBe(0);
    expect(rec("anotar", A).code).toBe(1); // anotar exige activada|desactivada
    const note = job(["payment-recovery", "anotar", A, "activada", "--entorno", "live", "--actor", "gh:1:prueba"]);
    expect(note.code, note.out).toBe(0);
    expect(await events()).toContain("payment_recovery.enabled");
  }, 600_000);

  it("se detiene ante inconsistencias y el barrido no procesa un esquema incompleto", async () => {
    await query(A, "DROP TABLE post_payment_effects");
    for (const action of ["simular", "aplicar", "comprobar"]) {
      const r = rec(action);
      expect(r.code, `${action} ${r.out}`).toBe(1);
      expect(r.out).toContain("post_payment_effects");
    }
    expect(await present()).toEqual(["payment_notifications"]);
    const pool = mysql.createPool({ uri: dsns[A], connectionLimit: 1 });
    process.env.PAYMENT_RECOVERY_TENANTS = "*";
    try {
      const db = drizzle(pool);
      expect((await runRecoverySweep({ processor: {} as never, db: () => db })).skipped).toBe("sin_tablas");
    } finally {
      delete process.env.PAYMENT_RECOVERY_TENANTS;
      await pool.end();
    }

    // Tabla ajena con el mismo nombre, sin historial
    await reset();
    await query(A, "CREATE TABLE payment_notifications (id INT PRIMARY KEY)");
    const foreign = rec("aplicar");
    expect(foreign.code, foreign.out).toBe(1);
    expect(foreign.out).toContain("falta la columna");

    // Dependencia sin constar
    await reset();
    const [dep] = await query(A, "SELECT * FROM __elephant_migrations WHERE id LIKE '0118%'");
    await query(A, "DELETE FROM __elephant_migrations WHERE id LIKE '0118%'");
    const missing = rec("aplicar");
    expect(missing.code, missing.out).toBe(1);
    expect(missing.out).toContain("dependencia sin aplicar: 0118");
    expect(await present()).toEqual([]);
    await query(A, `INSERT INTO __elephant_migrations (id, checksum) VALUES ('${dep.id}', '${dep.checksum}')`);
  }, 900_000);

  it("una aplicación cortada (primera tabla, idéntica y vacía) se completa", async () => {
    await reset();
    await query(A, statements()[0]);
    const r = rec("aplicar");
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('"resultado":"aplicada"');
    expect(await present()).toEqual(TABLES);
  }, 600_000);

  it("ensayo de copia: restaura en una base NUEVA verificada y aislada, la conserva y no migra ni conmuta", async () => {
    const refused = rec("copia", A, "production", { RAILWAY_ENVIRONMENT_NAME: "production" });
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("production");
    const before = dsns[A];
    const presentBefore = await present();
    const res = rec("copia");
    expect(res.code, res.out).toBe(0);
    const report = res.out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).find((j) => j.accion === "copia");
    expect(report.resultado).toBe("copia_y_restauracion_verificadas");
    expect(report.restauracion.switched).toBe(false);
    expect(report.restauracion.verification.ok).toBe(true);
    expect(report.restauracion.verification.checks).toBeTruthy();
    expect(report.restauracion.isolation.ok).toBe(true);
    expect(report.restauracion.metrics.copyBytes).toBeGreaterThan(0);
    expect(report.tiemposMs.total).toBeGreaterThan(0);
    expect(report.baseRestaurada).toMatch(new RegExp(`^${databaseNameFor(A)}_r\\d{14}$`));
    const [kept] = await admin.query<mysql.RowDataPacket[]>("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [report.baseRestaurada]);
    expect(kept).toHaveLength(1);
    expect(await svc.getActiveDsn(A)).toBe(before);
    expect(await present()).toEqual(presentBefore);
    expect(await events()).toEqual(expect.arrayContaining(["payment_recovery.copy_rehearsal_started", "payment_recovery.copy_rehearsal_verified"]));
    await admin.query("DROP USER IF EXISTS ?@'%'", [restoredUserFor(report.baseRestaurada)]);
  }, 600_000);
});
