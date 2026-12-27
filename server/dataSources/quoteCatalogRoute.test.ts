/**
 * CAP-09 — ruta pública de solo lectura del catálogo del cotizador: desactivada por defecto, concesión por empresa, aislamiento,
 * fallo cerrado, campos públicos y montaje. En memoria y con puerto efímero local; catálogo sintético; sin base de datos ni red externa.
 */
import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QuoteCatalogAuthority } from "./quoteCatalogAuthority";
import { QUOTE_SOURCE_KEY, QuoteCatalogSource } from "./quoteCatalogSource";
import { quoteCatalogDescriptor } from "./quoteCatalogDescriptor";
import { SOURCE_DESCRIPTORS, describeSource } from "./descriptors";
import { DataSourceRegistry } from "./registry";
import { DataGrantService } from "./service";
import { MemoryDataGrantStore } from "./store";
import { QUOTE_CATALOG_PATH, catalogFromRows, mountQuoteCatalogRoute } from "./quoteCatalogRoute";
import { installQuoteCatalogRoute } from "./installQuoteCatalogRoute";
import { registerPlanPriceConnections } from "./installPlanPriceRoute";
import { projectQuoteCatalog } from "./quoteCatalogProjection";
import { computeQuote } from "../../shared/studio/quoteEngine";
import { prod, synthProducts, synthSite, type SynthSite } from "./quoteCatalog.fixture";

const servers: Array<{ close: () => void }> = [];
afterEach(() => { while (servers.length) servers.pop()!.close(); registerPlanPriceConnections(null); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function setup(opts: { mount?: boolean } = {}) {
  const state = { fail: false, doc: synthSite() as SynthSite };
  const auth = new QuoteCatalogAuthority(async () => { if (state.fail) throw new Error("db caída"); return state.doc; }, { ttlMs: 0 });
  const store = new MemoryDataGrantStore();
  const svc = new DataGrantService(store);
  const registry = new DataSourceRegistry(store).register(new QuoteCatalogSource(auth));
  const app = express();
  const mounted = mountQuoteCatalogRoute(app, opts.mount === false ? undefined : { enabled: true, registry, tenantOf: (req) => String(req.headers["x-test-tenant"] ?? "") });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (tenant: string, q = "") => { const r = await fetch(`${base}${QUOTE_CATALOG_PATH}${q}`, { headers: { "x-test-tenant": tenant } }); return { status: r.status, cache: r.headers.get("cache-control"), body: (await r.json().catch(() => null)) as Record<string, any> | null }; };
  const grant = (tenant: string, extra: { limits?: { fields?: string[]; maxItems?: number } } = {}) => svc.grant({ actor: "central", granteeId: tenant, sourceKey: QUOTE_SOURCE_KEY, collection: "*", reason: "QA cotizador", ...extra } as never);
  return { state, svc, mounted, get, grant, base };
}

describe("desactivada por defecto", () => {
  it("sin configuración o con enabled false no monta nada y la ruta no existe", async () => {
    const s = await setup({ mount: false });
    expect(s.mounted).toBe(false);
    expect((await fetch(`${s.base}${QUOTE_CATALOG_PATH}`)).status).toBe(404);
    const reg = new DataSourceRegistry(new MemoryDataGrantStore());
    expect(mountQuoteCatalogRoute(express(), { enabled: false, registry: reg, tenantOf: () => "a" })).toBe(false);
    expect(mountQuoteCatalogRoute(express(), null)).toBe(false);
  });
  it("el descriptor queda registrado en la lista permitida (Fase A: «catalogo-planes» y «catalogo-cotizador»)", () => {
    expect(SOURCE_DESCRIPTORS.map((d) => d.key)).toEqual(["catalogo-planes", "catalogo-cotizador"]);
    expect(SOURCE_DESCRIPTORS.find((d) => d.key === "catalogo-cotizador")?.status).toBe("authorized");
    const d = quoteCatalogDescriptor();
    expect(d).toEqual({ ...describeSource(new QuoteCatalogSource(new QuoteCatalogAuthority(async () => synthSite()))), status: "provisional" });
    expect(d.collections.map((c) => c.key)).toEqual(["items", "resumen"]);
    expect(d.collections.flatMap((c) => c.fields).every((f) => f.public)).toBe(true);
  });
});

describe("montaje en el servidor (QUOTE_CATALOG_ROUTE)", () => {
  const deps = { grants: new MemoryDataGrantStore(), loadSite: async () => synthSite() };
  const fakeApp = () => { const paths: string[] = []; return { paths, app: { get: ((p: string) => { paths.push(p); }) as never } }; };
  it("sin «on» exacto no monta ni escribe en el registro", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const v of [undefined, "", "off", "true", "1", "ON", "yes"]) {
      const f = fakeApp();
      expect(installQuoteCatalogRoute(f.app, (v === undefined ? {} : { QUOTE_CATALOG_ROUTE: v }) as NodeJS.ProcessEnv, deps), String(v)).toBe(false);
      expect(f.paths).toEqual([]);
    }
    expect(installQuoteCatalogRoute(fakeApp().app, { PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv, deps)).toBe(false);
    expect(out).not.toHaveBeenCalled();
  });
  it("«on» sin modo multi, o sin proveedor de conexiones, no monta y no imprime valores", () => {
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("TENANT_MODE", "single");
    expect(installQuoteCatalogRoute(fakeApp().app, { QUOTE_CATALOG_ROUTE: "on" } as NodeJS.ProcessEnv, deps)).toBe(false);
    vi.stubEnv("TENANT_MODE", "multi");
    expect(installQuoteCatalogRoute(fakeApp().app, { QUOTE_CATALOG_ROUTE: "on", REGISTRY_DATABASE_URL: "mysql://secreto" } as NodeJS.ProcessEnv)).toBe(false);
    expect(JSON.stringify(out.mock.calls)).toContain("missing_connections_provider");
    expect(JSON.stringify(out.mock.calls)).not.toContain("secreto");
  });
  it("con «on», multi y conexiones (inyectadas o del proveedor de la Ruta F) monta exactamente una ruta GET", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const a = fakeApp();
    expect(installQuoteCatalogRoute(a.app, { QUOTE_CATALOG_ROUTE: "on" } as NodeJS.ProcessEnv, deps)).toBe(true);
    expect(a.paths).toEqual([QUOTE_CATALOG_PATH]);
    registerPlanPriceConnections(() => deps);
    const b = fakeApp();
    expect(installQuoteCatalogRoute(b.app, { QUOTE_CATALOG_ROUTE: "on" } as NodeJS.ProcessEnv)).toBe(true);
    expect(b.paths).toEqual([QUOTE_CATALOG_PATH]);
  });
});

