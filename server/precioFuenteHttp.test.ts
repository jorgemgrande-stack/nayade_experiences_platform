/**
 * Ruta F — fuente HTTP real del cliente y punto de carga del servidor. Importes sintéticos; sin red, sin base de datos.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { createHttpPriceSource } from "../client/src/lib/priceHttpSource";
import { parsePublicProjection } from "../shared/priceRef";
import { loadPlanPriceProvider } from "./dataSources/loadPlanPriceProvider";
import { installPlanPriceRoute, registerPlanPriceConnections } from "./dataSources/installPlanPriceRoute";

const ref = { v: 1 as const, plan: "plan-pro", tariff: "monthly" as const };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const read = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");

describe("fuente HTTP de precios (cliente)", () => {
  it("pide la ruta pública sin cookies y devuelve la proyección válida", async () => {
    const f = vi.fn(async () => json({ state: "available", amountMinor: 1234, currency: "EUR", taxIncluded: true }));
    const out = await createHttpPriceSource({ fetchImpl: f as never }).resolve(ref, "es");
    expect(out).toEqual({ state: "available", amountMinor: 1234, currency: "EUR", taxIncluded: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/public/plan-price?plan=plan-pro&tariff=monthly");
    expect(init.credentials).toBe("omit");
  });
  it("los estados sin precio pasan y se descartan campos de más", async () => {
    const f = async () => json({ state: "on_request", amountMinor: 1, secret: "x" });
    expect(await createHttpPriceSource({ fetchImpl: f as never }).resolve(ref, "es")).toEqual({ state: "on_request" });
  });
  it("500, 404, JSON roto, forma rara e importe inválido: unavailable, sin lanzar", async () => {
    const cases: Array<() => Promise<Response>> = [
      async () => json({ state: "available", amountMinor: 1, currency: "EUR", taxIncluded: false }, 500),
      async () => new Response("<html>spa</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
      async () => new Response("{no json", { status: 200 }),
      async () => json([1, 2]),
      async () => json(null),
      async () => json({ state: "inventado" }),
      async () => json({ state: "available", amountMinor: -1, currency: "EUR", taxIncluded: false }),
      async () => json({ state: "available", amountMinor: 12.5, currency: "EUR", taxIncluded: false }),
      async () => json({ state: "available", amountMinor: 100, currency: "eur", taxIncluded: false }),
      async () => json({ state: "available", amountMinor: 100, currency: "EUR" }),
      async () => { throw new TypeError("red caída"); },
    ];
    for (const c of cases) expect(await createHttpPriceSource({ fetchImpl: c as never }).resolve(ref, "es")).toEqual({ state: "unavailable" });
  });
  it("tiempo agotado y cancelación externa: unavailable", async () => {
    const hang = (_u: string, init: RequestInit) => new Promise<Response>((_r, rej) => init.signal!.addEventListener("abort", () => rej(new DOMException("abort", "AbortError"))));
    expect(await createHttpPriceSource({ fetchImpl: hang as never, timeoutMs: 20 }).resolve(ref, "es")).toEqual({ state: "unavailable" });
    const ac = new AbortController();
    const p = createHttpPriceSource({ fetchImpl: hang as never, timeoutMs: 10_000 }).resolve(ref, "es", ac.signal);
    ac.abort();
    expect(await p).toEqual({ state: "unavailable" });
  });
  it("el plan y la tarifa van codificados en la consulta", async () => {
    const f = vi.fn(async () => json({ state: "retired" }));
    await createHttpPriceSource({ fetchImpl: f as never }).resolve({ v: 1, plan: "a&b=c", tariff: "yearly" }, "es");
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe("/api/public/plan-price?plan=a%26b%3Dc&tariff=yearly");
  });
  it("el listado de planes queda vacío (la ruta pública no lista) y parsePublicProjection es estricta", async () => {
    expect(await createHttpPriceSource().listPlans()).toEqual([]);
    expect(parsePublicProjection({ state: "coming_soon" })).toEqual({ state: "coming_soon" });
    expect(parsePublicProjection("x")).toEqual({ state: "unavailable" });
  });
  it("la compilación normal usa la fuente HTTP y la simulada solo con VITE_PRICE_SIM", () => {
    const c = read("client/src/lib/priceCatalog.ts");
    expect(c).toContain('VITE_PRICE_SIM === "1" ? SIM_SOURCE : HTTP_SOURCE');
    // «conectado» ya no es una constante: depende de que el catálogo de la empresa responda y tenga planes (Fase A)
    expect(c).not.toContain("priceCatalogConnected = true");
    expect(c).toContain("connected: !!data && data.length > 0");
  });
});

describe("punto de carga del proveedor (servidor)", () => {
  afterEach(() => { registerPlanPriceConnections(null); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  const ALL = { PLAN_PRICE_ROUTE: "on", REGISTRY_DATABASE_URL: "mysql://sintetico/r", PLAN_PRICE_CATALOG_DB_URL: "mysql://sintetico/c" } as NodeJS.ProcessEnv;
  const fakeApp = () => { const paths: string[] = []; return { paths, app: { get: ((p: string) => { paths.push(p); }) as never } }; };

  it("sin variables, o con alguna incompleta, no carga nada, no escribe en el registro y no monta", async () => {
    vi.stubEnv("TENANT_MODE", "multi");
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const load = vi.fn();
    for (const env of [{}, { PLAN_PRICE_ROUTE: "off" }, { ...ALL, PLAN_PRICE_ROUTE: "ON" }, { ...ALL, REGISTRY_DATABASE_URL: "" }, { ...ALL, PLAN_PRICE_CATALOG_DB_URL: undefined }]) {
      expect(await loadPlanPriceProvider(env as NodeJS.ProcessEnv, load)).toBe(false);
    }
    expect(load).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
    const f = fakeApp();
    expect(installPlanPriceRoute(f.app, {} as NodeJS.ProcessEnv)).toBe(false);
    expect(f.paths).toEqual([]);
  });
  it("sin modo multi no carga", async () => {
    vi.stubEnv("TENANT_MODE", "single");
    const load = vi.fn();
    expect(await loadPlanPriceProvider(ALL, load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });
  it("con todo en orden registra el proveedor (conexiones sintéticas) y la ruta se monta", async () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const deps = { grants: { listActive: async () => [] } as never, loadSite: async () => ({}) as never };
    const load = async () => ({ planPriceConnectionsFromEnv: () => deps });
    expect(await loadPlanPriceProvider(ALL, load)).toBe(true);
    const f = fakeApp();
    expect(installPlanPriceRoute(f.app, ALL)).toBe(true);
    expect(f.paths).toEqual(["/api/public/plan-price"]);
  });
  it("si la carga falla, no registra, no imprime valores y no monta", async () => {
    vi.stubEnv("TENANT_MODE", "multi");
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await loadPlanPriceProvider(ALL, async () => { throw new Error("mysql://sintetico/r"); })).toBe(false);
    const printed = out.mock.calls.flat().join(" ");
    expect(printed).not.toContain("mysql://");
    const f = fakeApp();
    expect(installPlanPriceRoute(f.app, ALL)).toBe(false);
    expect(f.paths).toEqual([]);
  });
  it("_core/index.ts solo llama al cargador y no importa server/web; el build añade el segundo punto de entrada", () => {
    const idx = read("server/_core/index.ts");
    expect(idx).not.toMatch(/from\s+["'][^"']*\/web\//);
    expect(idx).not.toMatch(/import\(\s*["'][^"']*\/web\//);
    expect(idx.indexOf("await loadPlanPriceProvider()")).toBeGreaterThan(0);
    expect(idx.indexOf("await loadPlanPriceProvider()")).toBeLessThan(idx.indexOf("installPlanPriceRoute(app)"));
    const loader = read("server/dataSources/loadPlanPriceProvider.ts");
    expect(loader).not.toMatch(/from\s+["'][^"']*\/web\//);
    expect(loader).not.toMatch(/import\(\s*["']/);
    expect(read("package.json")).toContain("esbuild server/web/planPriceEntry.ts");
  });
  it("el segundo punto de entrada se empaqueta y exporta solo planPriceConnectionsFromEnv", async () => {
    const root = path.resolve(__dirname, "..");
    const r = await build({ entryPoints: [path.join(root, "server/web/planPriceEntry.ts")], absWorkingDir: root, platform: "node", packages: "external", bundle: true, format: "esm", write: false, outfile: "dist/planPrice.js", logLevel: "silent" });
    expect(r.outputFiles![0].text).toMatch(/export\s*\{[^}]*planPriceConnectionsFromEnv/);
  }, 60_000);
});
