/**
 * Registro de IA de WhatsApp frente a la migración 0112 (opt-in, REGISTRY_TEST_DATABASE_URL): dos bases aisladas, una con la
 * 0112 aplicada y otra sin ella (esquema 0061). Comprueba que `skipped_knowledge` y `reason` se persisten y se leen con la 0112,
 * que sin ella NUNCA se escribe en la columna antigua (se degrada a un resultado histórico), que los resultados históricos y la
 * lectura siguen funcionando y que no hay duplicados. Solo datos sintéticos; ninguna base de empresa real.
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const dbs = vi.hoisted(() => ({ cur: null as unknown }));
vi.mock("./_core/dbRegistry", async (orig) => ({ ...(await orig<typeof import("./_core/dbRegistry")>()), getTenantDatabase: async () => dbs.cur }));

const MIG = path.resolve(__dirname, "../db/migrations");
const stmts = (file: string) =>
  fs
    .readFileSync(path.join(MIG, file), "utf8")
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
const logDdl = () => stmts("0061_connect_whatsapp_ai.sql").filter((s) => /whatsapp_ai_log/.test(s) && /^CREATE TABLE/i.test(s));

describe.skipIf(!URL_)("whatsapp_ai_log · migración 0112 (MySQL de laboratorio)", () => {
  const names = { wide: `t_wa0112_con_${process.pid}`, old: `t_wa0112_sin_${process.pid}` };
  let admin: mysql.Connection;
  const pools: mysql.Pool[] = [];
  const open = (name: string) => {
    const u = new URL(URL_!);
    u.pathname = `/${name}`;
    const pool = mysql.createPool(u.toString());
    pools.push(pool);
    return pool;
  };

  beforeAll(async () => {
    admin = await mysql.createConnection(URL_!);
    for (const n of Object.values(names)) {
      await admin.query(`DROP DATABASE IF EXISTS \`${n}\``);
      await admin.query(`CREATE DATABASE \`${n}\``);
    }
    for (const [key, n] of Object.entries(names)) {
      const c = await mysql.createConnection({ uri: URL_!, database: n });
      for (const s of logDdl()) await c.query(s);
      if (key === "wide") for (const s of stmts("0112_ai_log_outcome_reason.sql")) await c.query(s);
      await c.end();
    }
  });
  afterAll(async () => {
    await Promise.all(pools.map((p) => p.end()));
    for (const n of Object.values(names)) await admin.query(`DROP DATABASE IF EXISTS \`${n}\``);
    await admin.end();
  });

  const store = async (name: string) => {
    const { TenantDbWhatsappStore } = await import("./whatsappCloud/store");
    dbs.cur = drizzle(open(name));
    return new TenantDbWhatsappStore();
  };
  const base = { conversationId: 1, messageId: null, mode: "suggest" as const, reply: null, actor: null };

  it("con 0112: persiste skipped_knowledge y reason, y los resultados históricos conviven sin duplicados", async () => {
    const s = await store(names.wide);
    await s.addAiLog({ ...base, outcome: "skipped_knowledge", reason: "unconfigured" });
    await s.addAiLog({ ...base, outcome: "skipped_knowledge", reason: "error" });
    await s.addAiLog({ ...base, outcome: "suggested", reply: "Hola" });
    await s.addAiLog({ ...base, outcome: "handoff_ai" });
    const rows = await s.aiLog({ conversationId: 1, limit: 50 });
    expect(rows).toHaveLength(4);
    const k = rows.filter((r) => r.outcome === "skipped_knowledge").map((r) => r.reason).sort();
    expect(k).toEqual(["error", "unconfigured"]);
    expect(rows.filter((r) => r.outcome !== "skipped_knowledge").every((r) => r.reason === null)).toBe(true);
    expect(rows.map((r) => r.outcome).sort()).toEqual(["handoff_ai", "skipped_knowledge", "skipped_knowledge", "suggested"]);
    // El código físico cabe en el VARCHAR(16) original: la migración puede ser solo aditiva (ADD COLUMN reason)
    const c = await mysql.createConnection({ uri: URL_!, database: names.wide });
    const [raw] = (await c.query("SELECT DISTINCT outcome FROM whatsapp_ai_log WHERE reason IS NOT NULL")) as any;
    await c.end();
    expect(raw.map((r: any) => r.outcome)).toEqual(["skip_knowledge"]);
  });

  it("sin 0112: no escribe skipped_knowledge en la columna antigua; degrada a error/discarded y la lectura sigue", async () => {
    const s = await store(names.old);
    await expect(s.addAiLog({ ...base, outcome: "skipped_knowledge", reason: "error" })).resolves.toBeUndefined();
    await expect(s.addAiLog({ ...base, outcome: "skipped_knowledge", reason: "empty" })).resolves.toBeUndefined();
    await s.addAiLog({ ...base, outcome: "suggested", reply: "Hola" });
    const rows = await s.aiLog({ conversationId: 1, limit: 50 });
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.outcome === "skipped_knowledge")).toBe(false);
    expect(rows.map((r) => r.outcome).sort()).toEqual(["discarded", "error", "suggested"]);
    expect(rows.every((r) => r.reason === null)).toBe(true);
    const c = await mysql.createConnection({ uri: URL_!, database: names.old });
    const [cols] = (await c.query(`SHOW COLUMNS FROM whatsapp_ai_log LIKE 'outcome'`)) as any;
    await c.end();
    expect(String(cols[0].Type)).toBe("varchar(16)"); // la columna antigua no se ha tocado
  });

  it("la 0112 aplicada en caliente se detecta al caducar la caché (sin reiniciar)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const n = `t_wa0112_caliente_${process.pid}`;
      await admin.query(`CREATE DATABASE \`${n}\``);
      const c = await mysql.createConnection({ uri: URL_!, database: n });
      for (const x of logDdl()) await c.query(x);
      const s = await store(n);
      await s.addAiLog({ ...base, outcome: "skipped_knowledge", reason: "empty" });
      // Variante solo aditiva (ADD COLUMN reason, sin ensanchar outcome): también basta
      await c.query("ALTER TABLE whatsapp_ai_log ADD COLUMN reason VARCHAR(32) NULL AFTER outcome");
      vi.setSystemTime(Date.now() + 61_000);
      await s.addAiLog({ ...base, outcome: "skipped_knowledge", reason: "empty" });
      const rows = await s.aiLog({ conversationId: 1, limit: 10 });
      expect(rows.map((r) => r.outcome).sort()).toEqual(["discarded", "skipped_knowledge"]);
      await c.end();
      await admin.query(`DROP DATABASE \`${n}\``);
    } finally {
      vi.useRealTimers();
    }
  });
});