describe("concesión, aislamiento y campos públicos", () => {
  it("sin concesión: unavailable; con concesión: catálogo público que el motor puede cotizar", async () => {
    const s = await setup();
    expect((await s.get("acme")).body).toEqual({ state: "unavailable" });
    await s.grant("acme");
    const r = await s.get("acme");
    expect(r.status).toBe(200);
    expect(r.cache).toBe("no-store");
    expect(r.body).toMatchObject({ state: "available", version: "v-synth-1" });
    const total = computeQuote(r.body, { plan: "business", interval: "month", items: [{ key: "extra-contracts-esign" }] });
    expect(total.totals?.monthlyCents).toBe(9400);
  });
  it("solo salen campos públicos y tipados (nada de costes de terceros, límites, textos ni identificadores de empresa)", async () => {
    const s = await setup();
    s.state.doc = synthSite([...synthProducts(), prod({ key: "connect-extra", family: "connect", thirdPartyCosts: "SECRETO-COSTE", prices: [{ kind: "monthly", amountCents: 100 }], catalog: { margin: "SECRETO-MARGEN", internalNotes: "x" } })]);
    await s.grant("acme");
    const raw = JSON.stringify((await s.get("acme")).body);
    expect(raw).not.toMatch(/SECRETO|thirdPartyCosts|margin|acme|sortOrder|offer|draft/);
    const item = (await s.get("acme")).body!.items.find((i: { key: string }) => i.key === "essential");
    expect(Object.keys(item).sort()).toEqual(["addonFor", "bundleOf", "commercialStatus", "compatibleWith", "currency", "family", "inherits", "key", "monthlyCents", "name", "onceCents", "planned", "quotas", "requires", "scope", "taxIncluded", "taxRateBp", "unit", "yearlyCents"]);
  });
  it("otra empresa sin concesión no ve nada, ni eligiendo empresa por parámetro, cabecera ajena o ruta; sin Host de empresa, nada", async () => {
    const s = await setup();
    await s.grant("acme");
    expect((await s.get("beta")).body).toEqual({ state: "unavailable" });
    expect((await s.get("beta", "?tenant=acme&tenantId=acme")).body).toEqual({ state: "unavailable" });
    expect((await s.get("")).body).toEqual({ state: "unavailable" });
    const r = await fetch(`${s.base}${QUOTE_CATALOG_PATH}`, { headers: { "x-test-tenant": "beta", "x-forwarded-host": "acme.example", "x-tenant-id": "acme" } });
    expect(await r.json()).toEqual({ state: "unavailable" });
    expect((await s.get("acme")).body).toMatchObject({ state: "available" });
  });
  it("una concesión de la fuente de planes no abre la del cotizador", async () => {
    const s = await setup();
    await s.svc.grant({ actor: "central", granteeId: "acme", sourceKey: "catalogo-planes", collection: "*", reason: "otra fuente" } as never);
    expect((await s.get("acme")).body).toEqual({ state: "unavailable" });
  });
  it("la revocación se nota en la lectura siguiente", async () => {
    const s = await setup();
    const g = await s.grant("acme");
    expect((await s.get("acme")).body).toMatchObject({ state: "available" });
    await s.svc.revoke(g.id, "central", "fin del acuerdo");
    expect((await s.get("acme")).body).toEqual({ state: "unavailable" });
  });
  it("concesión que recorta campos o límite de elementos: nunca un catálogo parcial", async () => {
    const a = await setup();
    await a.grant("acme", { limits: { fields: ["name", "family"] } });
    expect((await a.get("acme")).body).toEqual({ state: "unavailable" });
    const b = await setup();
    await b.grant("acme", { limits: { maxItems: 5 } });
    expect((await b.get("acme")).body).toEqual({ state: "unavailable" });
  });
  it("fuente caída o datos raros: unavailable con 200 (nunca 500) y se recupera al volver", async () => {
    const s = await setup();
    await s.grant("acme");
    s.state.fail = true;
    expect(await s.get("acme")).toMatchObject({ status: 200, body: { state: "unavailable" } });
    s.state.fail = false;
    expect((await s.get("acme")).body).toMatchObject({ state: "available" });
    s.state.doc = synthSite(synthProducts().filter((p) => p.family !== "core_plan"));
    expect((await s.get("acme")).body).toEqual({ state: "unavailable" });
    s.state.doc = synthSite(synthProducts(), { preview: true });
    expect((await s.get("acme")).body).toEqual({ state: "unavailable" });
  });
  it("un cambio de precio se refleja en la lectura siguiente", async () => {
    const s = await setup();
    await s.grant("acme");
    s.state.doc = synthSite(synthProducts().map((p) => (p.key === "essential" ? { ...p, prices: p.prices.map((x) => (x.kind === "monthly" ? { ...x, amountCents: 3100 } : x)) } : p)), { version: "v2" });
    const r = await s.get("acme");
    expect(computeQuote(r.body, { plan: "essential", interval: "month" }).totals?.monthlyCents).toBe(3100);
  });
});

