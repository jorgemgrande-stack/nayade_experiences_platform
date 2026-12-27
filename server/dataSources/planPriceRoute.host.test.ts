/**
 * Ruta F — composición con el servidor y el resolvedor canónico de empresa, en QA local aislada: registro en memoria, dos empresas
 * ficticias (qa-a, qa-b) bajo un dominio de plataforma ficticio, `trust proxy` como en `_core/index.ts` y configuración explícita
 * de prueba. Sin producción, sin base de datos, sin descriptor real, sin tocar authGuard.
 */
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryTenantRegistryStore } from "../_core/tenantRegistry/memoryStore";
import { TenantRegistryService, type Actor } from "../_core/tenantRegistry/service";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { TenantResolver } from "../_core/tenantRegistry/resolver";
import { resolveTenantMiddleware } from "../_core/tenantRegistry/tenantMiddleware";
import { PlanCatalogAuthority } from "./planCatalogAuthority";
import { PLAN_CATALOG_SOURCE_KEY, PlanCatalogSource } from "./planCatalogSource";
import { SOURCE_DESCRIPTORS } from "./descriptors";
import { DataSourceRegistry } from "./registry";
import { DataGrantService } from "./service";
import { MemoryDataGrantStore } from "./store";
import { PLAN_PRICE_PATH, mountPlanPriceRoute } from "./planPriceRoute";
import { canonicalTenantOf } from "./planPriceTenant";

const OP: Actor = { type: "operator", id: "qa" };
const BASE = "qa-plataforma.test";
const HOST_A = `qa-a.${BASE}`, HOST_B = `qa-b.${BASE}`;
const Q = "?plan=essential&tariff=monthly";
const doc = (cents: number) => ({ version: `v${cents}`, generatedAt: 1, preview: false, catalog: { products: [{ key: "essential", family: "core_plan", sortOrder: 1, name: "essential", prices: [{ kind: "monthly", amountCents: cents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false }], limits: [], includes: [], catalog: { commercialStatus: "available" } }] as never, promotions: [], capabilities: [] } });

const closers: Array<() => void> = [];
afterEach(() => { while (closers.length) closers.pop()!(); });

async function setup(opts: { mount?: boolean } = {}) {
  const regStore = new MemoryTenantRegistryStore();
  const tenants = new TenantRegistryService(regStore, () => keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv), { platformDomains: [BASE] });
  for (const [id, host] of [["qa-a", HOST_A], ["qa-b", HOST_B]] as const) {
    await tenants.createTenant({ id, displayName: id }, OP);
    await tenants.setStatus(id, "trial", OP);
    await tenants.addDomain(id, host, "platform_subdomain", OP);
    await tenants.activateDomain(host, OP);
  }
  const resolver = new TenantResolver(regStore, { ttlMs: 0, negativeTtlMs: 0 });
  const auth = new PlanCatalogAuthority(async () => doc(2900), { ttlMs: 0 });
  const grantStore = new MemoryDataGrantStore();
  const svc = new DataGrantService(grantStore);
  const registry = new DataSourceRegistry(grantStore).register(new PlanCatalogSource(auth));
  const app = express();
  app.set("trust proxy", 1); // igual que server/_core/index.ts
  app.use(resolveTenantMiddleware(resolver)); // el resolvedor canónico, primero y sin cambios
  const mounted = mountPlanPriceRoute(app, opts.mount === false ? undefined : { enabled: true, registry, tenantOf: canonicalTenantOf });
  const server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  closers.push(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const get = (host: string | undefined, q = Q, headers: Record<string, string> = {}) => new Promise<{ status: number; body: unknown }>((resolve, reject) => {
    const h: Record<string, string> = { ...headers };
    if (host !== undefined) h.Host = host;
    http.get({ host: "127.0.0.1", port, path: `${PLAN_PRICE_PATH}${q}`, headers: h }, (res) => {
      let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => { let b: unknown = s; try { b = JSON.parse(s); } catch { /* texto plano */ } resolve({ status: res.statusCode ?? 0, body: b }); });
    }).on("error", reject);
  });
  const grant = (tenant: string) => svc.grant({ actor: "central", granteeId: tenant, sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "QA host" });
  return { tenants, resolver, svc, grant, get, mounted };
}
const AVAILABLE = { state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false };
const CLOSED = { state: "unavailable" };

