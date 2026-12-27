/**
 * Concesiones de fuentes de datos (registro 0025) sobre MySQL real: migración, alta transaccional sin duplicados,
 * rastro de eventos y lectura por destinatario. Se omite sin REGISTRY_TEST_DATABASE_URL.
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DataGrantService } from "./dataSources/service";
import { MysqlDataGrantStore } from "./dataSources/store";

const URL = process.env.REGISTRY_TEST_DATABASE_URL;
const d = URL ? describe : describe.skip;
// La URL puede traer o no el nombre de una base (CI: …/registry_test): se usa solo el servidor y se crea una base propia
const SERVER = URL ? (() => { const u = new globalThis.URL(URL); u.pathname = ""; return u.toString().replace(/\/$/, ""); })() : "";

d("concesiones de fuentes de datos en MySQL", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  const db = `dsg_${Date.now()}`;
  beforeAll(async () => {
    admin = mysql.createPool({ uri: SERVER, multipleStatements: true });
    await admin.query(`CREATE DATABASE ${db}`);
    pool = mysql.createPool({ uri: `${SERVER}/${db}`, multipleStatements: true });
    await pool.query("CREATE TABLE registry_meta (k VARCHAR(40) PRIMARY KEY, v VARCHAR(40))");
    await pool.query("INSERT INTO registry_meta VALUES ('schema_version','0024')");
    await pool.query(fs.readFileSync(path.join(process.cwd(), "db/registry/0025_data_source_grants.sql"), "utf8"));
  });
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${db}`);
    await admin?.end();
  });

  it("concede, no duplica, limita, revoca y deja todo el rastro", async () => {
    const store = new MysqlDataGrantStore(pool);
    const svc = new DataGrantService(store);
    const g = await svc.grant({ actor: "op:1", granteeId: "big-elephant", sourceKey: "elephant-catalog", collection: "products", reason: "web corporativa", limits: { fields: ["name", "price"] } });
    await expect(svc.grant({ actor: "op:1", granteeId: "big-elephant", sourceKey: "elephant-catalog", collection: "products", reason: "otra vez" })).rejects.toMatchObject({ code: "duplicate" });
    expect((await store.listForGrantee("tenant", "big-elephant"))[0].limits).toEqual({ fields: ["name", "price"] });
    expect(await store.listForGrantee("tenant", "otra-empresa")).toEqual([]);
    await svc.limit(g.id, "op:2", { maxItems: 10 }, "recorte");
    await svc.revoke(g.id, "op:3", "fin del proyecto");
    expect((await store.get(g.id))?.status).toBe("revoked");
    expect((await store.events(g.id)).map((e) => e.action)).toEqual(["granted", "limited", "revoked"]);
    expect((await store.list({ status: "active" })).length).toBe(0);
    // tras revocar se puede volver a conceder
    expect((await svc.grant({ actor: "op:1", granteeId: "big-elephant", sourceKey: "elephant-catalog", collection: "products", reason: "nueva concesión" })).status).toBe("active");
  });

  it("la reversión conserva las tablas y retrocede el marcador", async () => {
    await pool.query(fs.readFileSync(path.join(process.cwd(), "db/registry/0025_data_source_grants.down.sql"), "utf8"));
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT v FROM registry_meta WHERE k='schema_version'");
    expect(rows[0].v).toBe("0024");
    await pool.query("SELECT 1 FROM data_source_grants LIMIT 0");
  });
});
