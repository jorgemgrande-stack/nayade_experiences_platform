/**
 * Recuperación de pagos, parte 1 (migración 0119 retenida, almacén de avisos y libro de efectos) contra MySQL real.
 * Datos sintéticos. La parte con base de datos es opt-in (REGISTRY_TEST_DATABASE_URL).
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MysqlSchemaApplier } from "./_core/provisioning/mysqlAdapters";
import { tenantMigrations } from "./controlPlane/schemaVersions";
import { loadMigrations, splitStatements, validateMigrations } from "../scripts/db/migrationLib";
import { paymentRecoveryConfigured, paymentRecoveryEnabled, MAX_ATTEMPTS, LEASE_MS } from "./paymentRecovery/common";
import { notificationStore, type NewNotification } from "./paymentRecovery/notificationStore";
import { enqueueEffects, listEffectIncidents, runDueEffects, EffectNotAttempted, type EffectHandlers, type EffectRow } from "./paymentRecovery/effects";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ID = "0119_payment_recovery";
const DIR = path.resolve(__dirname, "../db/migrations");
const BASE = path.resolve(__dirname, "../db/baseline/0000_baseline.sql");

describe("interruptor y retención de la 0119 (sin base de datos)", () => {
  it("apagado por defecto; encendido solo para las empresas nombradas", () => {
    expect(paymentRecoveryEnabled({})).toBe(false);
    expect(paymentRecoveryConfigured({ PAYMENT_RECOVERY_TENANTS: " , " })).toBe(false);
    expect(paymentRecoveryEnabled({ PAYMENT_RECOVERY_TENANTS: "otra" })).toBe(false);
    expect(paymentRecoveryEnabled({ PAYMENT_RECOVERY_TENANTS: "*" })).toBe(true);
  });

  it("la 0119 es válida, está marcada como retenida y no cuenta como esquema esperado", () => {
    const { migrations, errors } = loadMigrations(DIR);
    expect(errors).toEqual([]);
    expect(validateMigrations(migrations)).toEqual([]);
    // Lista exacta: retener otra migración es una decisión que debe constar aquí (0121, uso del conocimiento)
    expect(migrations.filter((m) => m.held).map((m) => m.id)).toEqual([ID, "0121_knowledge_usage"]);
    expect(tenantMigrations(DIR)).not.toContain(ID);
  });
});

describe.skipIf(!URL_)("recuperación de pagos: almacenes contra MySQL real", () => {
  const stamp = Date.now().toString(36);
  const names = [`pay_a_${stamp}`, `pay_b_${stamp}`];
  const dsn: string[] = [];
  const pools: mysql.Pool[] = [];
  const dbs: ReturnType<typeof drizzle>[] = [];
  const url = (db: string) => {
    const u = new URL(URL_!);
    u.pathname = `/${db}`;
    return u.toString();
  };
  const tables = async (i: number) => ((await pools[i].query("SHOW TABLES LIKE '%payment%'"))[0] as Array<Record<string, string>>).map((r) => Object.values(r)[0]);
  const rows = async (q: string, i = 0) => (await pools[i].query(q))[0] as Array<Record<string, any>>;

  beforeAll(async () => {
    const root = await mysql.createConnection({ uri: url("") });
    for (const n of names) await root.query(`CREATE DATABASE \`${n}\``);
    await root.end();
    for (const n of names) {
      dsn.push(url(n));
      pools.push(mysql.createPool({ uri: url(n), connectionLimit: 8 }));
      dbs.push(drizzle(pools[pools.length - 1]));
    }
  }, 60_000);
  afterAll(async () => {
    for (const [i, p] of pools.entries()) {
      await p.query(`DROP DATABASE \`${names[i]}\``);
      await p.end();
    }
  });

  it("aprovisionar NO aplica la retenida; pidiéndola expresamente sí, y la vuelta atrás las quita", async () => {
    const normal = new MysqlSchemaApplier({ baselinePath: BASE, migrationsDir: DIR });
    const v = await normal.apply(dsn[0]);
    expect(v.schemaVersion).toBe(tenantMigrations(DIR).at(-1));
    expect(await normal.plan(dsn[0])).toEqual([]);
    expect(await tables(0)).not.toContain("payment_notifications");
    expect(await tables(0)).not.toContain("post_payment_effects");

    const pilot = new MysqlSchemaApplier({ baselinePath: BASE, migrationsDir: DIR, includeHeld: [ID] });
    expect(await pilot.plan(dsn[0])).toEqual([ID]);
    await pilot.apply(dsn[0]);
    expect(await tables(0)).toEqual(expect.arrayContaining(["payment_notifications", "post_payment_effects"]));
    // Un despliegue posterior sobre la empresa piloto no la toca ni falla
    expect(await normal.plan(dsn[0])).toEqual([]);
    await normal.apply(dsn[0]);

    for (const stmt of splitStatements(fs.readFileSync(path.join(DIR, `${ID}.down.sql`), "utf8"))) await pools[0].query(stmt);
    expect(await tables(0)).not.toContain("payment_notifications");
    for (const i of [0, 1]) for (const stmt of splitStatements(fs.readFileSync(path.join(DIR, `${ID}.sql`), "utf8"))) await pools[i].query(stmt);
  }, 600_000);

  describe("con las tablas", () => {
    beforeEach(async () => {
      for (const p of pools) {
        await p.query("DELETE FROM payment_notifications");
        await p.query("DELETE FROM post_payment_effects");
      }
    });

    const store = (i = 0) => notificationStore(() => dbs[i]);
    const notice = (o: Partial<NewNotification> = {}): NewNotification => ({
      provider: "redsys", route: "shop", merchantOrder: "ORD1", fingerprint: "f1".padEnd(64, "0"), operationKey: "o1".padEnd(64, "0"),
      authorized: true, amountCents: 5000, currency: "978", responseCode: "0000", authCode: "A1", payload: "{}", ...o,
    });
    const t0 = 1_800_000_000_000;

    it("avisos idénticos simultáneos: una sola fila; la misma operación con otros bytes tampoco crea otra", async () => {
      const all = await Promise.all(Array.from({ length: 6 }, (_, i) => store().insertClaimed(notice(), `t${i}`, t0)));
      expect(all.filter((r) => r.isNew)).toHaveLength(1);
      expect((await store().insertClaimed(notice({ fingerprint: "f2".padEnd(64, "0") }), "x", t0)).isNew).toBe(false);
      expect(await rows("SELECT duplicates FROM payment_notifications")).toEqual([{ duplicates: 6 }]);
      // Misma referencia en otra empresa: bases separadas
      expect((await store(1).insertClaimed(notice(), "b", t0)).isNew).toBe(true);
      expect(await store(1).dueIds(t0 + LEASE_MS, 10)).toHaveLength(1);
      expect((await rows("SELECT duplicates FROM payment_notifications", 1))[0].duplicates).toBe(0);
    });

    it("reclamo y cercado: mientras dura la reserva nadie la toma; caducada, solo uno, y el relevado ya no escribe", async () => {
      const { id } = await store().insertClaimed(notice(), "vivo", t0);
      expect(await store().dueIds(t0 + 1, 10)).toEqual([]);
      expect(await store().claim(id, "otro", t0 + 1)).toBe(false);
      const later = t0 + LEASE_MS;
      const claims = await Promise.all(["b1", "b2", "b3"].map((t) => store().claim(id, t, later)));
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await store().finish(id, "vivo", "done", later)).toBe(false);
      expect(await store().fail(id, "vivo", 1, new Error("x"), later)).toBeNull();
      expect(await store().renew(id, "vivo", later)).toBe(false);
      expect((await store().get(id))!.status).toBe("processing");
    });

    it("fallos con espera creciente hasta agotar; error guardado sin datos personales", async () => {
      const { id } = await store().insertClaimed(notice(), "t", t0);
      expect(await store().fail(id, "t", 1, new Error("Duplicate entry 'ana@ejemplo.invalid' params: secreto"), t0)).toBe("pending");
      expect((await store().get(id))!.lastError).not.toMatch(/ana@|secreto/);
      expect(await store().dueIds(t0 + 59_000, 10)).toEqual([]);
      expect(await store().dueIds(t0 + 60_000, 10)).toEqual([id]);
      expect(await store().claim(id, "u", t0 + 60_000)).toBe(true);
      expect(await store().fail(id, "u", MAX_ATTEMPTS, new Error("x"), t0 + 60_000)).toBe("failed");
      expect(await store().dueIds(t0 * 2, 10)).toEqual([]);
      expect((await store().listIncidents()).map((r) => r.id)).toEqual([id]);
      expect((await store().listIncidents())[0]).not.toHaveProperty("payload");
    });

    it("protege los cobros autorizados sin cerrar, detecta el segundo cobro y purga el contenido antiguo", async () => {
      const a = await store().insertClaimed(notice(), "t", t0);
      await store().insertClaimed(notice({ merchantOrder: "KO", authorized: false, fingerprint: "k".padEnd(64, "0"), operationKey: "k".padEnd(64, "0") }), "t", t0);
      expect(await store().ordersWithUnsettledAuthorized(["ORD1", "KO", "NADA"])).toEqual(new Set(["ORD1"]));
      const b = await store().insertClaimed(notice({ fingerprint: "f9".padEnd(64, "0"), operationKey: "o9".padEnd(64, "0"), authCode: "A2" }), "t", t0);
      expect(b.isNew).toBe(true);
      expect(await store().hasEarlierAuthorized((await store().get(a.id))!)).toBe(false);
      expect(await store().hasEarlierAuthorized((await store().get(b.id))!)).toBe(true);
      await store().finish(a.id, "t", "done", t0);
      await store().finish(b.id, "t", "review", t0, "segundo cobro");
      expect(await store().purgePayloads(t0 + 89 * 86_400_000)).toBe(0);
      expect(await store().purgePayloads(t0 + 91 * 86_400_000)).toBe(1);
      expect((await store().get(a.id))!.payload).toBeNull();
      expect((await store().get(b.id))!.payload).toBe("{}");
    });

    it("base no disponible: el almacén falla (no finge haber guardado)", async () => {
      const dead = mysql.createPool({ uri: "mysql://root:x@127.0.0.1:1/nada", connectTimeout: 500 });
      await expect(notificationStore(() => drizzle(dead)).insertClaimed(notice(), "t", t0)).rejects.toThrow();
      await dead.end();
    });

    // ── Libro de efectos ──
    let clock = t0;
    const now = () => clock;
    const effect = (key: string, kind = "k", extra: object = {}) => ({ key, kind, subjectType: "reservation", subjectId: 1, ...extra });
    const run = (handlers: EffectHandlers, i = 0, more: object = {}) => runDueEffects({ handlers, db: () => dbs[i], now, ...more });
    const state = async (i = 0) => (await rows("SELECT effect_key k, status, attempts FROM post_payment_effects ORDER BY effect_key", i)).map((r) => `${r.k}:${r.status}:${r.attempts}`);
    const marks = async () => Number((await rows("SELECT COUNT(*) c FROM marks"))[0].c);

    beforeAll(async () => {
      await pools[0].query("CREATE TABLE marks (id INT AUTO_INCREMENT PRIMARY KEY, k VARCHAR(64))");
    });
    beforeEach(async () => {
      clock = t0;
      await pools[0].query("DELETE FROM marks");
    });

    it("anotar es idempotente y va con la transacción del dinero (si se deshace, no queda nada)", async () => {
      await expect(dbs[0].transaction(async (tx) => {
        await enqueueEffects(tx, [effect("a")], t0);
        throw new Error("corte antes de confirmar");
      })).rejects.toThrow();
      expect(await state()).toEqual([]);
      await enqueueEffects(dbs[0], [effect("a"), effect("a")], t0);
      await enqueueEffects(dbs[0], [effect("a")], t0 + 5);
      expect(await state()).toEqual(["a:pending:0"]);
      // Sin manejador para la clase no se toca ni consume intentos
      expect((await run({})).done).toBe(0);
      expect((await run({ otra: { mode: "repeatable", run: async () => {} } })).done).toBe(0);
      expect(await state()).toEqual(["a:pending:0"]);
      expect(await state(1)).toEqual([]);
    });

    it("transaccional: exactamente una vez con dos barridos a la vez y con un corte antes de confirmar", async () => {
      await enqueueEffects(dbs[0], [effect("a"), effect("b")], t0);
      let cut = true;
      const handlers: EffectHandlers = {
        k: {
          mode: "transactional",
          run: async (e: EffectRow, tx) => {
            await tx.execute(sql`INSERT INTO marks (k) VALUES (${e.key})`);
            if (cut && e.key === "a") await tx.execute(sql`KILL CONNECTION_ID()`).then(() => tx.execute(sql`SELECT 1`));
          },
        },
      };
      await run(handlers).catch(() => undefined);
      expect((await rows("SELECT k FROM marks")).map((r) => r.k)).not.toContain("a");
      cut = false;
      clock += LEASE_MS;
      await Promise.all([run(handlers), run(handlers), run(handlers)]);
      expect((await rows("SELECT k FROM marks ORDER BY k")).map((r) => r.k)).toEqual(["a", "b"]);
      expect((await state()).map((s) => s.split(":")[1])).toEqual(["done", "done"]);
      clock += LEASE_MS;
      await run(handlers);
      expect(await marks()).toBe(2);
    });

    it("repetible: un proceso colgado no bloquea para siempre y el relevado ya no escribe", async () => {
      await enqueueEffects(dbs[0], [effect("m")], t0);
      let release!: () => void;
      const stuck = run({ k: { mode: "repeatable", run: () => new Promise<void>((r) => (release = r)) } });
      while (!(await state())[0].includes("running")) await new Promise((r) => setTimeout(r, 10));
      expect((await run({ k: { mode: "repeatable", run: async () => {} } })).done).toBe(0);
      clock += LEASE_MS;
      expect((await run({ k: { mode: "repeatable", run: async () => {} } })).done).toBe(1);
      release();
      expect((await stuck).done).toBe(0);
      expect(await state()).toEqual(["m:done:2"]);
    });

    it("como mucho una vez: cortado o fallido sin saber si salió queda «unknown» y no se repite", async () => {
      await enqueueEffects(dbs[0], [effect("x"), effect("y", "z")], t0);
      let calls = 0;
      const alerts: string[] = [];
      const onPersistentFailure = (e: EffectRow) => alerts.push(`${e.key}:${e.status}`);
      void run({ k: { mode: "at_most_once", run: () => (calls++, new Promise<void>(() => {})) } });
      while (!(await state())[0].includes("running")) await new Promise((r) => setTimeout(r, 10));
      clock += LEASE_MS;
      const handlers: EffectHandlers = {
        k: { mode: "at_most_once", run: async () => void calls++ },
        z: { mode: "at_most_once", run: async () => { throw new Error("tiempo agotado"); } },
      };
      await run(handlers, 0, { onPersistentFailure });
      await run(handlers, 0, { onPersistentFailure });
      expect(calls).toBe(1);
      expect(await state()).toEqual(["x:unknown:1", "y:unknown:1"]);
      expect(alerts.sort()).toEqual(["x:unknown", "y:unknown"]);
      expect((await listEffectIncidents(10, () => dbs[0])).map((e) => e.key).sort()).toEqual(["x", "y"]);
      // Si no llegó a llamar fuera, sí se reintenta
      await enqueueEffects(dbs[0], [effect("w", "z")], clock);
      await run({ z: { mode: "at_most_once", run: async () => { throw new EffectNotAttempted("sin configurar"); } } });
      expect(await state()).toContain("w:pending:1");
    });

    it("reintentos acotados, aviso al persistir y al agotar, fuera de plazo y omitidos", async () => {
      await enqueueEffects(dbs[0], [effect("f"), effect("tarde", "k", { deadlineAt: t0 - 1 }), effect("s", "s")], t0);
      const alerts: string[] = [];
      let calls = 0;
      const handlers: EffectHandlers = {
        k: { mode: "repeatable", run: async () => { calls++; throw new Error("proveedor caído"); } },
        s: { mode: "repeatable", run: async () => ({ skip: "reserva anulada" }) },
      };
      const opts = { onPersistentFailure: (e: EffectRow, why: string) => alerts.push(`${e.key}:${e.status}:${why}`) };
      expect(await run(handlers, 0, opts)).toMatchObject({ failed: 1, skipped: 1, retried: 1 });
      expect(await run(handlers, 0, opts)).toMatchObject({ retried: 0 });
      for (let i = 0; i < 20; i++) {
        clock += 13 * 60 * 60_000;
        await run(handlers, 0, opts);
      }
      expect(calls).toBe(MAX_ATTEMPTS);
      expect(await state()).toEqual([`f:failed:${MAX_ATTEMPTS}`, "s:skipped:1", "tarde:failed:0"]);
      expect(alerts.filter((a) => a.startsWith("f:"))).toHaveLength(2);
      expect(alerts).toContain("tarde:failed:fuera de plazo");
    });

    it("fuera de plazo con más vencidos que la tanda: ninguno se ejecuta, tampoco un corte a medias", async () => {
      await enqueueEffects(dbs[0], Array.from({ length: 7 }, (_, i) => effect(`v${i}`, "k", { deadlineAt: t0 + 1000 })), t0);
      await dbs[0].execute(sql`UPDATE post_payment_effects SET status = 'running', claim_token = 'muerto', next_attempt_at = ${t0} WHERE effect_key = 'v6'`);
      clock = t0 + 2000;
      let calls = 0;
      const handlers: EffectHandlers = { k: { mode: "repeatable", run: async () => void calls++ } };
      for (let i = 0; i < 4; i++) await run(handlers, 0, { limit: 2 });
      expect(calls).toBe(0);
      expect(new Set((await state()).map((s) => s.split(":")[1]))).toEqual(new Set(["failed"]));
    });

    it("ejecución en línea: solo las claves pedidas, y por tandas acotadas", async () => {
      await enqueueEffects(dbs[0], Array.from({ length: 5 }, (_, i) => effect(`n${i}`)), t0);
      const handlers: EffectHandlers = { k: { mode: "repeatable", run: async () => {} } };
      expect((await run(handlers, 0, { keys: ["n3"] })).done).toBe(1);
      expect((await run(handlers, 0, { keys: [] })).done).toBe(0);
      expect((await run(handlers, 0, { limit: 2 })).done).toBe(2);
    });
  });
});
