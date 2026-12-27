import { describe, expect, it } from "vitest";
import { loadPlanPriceProvider } from "./loadPlanPriceProvider";
import { planPriceConnectionsProvider } from "./installPlanPriceRoute";
import { planPriceConnectionsFromEnv } from "../web/planPriceConnections";

/** El proveedor se llama en cada petición pública de precios: no puede abrir pools nuevos cada vez (agotaría MySQL). */
describe("precios: los pools de solo lectura se crean una sola vez", () => {
  it("cien peticiones reutilizan los mismos dos pools", async () => {
    let created = 0;
    const env = { PLAN_PRICE_ROUTE: "on", TENANT_MODE: "multi", REGISTRY_DATABASE_URL: "mysql://x@localhost/r", PLAN_PRICE_CATALOG_DB_URL: "mysql://x@localhost/c" } as unknown as NodeJS.ProcessEnv;
    const previous = process.env.TENANT_MODE;
    process.env.TENANT_MODE = "multi";
    try {
      const ok = await loadPlanPriceProvider(env, async () => ({
        planPriceConnectionsFromEnv: (e) => planPriceConnectionsFromEnv(e, { createPool: () => { created++; return {} as never; } }),
      }));
      expect(ok).toBe(true);
      const provider = planPriceConnectionsProvider()!;
      const first = provider();
      for (let i = 0; i < 100; i++) expect(provider()).toBe(first);
      expect(created).toBe(2);
    } finally {
      if (previous === undefined) delete process.env.TENANT_MODE;
      else process.env.TENANT_MODE = previous;
    }
  });
});
