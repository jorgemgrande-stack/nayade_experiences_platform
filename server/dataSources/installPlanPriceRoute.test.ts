/**
 * Ruta F — montaje en el servidor: desactivada por defecto y condiciones de activación. Sin bases de datos reales (dependencias
 * inyectadas), sin producción, sin descriptor real.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryDataGrantStore } from "./store";
import { installPlanPriceRoute, registerPlanPriceConnections } from "./installPlanPriceRoute";
import { PLAN_PRICE_PATH } from "./planPriceRoute";
import { SOURCE_DESCRIPTORS } from "./descriptors";

const deps = { grants: new MemoryDataGrantStore(), loadSite: async () => ({ version: "v1", generatedAt: 1, preview: false, catalog: { products: [], promotions: [], capabilities: [] } }) };
const fakeApp = () => { const paths: string[] = []; return { paths, app: { get: ((p: string) => { paths.push(p); }) as never } }; };
const URLS = {};

afterEach(() => { registerPlanPriceConnections(null); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("installPlanPriceRoute: desactivada por defecto", () => {
  it("sin PLAN_PRICE_ROUTE, o con cualquier valor distinto de «on», no monta nada ni escribe en el registro", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    for (const v of [undefined, "", "off", "true", "1", "ON", "yes"]) {
      const f = fakeApp();
      expect(installPlanPriceRoute(f.app, { ...URLS, ...(v === undefined ? {} : { PLAN_PRICE_ROUTE: v }) } as NodeJS.ProcessEnv, deps), String(v)).toBe(false);
      expect(f.paths).toEqual([]);
    }
    expect(out).not.toHaveBeenCalled();
  });
  it("activada pero sin modo multi (single/shadow): no monta, porque no corre el resolvedor de empresa", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (const mode of [undefined, "single", "shadow"]) {
      if (mode) vi.stubEnv("TENANT_MODE", mode); else vi.stubEnv("TENANT_MODE", "");
      const f = fakeApp();
      expect(installPlanPriceRoute(f.app, { ...URLS, PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv, deps)).toBe(false);
      expect(f.paths).toEqual([]);
    }
  });
  it("activada en multi pero sin proveedor de conexiones (estado real hoy): no monta y no imprime valores", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    const out = vi.spyOn(console, "log").mockImplementation(() => {});
    const f = fakeApp();
    expect(installPlanPriceRoute(f.app, { PLAN_PRICE_ROUTE: "on", REGISTRY_DATABASE_URL: "mysql://secreto" } as NodeJS.ProcessEnv)).toBe(false);
    expect(f.paths).toEqual([]);
    expect(JSON.stringify(out.mock.calls)).toContain("missing_connections_provider");
    expect(JSON.stringify(out.mock.calls)).not.toContain("secreto");
  });
  it("con proveedor registrado, «on» y multi: monta con las conexiones del proveedor", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    registerPlanPriceConnections(() => deps);
    const f = fakeApp();
    expect(installPlanPriceRoute(f.app, { PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv)).toBe(true);
    expect(f.paths).toEqual([PLAN_PRICE_PATH]);
  });
  it("con «on», modo multi y dependencias: monta exactamente una ruta GET en la ruta pública", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const f = fakeApp();
    expect(installPlanPriceRoute(f.app, { PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv, deps)).toBe(true);
    expect(f.paths).toEqual([PLAN_PRICE_PATH]);
    expect(SOURCE_DESCRIPTORS.map((s) => [s.key, s.status])).toEqual([["catalogo-planes", "authorized"], ["catalogo-cotizador", "authorized"]]);
  });
});
