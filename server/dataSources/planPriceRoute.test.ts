/**
 * Ruta F — pruebas automatizadas de la propuesta mínima, en memoria y con puerto efímero local. Solo cubre lagunas: la proyección,
 * la sonda y las concesiones ya están probadas en planPublicProjection.test.ts. Sin Stripe, sin base de datos, sin descriptor real.
 */
import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it } from "vitest";
import { PlanCatalogAuthority } from "./planCatalogAuthority";
import { PLAN_CATALOG_SOURCE_KEY, PlanCatalogSource } from "./planCatalogSource";
import { SOURCE_DESCRIPTORS } from "./descriptors";
import { DataSourceRegistry } from "./registry";
import { DataGrantService } from "./service";
import { MemoryDataGrantStore } from "./store";
import { PLAN_PRICE_PATH, mountPlanPriceRoute } from "./planPriceRoute";

type Site = Awaited<ReturnType<ConstructorParameters<typeof PlanCatalogAuthority>[0]>>;
const price = (kind: string, amountCents: number) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false });
const plan = (key: string, prices: unknown[], status = "available") => ({ key, family: "core_plan", sortOrder: 1, name: key, prices, limits: ["secreto interno"], includes: ["CRM"], catalog: { commercialStatus: status } });
const doc = (products: unknown[]): Site => ({ version: "v1", generatedAt: 1, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] } });

const servers: Array<{ close: () => void }> = [];
afterEach(() => { while (servers.length) servers.pop()!.close(); });

async function setup(opts: { mount?: boolean } = {}) {
  const state = { fail: false, doc: doc([plan("essential", [price("monthly", 2900), price("yearly", 27900)]), plan("enterprise", [price("monthly", 19900)], "on_request")]) };
  const auth = new PlanCatalogAuthority(async () => { if (state.fail) throw new Error("db caída"); return state.doc; }, { ttlMs: 0 });
  const store = new MemoryDataGrantStore();
  const svc = new DataGrantService(store);
  const registry = new DataSourceRegistry(store).register(new PlanCatalogSource(auth));
  const app = express();
  const mounted = mountPlanPriceRoute(app, opts.mount === false ? undefined : { enabled: true, registry, tenantOf: (req) => String(req.headers["x-test-tenant"] ?? "") });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (tenant: string, q: string) => { const r = await fetch(`${base}${PLAN_PRICE_PATH}${q}`, { headers: { "x-test-tenant": tenant } }); return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json().catch(() => null) as Record<string, unknown> | null }; };
  const grant = (tenant: string) => svc.grant({ actor: "central", granteeId: tenant, sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: "*", reason: "QA ruta F" });
  return { state, svc, mounted, get, grant, base };
}
const Q = "?plan=essential&tariff=monthly";

describe("Ruta F: desactivada por defecto", () => {
  it("sin configuración, con enabled false o sin ella, no monta nada y la ruta no existe", async () => {
    const s = await setup({ mount: false });
    expect(s.mounted).toBe(false);
    expect((await fetch(`${s.base}${PLAN_PRICE_PATH}${Q}`)).status).toBe(404);
    const app = express();
    const reg = new DataSourceRegistry(new MemoryDataGrantStore());
    expect(mountPlanPriceRoute(app, { enabled: false, registry: reg, tenantOf: () => "a" })).toBe(false);
    expect(mountPlanPriceRoute(app, null)).toBe(false);
  });
  it("el descriptor del catálogo sigue sin registrarse", () => { expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]); });
});

describe("Ruta F: concesión, separación entre empresas y campos públicos", () => {
  it("sin concesión: unavailable; con concesión: precio público y solo campos públicos", async () => {
    const s = await setup();
    expect((await s.get("acme", Q)).body).toEqual({ state: "unavailable" });
    await s.grant("acme");
    const r = await s.get("acme", Q);
    expect(r.status).toBe(200);
    expect(r.cache).toBe("no-store");
    expect(r.body).toEqual({ state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false });
    expect(JSON.stringify(r.body)).not.toMatch(/secreto|limits|includes|key|name|reason|diagnostic/);
    expect((await s.get("acme", "?plan=enterprise&tariff=monthly")).body).toEqual({ state: "on_request" });
    expect((await s.get("acme", "?plan=viejo&tariff=monthly")).body).toEqual({ state: "retired" });
  });
  it("otra empresa sin concesión no ve nada aunque pida las mismas claves ni pueda elegir empresa por parámetro", async () => {
    const s = await setup();
    await s.grant("acme");
    expect((await s.get("beta", Q)).body).toEqual({ state: "unavailable" });
    expect((await s.get("beta", `${Q}&tenant=acme&tenantId=acme`)).body).toEqual({ state: "unavailable" });
    expect((await s.get("", Q)).body).toEqual({ state: "unavailable" });
  });
  it("entradas raras: unavailable con 200, sin error 500", async () => {
    const s = await setup();
    await s.grant("acme");
    for (const q of ["", "?plan=essential", "?plan=Essential&tariff=monthly", "?plan=essential&tariff=weekly", "?plan=../x&tariff=monthly", `?plan=${"a".repeat(80)}&tariff=monthly`, "?plan[]=essential&tariff=monthly", "?plan=essential&plan=x&tariff=monthly"]) {
      const r = await s.get("acme", q);
      expect(r.status, q).toBe(200);
      expect(r.body, q).toEqual({ state: "unavailable" });
    }
  });
});

describe("Ruta F: revocación y caída de fuente", () => {
  it("la revocación se nota en la lectura siguiente", async () => {
    const s = await setup();
    const g = await s.grant("acme");
    expect((await s.get("acme", Q)).body).toMatchObject({ state: "available" });
    await s.svc.revoke(g.id, "central", "fin del acuerdo");
    expect((await s.get("acme", Q)).body).toEqual({ state: "unavailable" });
  });
  it("con la fuente caída falla cerrado (nunca retired) y se recupera al volver", async () => {
    const s = await setup();
    await s.grant("acme");
    s.state.fail = true;
    expect((await s.get("acme", Q)).body).toEqual({ state: "unavailable" });
    s.state.fail = false;
    expect((await s.get("acme", Q)).body).toMatchObject({ state: "available", amountMinor: 2900 });
  });
  it("un cambio de precio en el catálogo se refleja en la lectura siguiente", async () => {
    const s = await setup();
    await s.grant("acme");
    s.state.doc = { ...doc([plan("essential", [price("monthly", 2950)])]), version: "v2" };
    expect((await s.get("acme", Q)).body).toMatchObject({ amountMinor: 2950 });
  });
});