describe("proyección: qué nunca sale", () => {
  it("internos, heredados, «no publicados», de consumo y vistas previas; y lo que dependa de ellos", () => {
    const products = [
      ...synthProducts(),
      prod({ key: "solo-pruebas", family: "connect", prices: [{ kind: "monthly", amountCents: 100 }], catalog: { internalOnly: true } }),
      prod({ key: "viejo", family: "connect", prices: [{ kind: "monthly", amountCents: 100 }], catalog: { legacy: { replacedBy: "x" } } }),
      prod({ key: "oculto", family: "connect", prices: [{ kind: "monthly", amountCents: 100 }], catalog: { commercialStatus: "unpublished" } }),
      prod({ key: "consumo", family: "usage", prices: [{ kind: "usage", amountCents: 1 }] }),
      prod({ key: "usa-interno", family: "connect", dependencies: ["solo-pruebas"], prices: [{ kind: "monthly", amountCents: 100 }] }),
      prod({ key: "paquete-con-interno", family: "connect_bundle", prices: [{ kind: "monthly", amountCents: 100 }], catalog: { bundleOf: ["solo-pruebas", "connect-tax"] } }),
    ];
    const keys = projectQuoteCatalog(synthSite(products)).items.map((i) => i.key);
    for (const k of ["solo-pruebas", "viejo", "oculto", "consumo", "usa-interno", "paquete-con-interno"]) expect(keys, k).not.toContain(k);
    expect(keys).toContain("connect-tax");
    expect(() => projectQuoteCatalog(synthSite(synthProducts(), { preview: true }))).toThrow();
  });
  it("catalogFromRows falla cerrado ante recuentos, versiones o resúmenes incoherentes", () => {
    const v = projectQuoteCatalog(synthSite());
    const rows = v.items.map((i) => ({ ...i, catalogVersion: v.version }));
    const sum = [{ key: "catalogo", catalogVersion: v.version, itemCount: rows.length }];
    expect(catalogFromRows(rows, sum).state).toBe("available");
    expect(catalogFromRows(rows.slice(1), sum).state).toBe("unavailable");
    expect(catalogFromRows(rows, [{ ...sum[0], itemCount: rows.length + 1 }]).state).toBe("unavailable");
    expect(catalogFromRows([{ ...rows[0], catalogVersion: "otra" }, ...rows.slice(1)], sum).state).toBe("unavailable");
    expect(catalogFromRows(rows, []).state).toBe("unavailable");
    expect(catalogFromRows(rows, [sum[0], sum[0]]).state).toBe("unavailable");
    expect(catalogFromRows([{ ...rows[0], monthlyCents: -5 }, ...rows.slice(1)], sum).state).toBe("unavailable");
  });
});
