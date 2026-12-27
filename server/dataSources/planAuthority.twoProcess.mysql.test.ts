/**
 * D2 en QA aislada: DOS PROCESOS REALES (réplicas) contra la misma MySQL (opt-in, REGISTRY_TEST_DATABASE_URL).
 * Autoridad = catálogo publicado persistente; la caché de cada proceso es solo caché. Retirar una tarifa o cambiar el importe
 * en la base invalida la contratación en AMBOS procesos sin reiniciarlos, y un proceso nuevo (reinicio) ve lo mismo.
 * Sin Stripe, sin cobros, sin tocar el servicio de pagos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import readline from "node:readline";
import mysql from "mysql2/promise";
import { MysqlWebStore } from "../web/store";
import { WebAdminService } from "../web/service";
import { seedElephantSource } from "../catalog/seed";
import { PRODUCTS } from "../catalog/elephantSourceV1";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DIR = path.resolve(__dirname, "../../db/crm/migrations");
const DB = "plan_authority_twoproc_test";
const ROOT = path.resolve(__dirname, "../..");
const WORKER = path.resolve(__dirname, "planAuthorityWorker.ts");

class Replica {
  private p: ChildProcessWithoutNullStreams;
  private waiters = new Map<number, (v: Record<string, unknown>) => void>();
  private seq = 0;
  pid = 0;
  ready: Promise<void>;
  constructor(dbUrl: string) {
    this.p = spawn(process.execPath, ["--import", "tsx", WORKER], { cwd: ROOT, env: { ...process.env, PLAN_AUTH_DB_URL: dbUrl } });
    const rl = readline.createInterface({ input: this.p.stdout });
    let ok!: () => void;
    this.ready = new Promise((r) => (ok = r));
    rl.on("line", (l) => {
      let m: Record<string, unknown>;
      try { m = JSON.parse(l); } catch { return; }
      if (m.ready) { this.pid = m.pid as number; ok(); return; }
      this.waiters.get(m.id as number)?.(m);
    });
  }
  ask(cmd: Record<string, unknown>): Promise<Record<string, any>> {
    const id = ++this.seq;
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("sin respuesta de la réplica")), 60_000);
      this.waiters.set(id, (m) => { clearTimeout(t); res(m); });
      this.p.stdin.write(JSON.stringify({ id, ...cmd }) + "\n");
    });
  }
  async stop() { this.p.stdin.write(JSON.stringify({ id: 0, op: "exit" }) + "\n"); await new Promise((r) => setTimeout(r, 500)); this.p.kill(); }
}

describe.skipIf(!URL_)("D2 — autoridad persistente con dos procesos reales y MySQL", () => {
  let admin: mysql.Pool, pool: mysql.Pool, svc: WebAdminService, dbUrl: string;
  const replicas: Replica[] = [];
  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!); u.pathname = `/${DB}`; dbUrl = u.toString();
    pool = mysql.createPool({ uri: dbUrl, connectionLimit: 6 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    const { migrations, errors } = loadMigrations(DIR);
    if (errors.length) throw new Error(errors.join("; "));
    for (const m of migrations) for (const s of splitStatements(m.up)) await pool.query(s);
    const store = new MysqlWebStore(pool);
    svc = new WebAdminService({ store, refs: { moduleIds: [], planIds: () => null } });
    // Solo planes, con estado «available» (la semilla los deja «bajo solicitud»: aquí se prueba el camino contratable)
    const plans = PRODUCTS.filter((p) => p.family === "core_plan").map((p) => ({ ...p, draft: { ...p.draft, technicalStatus: "available" as const, catalog: { ...p.draft.catalog, commercialStatus: "available" as const } } }));
    const r = await seedElephantSource(svc, store, { products: plans });
    expect(r.conflicts).toEqual([]);
  }, 120_000);
  afterAll(async () => {
    for (const r of replicas) await r.stop().catch(() => {});
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });
  const spawnReplica = async () => { const r = new Replica(dbUrl); replicas.push(r); await r.ready; return r; };

  it("dos procesos distintos contratan con la misma tarifa publicada", async () => {
    const [a, b] = [await spawnReplica(), await spawnReplica()];
    expect(a.pid).not.toBe(b.pid);
    const [ta, tb] = await Promise.all([a.ask({ op: "tariff", plan: "essential", kind: "monthly" }), b.ask({ op: "tariff", plan: "essential", kind: "monthly" })]);
    expect(ta).toMatchObject({ ok: true, amountCents: 2900 });
    expect(tb).toMatchObject({ ok: true, amountCents: 2900, version: ta.version });
  }, 120_000);

  it("retirar la tarifa anual en la base la invalida en ambos procesos sin reiniciarlos, aunque su caché tolerante siga con la versión anterior", async () => {
    const [a, b] = replicas;
    const before = (await a.ask({ op: "read" })).version;
    expect((await b.ask({ op: "read" })).version).toBe(before);
    const prices = await new MysqlWebStore(pool).listPrices();
    const entries = await new MysqlWebStore(pool).listEntries({ kind: "product" });
    const ess = entries.find((e) => e.key === "essential")!;
    const yearly = prices.find((p) => p.entryId === ess.id && p.kind === "yearly" && p.status === "approved")!;
    await svc.retirePrice(yearly.id, "qa:d2");
    for (const r of [a, b]) {
      expect((await r.ask({ op: "read" })).version).toBe(before); // caché tolerante: aún la anterior
      const t = await r.ask({ op: "tariff", plan: "essential", kind: "yearly" });
      expect(t).toMatchObject({ ok: false });
      expect(["retired", "price_missing"]).toContain(t.code);
      expect(await r.ask({ op: "tariff", plan: "essential", kind: "monthly" })).toMatchObject({ ok: true, amountCents: 2900 });
    }
  }, 120_000);

  it("el reinicio de un proceso no cambia la autoridad: el nuevo ve la misma versión que el que sigue vivo", async () => {
    const [a, b] = replicas;
    await b.stop();
    const c = await spawnReplica();
    const [va, vc] = await Promise.all([a.ask({ op: "tariff", plan: "business", kind: "monthly" }), c.ask({ op: "tariff", plan: "business", kind: "monthly" })]);
    expect(va).toMatchObject({ ok: true });
    expect(vc.version).toBe(va.version);
    expect(vc.amountCents).toBe(va.amountCents);
  }, 120_000);

  it("quien vio una versión anterior debe reconfirmar en cualquier proceso", async () => {
    const [a, , c] = replicas;
    for (const r of [a, c]) expect(await r.ask({ op: "tariff", plan: "business", kind: "monthly", seen: "version-vieja" })).toMatchObject({ ok: false, code: "stale_version" });
  }, 120_000);
});
