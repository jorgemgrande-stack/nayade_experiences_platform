import { describe, it, expect } from "vitest";
import { MODULE_CAPABILITY } from "../../shared/zadarma";
import { TELEPHONY_MODULE } from "../../shared/zadarmaModuleContract";

describe("contrato de módulo de Telefonía para Mi Big Elephant", () => {
  it("usa solo capacidades existentes del conector y no se anuncia como disponible para clientes", () => {
    const caps = new Set([...Object.values(MODULE_CAPABILITY), "phone"]);
    for (const c of TELEPHONY_MODULE.requiresAnyCapability) expect(caps.has(c)).toBe(true);
    expect(TELEPHONY_MODULE.availability).toBe("internal");
  });
  it("las rutas son internas del administrador y los costes externos los paga la empresa", () => {
    for (const p of [TELEPHONY_MODULE.basePath, TELEPHONY_MODULE.setupPath, ...TELEPHONY_MODULE.subRoutes]) expect(p).toMatch(/^\/admin\//);
    expect(TELEPHONY_MODULE.externalCosts.join(" ")).toMatch(/propia empresa/);
  });
});