describe("Ruta F + resolvedor canónico: hosts", () => {
  it("la empresa sale del Host resuelto: A con concesión ve su precio; B sin concesión, no", async () => {
    const s = await setup();
    await s.grant("qa-a");
    expect(await s.get(HOST_A)).toEqual({ status: 200, body: AVAILABLE });
    expect(await s.get(HOST_B)).toEqual({ status: 200, body: CLOSED });
  });
  it("host desconocido, ausente, con IP o malformado: el resolvedor rechaza (404) y la ruta no se alcanza", async () => {
    const s = await setup();
    await s.grant("qa-a"); await s.grant("qa-b");
    for (const h of ["desconocido.qa-plataforma.test", "evil.example", "127.0.0.1", "qa-a.qa-plataforma.test.evil.example", "qa-a.qa-plataforma.test@evil.example", "a b", ""]) {
      const r = await s.get(h);
      expect(r.status, h).toBe(404);
      expect(JSON.stringify(r.body), h).not.toMatch(/amountMinor/);
    }
  });
  it("X-Forwarded-Host, X-Tenant-Id, Forwarded y parámetros no cambian la empresa (con trust proxy como en producción)", async () => {
    const s = await setup();
    await s.grant("qa-a");
    const spoof = { "X-Forwarded-Host": HOST_A, "X-Tenant-Id": "qa-a", Forwarded: `host=${HOST_A}`, "X-Original-Host": HOST_A, "X-Forwarded-For": "10.0.0.1" };
    expect(await s.get(HOST_B, Q, spoof)).toEqual({ status: 200, body: CLOSED });
    expect(await s.get(HOST_B, `${Q}&tenant=qa-a&tenantId=qa-a&host=${HOST_A}`, spoof)).toEqual({ status: 200, body: CLOSED });
    // y al revés: un X-Forwarded-Host desconocido no quita a A su resolución legítima
    expect(await s.get(HOST_A, Q, { "X-Forwarded-Host": "evil.example" })).toEqual({ status: 200, body: AVAILABLE });
  });
  it("mayúsculas, puerto y punto final en el Host se normalizan a la misma empresa", async () => {
    const s = await setup();
    await s.grant("qa-a");
    for (const h of [HOST_A.toUpperCase(), `${HOST_A}:8080`, `${HOST_A}.`]) expect((await s.get(h)).body, h).toEqual(AVAILABLE);
  });
});

describe("Ruta F + resolvedor canónico: montaje, ciclo de vida y revocación", () => {
  it("sin configuración explícita no se monta: el host válido recibe 404 de la aplicación", async () => {
    const s = await setup({ mount: false });
    expect(s.mounted).toBe(false);
    expect((await s.get(HOST_A)).status).toBe(404);
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
  });
  it("la revocación de la concesión se nota en la lectura siguiente, solo para esa empresa", async () => {
    const s = await setup();
    const ga = await s.grant("qa-a"); await s.grant("qa-b");
    await s.svc.revoke(ga.id, "central", "fin del acuerdo de QA");
    expect((await s.get(HOST_A)).body).toEqual(CLOSED);
    expect((await s.get(HOST_B)).body).toEqual(AVAILABLE);
  });
  it("empresa suspendida: aunque /api/ siga abierta para el panel, la ruta no sirve precios (publicWeb cerrado)", async () => {
    const s = await setup();
    await s.grant("qa-a");
    await s.tenants.setStatus("qa-a", "suspended", OP, { reason: "suspension de prueba QA" });
    s.resolver.revoke("qa-a");
    expect((await s.get(HOST_A)).body).toEqual(CLOSED);
    expect((await s.get(HOST_B)).status).toBe(200);
  });
  it("dominio desactivado: 404 del resolvedor", async () => {
    const s = await setup();
    await s.grant("qa-a");
    await s.tenants.disableDomain(HOST_A, OP);
    s.resolver.revoke("qa-a");
    expect((await s.get(HOST_A)).status).toBe(404);
  });
});
