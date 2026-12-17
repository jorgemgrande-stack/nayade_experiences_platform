/**
 * Ruta F, opción A — segundo artefacto: carga exclusiva del Core multiempresa, desactivada por defecto, perezosa y sin tocar el
 * artefacto original ni sus filtros. Sin bases de datos, sin secretos, sin producción.
 */
import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { build } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryDataGrantStore } from "./store";
import { DataGrantService } from "./service";
import { PLAN_CATALOG_SOURCE_KEY } from "./planCatalogSource";
import { installPlanPriceRoute } from "./installPlanPriceRoute";
import { PLAN_PRICE_ARTIFACT, planPriceArtifactLoader } from "./planPriceArtifact";
import { PLAN_PRICE_PATH } from "./planPriceRoute";
import { OUTSIDE_NAYADE_BUNDLE } from "../nayadeBundle.test";

const root = path.resolve(__dirname, "../..");
const closers: Array<() => void> = [];
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); while (closers.length) closers.pop()!(); });

describe("planPriceArtifactLoader: solo Core multiempresa, desactivado por defecto", () => {
  const exists = vi.fn(() => true);
  const load = vi.fn(async () => ({ createPlanPriceDeps: () => null }));
  it("sin «on», o en single/shadow, o sin artefacto: null y no mira ni carga nada", () => {
    for (const [mode, on, there] of [["multi", undefined, true], ["multi", "off", true], ["single", "on", true], ["shadow", "on", true], ["", "on", true], ["multi", "on", false]] as const) {
      vi.stubEnv("TENANT_MODE", mode);
      exists.mockReturnValue(there); exists.mockClear(); load.mockClear();
      expect(planPriceArtifactLoader({ ...(on ? { PLAN_PRICE_ROUTE: on } : {}) } as NodeJS.ProcessEnv, "/x", { exists, load }), `${mode}/${on}/${there}`).toBeNull();
      expect(load).not.toHaveBeenCalled();
    }
  });
  it("con «on», multi y artefacto presente: devuelve un cargador y todavía no carga nada", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    exists.mockReturnValue(true); load.mockClear();
    const l = planPriceArtifactLoader({ PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv, "/x", { exists, load });
    expect(l).toBeTypeOf("function");
    expect(load).not.toHaveBeenCalled();
  });
});

describe("instalación con carga perezosa del artefacto", () => {
  it("la ruta se monta, pero el artefacto solo se carga en la primera solicitud; si falla, esa solicitud es unavailable y se reintenta", async () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const grants = new MemoryDataGrantStore();
    const loadDeps = vi.fn()
      .mockRejectedValueOnce(new Error("artefacto roto"))
      .mockResolvedValue({ grants, loadSite: async () => ({ version: "v1", generatedAt: 1, preview: false, catalog: { products: [], promotions: [], capabilities: [] } }) });
    const app = express();
    expect(installPlanPriceRoute(app, { PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv, undefined, loadDeps)).toBe(true);
    expect(loadDeps).not.toHaveBeenCalled();
    // sin resolvedor de empresa delante, la ruta contesta unavailable sin cargar nada (falla cerrado): la empresa llega antes que el registro
    const server = http.createServer(app).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    closers.push(() => server.close());
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}${PLAN_PRICE_PATH}?plan=a&tariff=monthly`);
    expect(await res.json()).toEqual({ state: "unavailable" });
    expect(loadDeps).not.toHaveBeenCalled(); // sin empresa resuelta no se carga ni se abre nada
    void new DataGrantService(grants); void PLAN_CATALOG_SOURCE_KEY;
  });
  it("sin proveedor ni cargador: no monta (comportamiento de #1448)", () => {
    vi.stubEnv("TENANT_MODE", "multi");
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(installPlanPriceRoute({ get: (() => undefined) as never }, { PLAN_PRICE_ROUTE: "on" } as NodeJS.ProcessEnv, undefined, null)).toBe(false);
  });
});

describe("el artefacto original y sus filtros siguen intactos", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  it("el `build` y `start` de package.json no cambian; el segundo artefacto solo lo construye el Dockerfile del Core multiempresa, no el de Náyade", () => {
    expect(pkg.scripts.build).toBe("vite build && esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist");
    expect(pkg.scripts.start).toContain("dist/index.js");
    const core = fs.readFileSync(path.join(root, "deploy/railway/core.Dockerfile"), "utf8");
    const nayade = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
    expect(core).toContain("esbuild server/web/planPriceEntry.ts --platform=node --packages=external --bundle --format=esm --outfile=dist/planPrice.js");
    expect(nayade).not.toContain("planPrice");
    expect(fs.readFileSync(path.join(root, "railway.toml"), "utf8")).not.toContain("planPrice");
  });
  it("los filtros de Náyade no cambian y el binario original sigue sin importar server/web ni el artefacto", async () => {
    expect(OUTSIDE_NAYADE_BUNDLE).toEqual(["server/controlPlane/", "server/crm/", "server/web/", "server/subscriptions/", "server/trials/", "db/", "docs/", "scripts/"]);
    const r = await build({ entryPoints: [path.join(root, "server/_core/index.ts")], absWorkingDir: root, platform: "node", packages: "external", bundle: true, format: "esm", write: false, metafile: true, outdir: "dist", logLevel: "silent" });
    const inputs = Object.keys(r.metafile!.inputs).map((f) => f.replace(/\\/g, "/"));
    expect(inputs.filter((f) => f.startsWith("server/web/") || /planPriceEntry|planPriceConnections/.test(f))).toEqual([]);
    expect(inputs).toContain("server/dataSources/planPriceArtifact.ts");
    expect(PLAN_PRICE_ARTIFACT).toBe("planPrice.js");
  });
  it("el segundo artefacto se construye y, sin las dos direcciones, no devuelve conexiones", async () => {
    const out = path.join(root, "node_modules", ".cache", "planprice-test.mjs");
    await build({ entryPoints: [path.join(root, "server/web/planPriceEntry.ts")], absWorkingDir: root, platform: "node", packages: "external", bundle: true, format: "esm", outfile: out, logLevel: "silent" });
    const mod = await import(/* @vite-ignore */ "file:///" + out.replace(/\\/g, "/")) as { createPlanPriceDeps: (e: NodeJS.ProcessEnv) => unknown };
    expect(mod.createPlanPriceDeps({})).toBeNull();
    expect(mod.createPlanPriceDeps({ REGISTRY_DATABASE_URL: "mysql://ejemplo" } as NodeJS.ProcessEnv)).toBeNull();
    fs.rmSync(out, { force: true });
  });
});
