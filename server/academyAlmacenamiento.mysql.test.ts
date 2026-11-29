/**
 * Academy · contabilización de almacenamiento POR EMPRESA contra MySQL real (opt-in: REGISTRY_TEST_DATABASE_URL).
 * Tres bases desechables y sintéticas (A y B con Academy, C sin sus tablas): la sonda de Resource Manager suma solo
 * learning-content vigente (activo + pendiente), excluye replaced/deleted/otras categorías, no mezcla empresas, cuadra con
 * el contador que usa la puerta de subida (MysqlObjectMetaStore.usedBytes("learning")) y detecta el retenido en el bucket.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { splitStatements } from "../scripts/db/migrationLib";
import { mysqlTenantDbProbe, tenantMetrics } from "./_core/erm/tenantMetrics";
import { MemoryUsageStore } from "./_core/erm/usage";
import { MysqlObjectMetaStore } from "./storedObjectsDb";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const run = crypto.randomBytes(3).toString("hex");
const DBS = { a: `acalm_a_${run}`, b: `acalm_b_${run}`, c: `acalm_c_${run}` };
const DIR = path.resolve(__dirname, "../db/migrations");

describe.skipIf(!URL_)("Academy: almacenamiento por empresa (MySQL real, sintético)", () => {
  let admin: mysql.Connection;
  const urlOf = (db: string) => {
    const u = new URL(URL_!);
    u.pathname = `/${db}`;
    return u.toString();
  };
  const now = Date.now();
  let seq = 0;
  const put = async (db: string, category: string, size: number, status: string, removed: number | null = null) => {
    const c = await mysql.createConnection(urlOf(db));
    try {
      seq++;
      await c.query(
        "INSERT INTO stored_objects (object_id, storage_key, visibility, category, content_type, size_bytes, sha256, status, created_at, updated_at, bytes_removed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        [`o${run}${seq}`.padEnd(26, "0").slice(0, 26), `k/${run}/${seq}`, "private", category, "application/pdf", size, String(seq).padStart(64, "0"), status, now, now, removed],
      );
    } finally {
      await c.end();
    }
  };
  beforeAll(async () => {
    admin = await mysql.createConnection(URL_!);
    for (const [k, db] of Object.entries(DBS)) {
      await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`);
      const c = await mysql.createConnection(urlOf(db));
      try {
        for (const s of splitStatements(fs.readFileSync(path.join(DIR, "0009_stored_objects.sql"), "utf8"))) await c.query(s);
        await c.query("CREATE TABLE users (id INT AUTO_INCREMENT PRIMARY KEY, isActive TINYINT DEFAULT 1, lastSignedIn DATETIME NULL, createdAt DATETIME DEFAULT CURRENT_TIMESTAMP)");
        await c.query("INSERT INTO users (isActive) VALUES (1)");
        if (k !== "c") await c.query("CREATE TABLE learning_enrollments (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT, status VARCHAR(12), starts_at BIGINT, ends_at BIGINT NULL)");
      } finally {
        await c.end();
      }
    }
    // A: activo 3000 + pendiente 500 vigentes; sustituido 9000 y borrado 400 CON bytes aún en bucket; borrado ya retirado 777; otra categoría 7000
    await put(DBS.a, "learning-content", 3000, "active");
    await put(DBS.a, "learning-content", 500, "pending");
    await put(DBS.a, "learning-content", 9000, "replaced");
    await put(DBS.a, "learning-content", 400, "deleted");
    await put(DBS.a, "learning-content", 777, "deleted", now);
    await put(DBS.a, "document", 7000, "active");
    await put(DBS.a, "data-export", 5000, "active");
    // B: solo lo suyo
    await put(DBS.b, "learning-content", 42, "active");
    // C: sin tablas de Academy pero con un fichero del aula: no debe inventar cifra de Academy
    await put(DBS.c, "learning-content", 99, "active");
  }, 120_000);
  afterAll(async () => {
    for (const db of Object.values(DBS)) await admin?.query(`DROP DATABASE IF EXISTS \`${db}\``).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  const probe = () => mysqlTenantDbProbe(async (id) => urlOf(DBS[id as "a" | "b" | "c"]), (dsn) => mysql.createConnection(dsn) as never);
  const val = (r: Awaited<ReturnType<typeof tenantMetrics>>, id: string) => r.metrics.find((m) => m.id === id)?.value;

  it("A: vigente = activo + pendiente; excluye sustituido/borrado y otras categorías; detalle y retenido", async () => {
    const r = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probe() }, "a", now, 30);
    expect(val(r, "academy.storage.bytes")).toBe(3500);
    expect(val(r, "academy.storage.files")).toBe(2);
    expect(val(r, "academy.storage.pending.bytes")).toBe(500);
    expect(val(r, "academy.storage.retained.bytes")).toBe(9400);
    // ocupado total = aula + documentos (sin exportaciones de datos)
    expect(val(r, "storage.total.bytes")).toBe(3500 + 7000);
  });
  it("B no recibe nada de A; C (sin tablas de Academy) no muestra filas de Academy", async () => {
    const b = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probe() }, "b", now, 30);
    expect([val(b, "academy.storage.bytes"), val(b, "academy.storage.files"), val(b, "academy.storage.retained.bytes")]).toEqual([42, 1, 0]);
    const c = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probe() }, "c", now, 30);
    expect(c.metrics.filter((m) => m.id.startsWith("academy."))).toEqual([]);
  });
  it("cuadra con el contador de la puerta de subida (usedBytes learning) y la lectura no escribe nada", async () => {
    const pool = mysql.createPool(urlOf(DBS.a));
    try {
      const gate = await new MysqlObjectMetaStore(() => pool as never).usedBytes("learning");
      const r = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probe() }, "a", now, 30);
      expect(val(r, "academy.storage.bytes")).toBe(gate);
      const [rows] = (await pool.query("SELECT COUNT(*) AS n FROM stored_objects")) as unknown as [Array<{ n: number }>];
      expect(Number(rows[0].n)).toBe(7);
    } finally {
      await pool.end();
    }
  });
});
