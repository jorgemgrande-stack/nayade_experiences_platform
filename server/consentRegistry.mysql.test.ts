/**
 * CAP-07 sobre MySQL REAL (opt-in: REGISTRY_TEST_DATABASE_URL, base temporal propia): aplica 0105 y su reversión, y prueba el
 * almacén: versionado concurrente, registro, retirada, aislamiento entre empresas, política persistida y «sin instalar».
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { splitStatements } from "../scripts/db/migrationLib";
import { ConsentRegistry } from "./consent/service";
import { ConsentNotInstalled, mysqlConsentStore } from "./consent/store";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = `consent_${crypto.randomBytes(3).toString("hex")}`;
const DIR = path.resolve(__dirname, "../db/migrations");
const SECRET = "t".repeat(40);

describe.skipIf(!URL_)("registro de consentimientos (MySQL real)", () => {
  let admin: mysql.Connection;
  let pool: mysql.Pool;
  let now = 1_800_000_000_000;
  const run = async (file: string) => {
    for (const s of splitStatements(fs.readFileSync(path.join(DIR, file), "utf8"))) await admin.query(s);
  };
  const reg = (tenantId: string) => {
    const db = drizzle(pool);
    return new ConsentRegistry({ store: mysqlConsentStore(async () => db as never), tenantId, now: () => now, secrets: () => [SECRET], baseUrl: () => "https://web.test" });
  };
  const box = (text: string, given = true, purpose: "marketing_email" | "privacy" = "marketing_email") => ({ email: "ana@ejemplo.es", leadId: 7, locale: "es", source: "form:demo:b1", ipHash: null, boxes: [{ purpose, text, given }] });

  beforeAll(async () => {
    admin = await mysql.createConnection({ uri: URL_!, multipleStatements: false });
    await admin.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
    await admin.query(`USE \`${DB}\``);
    await admin.query("CREATE TABLE system_settings (`key` VARCHAR(128) PRIMARY KEY, value TEXT, value_type VARCHAR(16) NULL, category VARCHAR(64) NULL, label VARCHAR(200) NULL, description TEXT NULL, is_sensitive TINYINT(1) DEFAULT 0, is_public TINYINT(1) DEFAULT 0)");
    const u = new URL(URL_!);
    pool = mysql.createPool({ host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: DB });
  });
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS \`${DB}\``);
    await admin?.end();
  });

  it("sin la migración aplicada, el registro avisa «sin instalar» (el formulario sigue funcionando)", async () => {
    await expect(reg("acme").recordSubmission(box("N"))).rejects.toBeInstanceOf(ConsentNotInstalled);
  });

  it("aplica 0105, versiona con concurrencia sin duplicar y conserva las versiones anteriores", async () => {
    await run("0105_consent_registry.sql");
    const a = reg("acme");
    await Promise.all(Array.from({ length: 6 }, () => a.recordSubmission(box("Texto A"))));
    now += 1;
    await a.recordSubmission(box("Texto B"));
    const [texts] = (await admin.query("SELECT version, text FROM consent_texts WHERE tenant_id='acme' ORDER BY version")) as unknown as [Array<{ version: number; text: string }>];
    expect(texts.map((t) => [t.version, t.text])).toEqual([[1, "Texto A"], [2, "Texto B"]]);
    const [[c]] = (await admin.query("SELECT COUNT(*) AS c FROM consent_records WHERE tenant_id='acme'")) as unknown as [[{ c: number }]];
    expect(Number(c.c)).toBe(7);
    const [[ev]] = (await admin.query("SELECT COUNT(*) AS c FROM consent_events WHERE action='given'")) as unknown as [[{ c: number }]];
    expect(Number(ev.c)).toBe(7);
  });

  it("registra dada y no dada, retira por enlace y ficha, es idempotente y deja historial", async () => {
    const a = reg("acme");
    const [no] = await a.recordSubmission({ ...box("Texto C", false), email: "luis@ejemplo.es", leadId: 9 });
    expect(no.given).toBe(false);
    const [ok] = await a.recordSubmission({ ...box("Texto C"), email: "eva@ejemplo.es", leadId: 10 });
    const token = a.withdrawUrl(ok.id).split("/").pop()!;
    now += 5;
    expect(await a.withdrawByToken(token)).toEqual({ ok: true, changed: 1 });
    expect(await a.withdrawByToken(token)).toEqual({ ok: true, changed: 0 });
    const v = await a.viewForLead(10, null);
    expect(v.records[0]).toMatchObject({ given: true, withdrawnChannel: "email_link", withdrawnAt: now });
    expect(v.events.map((e) => e.action)).toEqual(["given", "withdrawn"]);
    await a.recordSubmission({ ...box("Texto C"), email: "eva@ejemplo.es", leadId: 10 });
    expect(await a.withdrawFromFicha(10, "marketing_email", "Marta")).toEqual({ changed: 1, explicitRefusal: false });
    expect((await a.viewForLead(10, null)).current.marketing_email).toBe(false);
  });

  it("casilla sin marcar ≠ oposición expresa: la oposición queda como registro propio, ya retirado, y no se repite", async () => {
    const a = reg("acme");
    await a.recordSubmission({ ...box("Texto C", false), email: "marta@ejemplo.es", leadId: 20 });
    expect((await a.viewForLead(20, null)).status.marketing_email).toBe("not_ticked");
    now += 3;
    expect(await a.withdrawFromFicha(20, "marketing_email", "Marta", "marta@ejemplo.es")).toEqual({ changed: 1, explicitRefusal: true });
    const v = await a.viewForLead(20, null);
    expect(v.status.marketing_email).toBe("refused");
    expect(v.records[0]).toMatchObject({ given: false, withdrawnAt: now, withdrawnChannel: "ficha", source: "oposicion:ficha" });
    expect(await a.withdrawFromFicha(20, "marketing_email", "Marta", "marta@ejemplo.es")).toEqual({ changed: 0, explicitRefusal: false });
    expect(await a.withdrawFromFicha(21, "analytics", "Marta", "sin@registro.es")).toMatchObject({ explicitRefusal: true });
  });

  it("aislamiento entre empresas en la misma base: ni registros, ni textos, ni enlaces, ni política", async () => {
    const a = reg("acme");
    const b = reg("beta");
    expect((await b.viewForLead(7, "ana@ejemplo.es")).records).toHaveLength(0);
    const [r] = await a.recordSubmission(box("Texto D"));
    expect(await b.withdrawByToken(a.withdrawUrl(r.id).split("/").pop()!)).toEqual({ ok: false, changed: 0 });
    await a.setPolicy({ retentionMonths: 18, destinations: { newsletter: true, analytics: false } });
    expect(await a.getPolicy()).toEqual({ retentionMonths: 18, destinations: { newsletter: true, analytics: false } });
    await b.recordSubmission(box("Texto D"));
    const [rows] = (await admin.query("SELECT tenant_id, version FROM consent_texts WHERE text='Texto D' ORDER BY tenant_id")) as unknown as [Array<{ tenant_id: string; version: number }>];
    expect(rows.map((x) => [x.tenant_id, x.version])).toEqual([["acme", 4], ["beta", 1]]);
  });

  it("la reversión borra solo el registro y es repetible; el esquema vuelve a aplicarse", async () => {
    await run("0105_consent_registry.down.sql");
    const [t] = (await admin.query("SHOW TABLES LIKE 'consent_%'")) as unknown as [unknown[]];
    expect(t).toHaveLength(0);
    const [[s]] = (await admin.query("SELECT COUNT(*) AS c FROM system_settings WHERE `key`='consent_registry_policy'")) as unknown as [[{ c: number }]];
    expect(Number(s.c)).toBe(0);
    await run("0105_consent_registry.sql");
    const [t2] = (await admin.query("SHOW TABLES LIKE 'consent_%'")) as unknown as [unknown[]];
    expect(t2).toHaveLength(3);
  });
});
