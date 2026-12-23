/**
 * Aislamiento del modo real por empresa: con ZADARMA_MODE=live GLOBAL, solo las empresas autorizadas (ZADARMA_PILOT_TENANTS,
 * acotadas por la configuración central del operador) hablan con el proveedor real; las demás quedan APAGADAS (ni simulado con
 * datos ficticios, ni claves de su bóveda, ni red). Sin red real: la bóveda es un doble que cuenta las lecturas.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const vault = vi.hoisted(() => ({ resolves: 0 }));
vi.mock("../_core/credentials/runtime", () => ({
  getVault: () => ({
    resolve: async () => { vault.resolves++; return { userKey: "ci-only-placeholder-key", userSecret: "ci-only-placeholder-secret" }; },
    save: async () => {}, clear: async () => {},
  }),
}));
import { runWithTenant } from "../_core/tenant";
import { setCentralReader } from "./centralConfig";
import { realActionsOpen, zadarmaDeps, zadarmaMode } from "./runtime";

const env = { ...process.env };
beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "live";
  process.env.ZADARMA_PILOT_TENANTS = "big-elephant";
  delete process.env.ZADARMA_REAL_ACTIONS;
  vault.resolves = 0;
  setCentralReader(async () => null);
});
afterEach(() => { process.env = { ...env }; setCentralReader(null); vi.restoreAllMocks(); });

describe("modo real solo para empresas autorizadas", () => {
  it("la empresa piloto está en modo real y las demás apagadas", () => {
    expect(runWithTenant("big-elephant", () => zadarmaMode())).toBe("live");
    expect(runWithTenant("otra-empresa", () => zadarmaMode())).toBe("off");
  });

  it("otra empresa con live global no lee su bóveda ni llama al proveedor real", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("red prohibida en la prueba"));
    await runWithTenant("otra-empresa", async () => {
      const d = zadarmaDeps();
      expect(d.mode()).toBe("simulated");
      expect(await d.hasCredentials()).toBe(false);
      await expect(d.api()).rejects.toThrow();
      await expect(d.catalogApi()).resolves.toBeNull();
      await expect(d.partnerApi()).resolves.toBeNull();
      expect(await d.webhookSecret()).toBeUndefined();
      expect(d.realActionsOpen()).toBe(false);
    });
    expect(vault.resolves).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("la empresa piloto sí resuelve sus claves (las acciones con coste siguen cerradas sin la barrera global)", async () => {
    await runWithTenant("big-elephant", async () => {
      const d = zadarmaDeps();
      expect(d.mode()).toBe("live");
      expect(await d.hasCredentials()).toBe(true);
      expect(d.realActionsOpen()).toBe(false);
    });
  });

  it("la configuración central del operador puede retirar a la empresa piloto; si no se puede leer, se cierra", async () => {
    setCentralReader(async () => ({ mode: "live", modalities: ["existing_account"], orderingCountries: [], partnerPublicUrl: null, pilotTenants: [] }));
    const { loadCentralConfig } = await import("./centralConfig");
    await loadCentralConfig();
    expect(runWithTenant("big-elephant", () => zadarmaMode())).toBe("off");
    setCentralReader(async () => "unavailable");
    await loadCentralConfig();
    expect(runWithTenant("big-elephant", () => zadarmaMode())).toBe("off");
    expect(runWithTenant("big-elephant", () => realActionsOpen())).toBe(false);
  });
});
