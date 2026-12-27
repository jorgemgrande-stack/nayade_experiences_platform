/**
 * Concesiones del catálogo a big-elephant sobre MySQL real (opt-in con REGISTRY_TEST_DATABASE_URL): crea las cuatro, es idempotente,
 * revoca solo esas cuatro y otra empresa sin concesión no lee. Base propia y temporal; sin secretos.
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DataGrantService } from "./dataSources/service";
import { MysqlDataGrantStore } from "./dataSources/store";
import { SOURCE_DESCRIPTORS } from "./dataSources/descriptors";
import { BIG_ELEPHANT_TENANT, runBigElephantGrants } from "./dataSources/catalogGrantsBigElephant";
import { DataAccessError, DataSourceRegistry } from "./dataSources/registry";
import { QuoteCatalogAuthority } from "./dataSources/quoteCatalogAuthority";
import { QuoteCatalogSource, QUOTE_SOURCE_KEY } from "./dataSources/quoteCatalogSource";
import { synthSite } from "./dataSources/quoteCatalog.fixture";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const SERVER = URL_ ? (() => { const u = new globalThis.URL(URL_); u.pathname = ""; return u.toString().replace(/\/$/, ""); })() : "";

describe.skipIf(!URL_)("concesiones del catálogo a big-elephant en MySQL", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  const db = `cge_${Date.now()}`;
  const events: Array<{ tenant: string; action: string }> = [];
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
  const deps = () => {
    const store = new MysqlDataGrantStore(pool);
    return { store, deps: { store, service: new DataGrantService(store), sources: SOURCE_DESCRIPTORS, tenantExists: async (id: string) => id === BIG_ELEPHANT_TENANT, audit: (tenant: string, action: string) => void events.push({ tenant, action }), actor: "operator:prueba-mysql" } };
  };

  it("simulación, alta, idempotencia, lectura permitida a big-elephant y denegada a otra empresa, y reversión", async () => {
    const { store, deps: d } = deps();
    expect((await runBigElephantGrants(d, { mode: "grant", apply: false })).map((r) => r.action)).toEqual(Array(4).fill("would_grant"));
    expect(await store.list()).toEqual([]);

    expect((await runBigElephantGrants(d, { mode: "grant", apply: true })).map((r) => r.action)).toEqual(Array(4).fill("granted"));
    expect((await runBigElephantGrants(d, { mode: "grant", apply: true })).map((r) => r.action)).toEqual(Array(4).fill("exists"));
    const active = await store.list({ status: "active" });
    expect(active.map((g) => `${g.sourceKey}/${g.collection}`).sort()).toEqual(["catalogo-cotizador/items", "catalogo-cotizador/resumen", "catalogo-planes/planes", "catalogo-planes/tarifas"]);
    expect(active.every((g) => g.granteeId === BIG_ELEPHANT_TENANT && g.endsAt !== null && g.createdBy === "operator:prueba-mysql")).toBe(true);
    expect(events.filter((e) => e.action === "data_source.granted")).toHaveLength(4);

    // Lectura real a través del registro de fuentes: big-elephant lee, otra empresa no
    const registry = new DataSourceRegistry(store).register(new QuoteCatalogSource(new QuoteCatalogAuthority(async () => synthSite() as never, { ttlMs: 0 })));
    expect((await registry.read({ tenantId: BIG_ELEPHANT_TENANT } as never, QUOTE_SOURCE_KEY, "resumen")).length).toBe(1);
    await expect(registry.read({ tenantId: "quantum-soulrise" } as never, QUOTE_SOURCE_KEY, "resumen")).rejects.toBeInstanceOf(DataAccessError);

    // Una concesión ajena a la lista no se toca al revertir
    const ajena = await d.service.grant({ actor: "operator:otro", granteeId: "otra-empresa", sourceKey: "catalogo-planes", collection: "planes", reason: "ajena a la orden" });
    expect((await runBigElephantGrants(d, { mode: "revoke", apply: false })).map((r) => r.action)).toEqual(Array(4).fill("would_revoke"));
    expect((await runBigElephantGrants(d, { mode: "revoke", apply: true })).map((r) => r.action)).toEqual(Array(4).fill("revoked"));
    expect((await store.list({ status: "active" })).map((g) => g.id)).toEqual([ajena.id]);
    await expect(registry.read({ tenantId: BIG_ELEPHANT_TENANT } as never, QUOTE_SOURCE_KEY, "resumen")).rejects.toBeInstanceOf(DataAccessError);
    expect((await runBigElephantGrants(d, { mode: "revoke", apply: true })).map((r) => r.action)).toEqual(Array(4).fill("absent"));
    expect(events.filter((e) => e.action === "data_source.revoked")).toHaveLength(4);
  });
});
