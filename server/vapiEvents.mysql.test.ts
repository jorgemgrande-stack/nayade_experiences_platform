/**
 * Concurrencia de los avisos de Vapi sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): el reclamo de eventos es un
 * INSERT IGNORE sobre una clave única; con muchas entregas simultáneas solo una debe ganar (consumo medido una vez), también
 * entre empresas distintas (cada una con su base) y tras liberar el reclamo. Base temporal sintética, sin datos reales.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { claimEndOfCallMetering } from "./vapiEvents";
import { claimWebhookEvent, releaseWebhookClaim, webhookClaimKey } from "./webhookClaim";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const run = crypto.randomBytes(3).toString("hex");
const DBS = { a: `vapiev_a_${run}`, b: `vapiev_b_${run}` };
const eoc = (id: string) => ({ message: { type: "end-of-call-report", call: { id } } });

describe.skipIf(!URL_)("Vapi: idempotencia y concurrencia (MySQL real, sintético)", () => {
  let admin: mysql.Connection;
  const pools: Record<"a" | "b", mysql.Pool> = {} as any;
  const urlOf = (db: string) => { const u = new URL(URL_!); u.pathname = `/${db}`; return u.toString(); };

  beforeAll(async () => {
    admin = await mysql.createConnection(URL_!);
    for (const [k, db] of Object.entries(DBS)) {
      await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`);
      const c = await mysql.createConnection(urlOf(db));
      try {
        await c.query("CREATE TABLE site_settings (id INT AUTO_INCREMENT PRIMARY KEY, `key` VARCHAR(128) NOT NULL UNIQUE, `value` TEXT, `type` ENUM('text','json','image','boolean') NOT NULL DEFAULT 'text', updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)");
      } finally { await c.end(); }
      pools[k as "a" | "b"] = mysql.createPool({ uri: urlOf(db), connectionLimit: 20 });
    }
  });
  afterAll(async () => {
    for (const p of Object.values(pools)) await p?.end();
    for (const db of Object.values(DBS)) await admin?.query(`DROP DATABASE IF EXISTS \`${db}\``);
    await admin?.end();
  });

  it("50 entregas simultáneas del mismo informe final: el consumo se mide una sola vez", async () => {
    const r = await Promise.all(Array.from({ length: 50 }, () => claimEndOfCallMetering(pools.a as any, eoc("call-1"))));
    expect(r.filter(Boolean)).toHaveLength(1);
  });
  it("llamadas simultáneas distintas: cada una gana una vez", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => `multi-${i}`);
    const r = await Promise.all(ids.flatMap((id) => [claimEndOfCallMetering(pools.a as any, eoc(id)), claimEndOfCallMetering(pools.a as any, eoc(id)), claimEndOfCallMetering(pools.a as any, eoc(id))]));
    expect(r.filter(Boolean)).toHaveLength(10);
  });
  it("la misma llamada en dos empresas no se bloquea entre ellas (aislamiento)", async () => {
    const [a, b] = await Promise.all([claimEndOfCallMetering(pools.a as any, eoc("same-id")), claimEndOfCallMetering(pools.b as any, eoc("same-id"))]);
    expect([a, b]).toEqual([true, true]);
  });
  it("liberado el reclamo tras un fallo, el reintento legítimo procesa una sola vez", async () => {
    const key = webhookClaimKey("vapi-eoc", "retry-1");
    expect(await claimWebhookEvent(pools.a as any, key)).toBe(true);
    await releaseWebhookClaim(pools.a as any, key);
    const r = await Promise.all(Array.from({ length: 10 }, () => claimWebhookEvent(pools.a as any, key)));
    expect(r.filter(Boolean)).toHaveLength(1);
  });
});
