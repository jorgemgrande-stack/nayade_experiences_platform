/**
 * Ruta F — proveedor de conexiones: QA aislada (catálogo sembrado en memoria, concesiones en memoria, sin MySQL ni secretos reales).
 * Cubre: solo lectura, catálogo publicado reutilizado, concesión por solicitud, aislamiento y ausencia de montaje por defecto.
 */
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type mysql from "mysql2/promise";
import { MemoryWebStore } from "./store";
import { WebAdminService } from "./service";
import { BUILTIN_MODULES } from "../_core/modules/builtin";
import { seedElephantSource } from "../catalog/seed";
import { DataGrantService } from "../dataSources/service";
import { MemoryDataGrantStore } from "../dataSources/store";
import { PLAN_CATALOG_SOURCE_KEY } from "../dataSources/planCatalogSource";
import { PLAN_PRICE_PATH, mountPlanPriceRoute } from "../dataSources/planPriceRoute";
import { DataSourceRegistry } from "../dataSources/registry";
import { PlanCatalogSource } from "../dataSources/planCatalogSource";
import { PlanCatalogAuthority } from "../dataSources/planCatalogAuthority";
import { installPlanPriceRoute, registerPlanPriceConnections } from "../dataSources/installPlanPriceRoute";
import { assertReadOnlySql, planPriceConnectionsFromEnv, readOnlyPool, registerPlanPriceConnectionsFromEnv } from "./planPriceConnections";

const closers: Array<() => void> = [];
afterEach(() => { registerPlanPriceConnections(null); vi.unstubAllEnvs(); vi.restoreAllMocks(); while (closers.length) closers.pop()!(); });

describe("pool de solo lectura", () => {
  const calls: string[] = [];
  const fake = { query: async (s: string) => { calls.push(s); return [[], []]; }, execute: async (s: string) => { calls.push(s); return [[], []]; }, getConnection: async () => ({}), end: async () => undefined } as unknown as mysql.Pool;
  it("deja pasar un SELECT y rechaza escrituras, DDL, varias sentencias, bloqueos y transacciones", async () => {
    const p = readOnlyPool(fake);
    await p.query("SELECT * FROM web_entries WHERE kind = ?", ["plan"]);
    await p.execute({ sql: "select 1" } as never);
    expect(calls).toHaveLength(2);
    for (const bad of ["INSERT INTO web_entries VALUES (1)", "UPDATE web_entries SET a=1", "DELETE FROM web_entries", "DROP TABLE web_entries", "TRUNCATE web_entries", "SELECT 1; DROP TABLE x", "SELECT * FROM t FOR UPDATE", "SELECT * INTO OUTFILE '/x' FROM t", "SET autocommit=0", "", "  -- x\nSELECT 1"]) {
      expect(() => assertReadOnlySql(bad), bad).toThrow(/solo lectura/);
      expect(() => p.query(bad), bad).toThrow(/solo lectura/);
    }
    expect(() => (p as unknown as { getConnection: () => void }).getConnection()).toThrow(/solo lectura/);
    expect(calls).toHaveLength(2);
  });
});

describe("conexiones desde el entorno", () => {
  it("sin las dos direcciones no hay conexiones ni proveedor, y no se crea ningún pool", () => {
    const create = vi.fn();
    for (const env of [{}, { REGISTRY_DATABASE_URL: "mysql://ejemplo" }, { PLAN_PRICE_CATALOG_DB_URL: "mysql://ejemplo" }]) {
      expect(planPriceConnectionsFromEnv(env as NodeJS.ProcessEnv, { createPool: create })).toBeNull();
      expect(registerPlanPriceConnectionsFromEnv(env as NodeJS.ProcessEnv, { createPool: create })).toBe(false);
    }
    expect(create).not.toHaveBeenCalled();
  });
  it("registrar el proveedor no crea conexiones: se crean solo al montar la ruta", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const create = vi.fn(() => ({ query: async () => [[], []], end: async () => undefined }) as unknown as mysql.Pool);
    const env = { PLAN_PRICE_ROUTE: "on", REGISTRY_DATABASE_URL: "mysql://ejemplo/registro", PLAN_PRICE_CATALOG_DB_URL: "mysql://ejemplo/catalogo" } as NodeJS.ProcessEnv;
    expect(registerPlanPriceConnectionsFromEnv(env, { createPool: create })).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(installPlanPriceRoute({ get: (() => undefined) as never }, { ...env, PLAN_PRICE_ROUTE: "off" })).toBe(false);
    expect(create).not.toHaveBeenCalled(); // desactivada: ni pools
    expect(installPlanPriceRoute({ get: (() => undefined) as never }, env)).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe("catálogo publicado reutilizado + concesión por solicitud (en memoria)", () => {
  it("con el catálogo sembrado y publicado: sin concesión nada; con concesión solo el precio público; otra empresa nada; revocada, nada", async () => {
    const webStore = new MemoryWebStore();
    const web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null } });
    await seedElephantSource(web, webStore);
    const site = await web.site("published");
    const plan = site.catalog.products.find((p) => (p as { family?: string }).family === "core_plan" && ((p as { prices?: unknown[] }).prices ?? []).length > 0) as { key: string; prices: Array<{ kind: string; amountCents: number }> } | undefined;
    expect(plan, "el catálogo sembrado trae un plan con precio").toBeTruthy();
    const price = plan!.prices.find((x) => x.kind === "monthly") ?? plan!.prices[0]!;
    // El catálogo sembrado es «a petición»; se publica como «a la venta» solo en la lectura de esta prueba (sin escribir nada)
    const loadAvailable = async () => {
      const doc = await web.site("published");
      return { ...doc, catalog: { ...doc.catalog, products: doc.catalog.products.map((p) => ((p as { key: string }).key === plan!.key ? { ...p, catalog: { ...(p as unknown as { catalog: object }).catalog, commercialStatus: "available" } } : p)) as never } };
    };
    const grantStore = new MemoryDataGrantStore();
    const gsvc = new DataGrantService(grantStore);
    // Mismo montaje que hace installPlanPriceRoute con un proveedor; la empresa la fija una cabecera de prueba (el resolvedor canónico ya está cubierto en planPriceRoute.host.test.ts)
    const registry = new DataSourceRegistry(grantStore).register(new PlanCatalogSource(new PlanCatalogAuthority(loadAvailable, { ttlMs: 0 })));
    const app = express();
    mountPlanPriceRoute(app, { enabled: true, registry, tenantOf: (req) => String(req.headers["x-test-tenant"] ?? "") });
    const server = http.createServer(app).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    closers.push(() => server.close());
    const port = (server.address() as AddressInfo).port;
    const get = async (tenant: string) => (await (await fetch(`http://127.0.0.1:${port}${PLAN_PRICE_PATH}?plan=${plan!.key}&tariff=${price.kind}`, { headers: { "x-test-tenant": tenant } })).json()) as Record<string, unknown>;
    expect(await get("acme")).toEqual({ state: "unavailable" });
    const g = await gsvc.grant({ actor: "central", granteeId: "acme", sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "QA conexión" });
    const ok = await get("acme");
    expect(ok).toMatchObject({ state: "available", amountMinor: price.amountCents });
    expect(Object.keys(ok).sort()).toEqual(["amountMinor", "currency", "state", "taxIncluded"]);
    expect(await get("beta")).toEqual({ state: "unavailable" });
    await gsvc.revoke(g.id, "central", "fin de la prueba de QA");
    expect(await get("acme")).toEqual({ state: "unavailable" });
  });
});
