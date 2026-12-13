import { describe, expect, it } from "vitest";
import { CourtesyModuleService, type CourtesyModuleDeps } from "./service";

/** Solo lo que mira `closed`: si la empresa va por esta vía y si el cobro real está habilitado. */
function service(o: { mode: "test" | "live"; liveEnabled?: boolean; courtesy: boolean }) {
  const grant = { family: "core_plan", status: "active", productKey: "enterprise", startsAt: 0, endsAt: null, updatedAt: 0 };
  return new CourtesyModuleService({
    mode: o.mode,
    liveEnabled: o.liveEnabled,
    courtesy: { list: async () => (o.courtesy ? [grant] : []) },
    store: { liveOf: async () => null },
  } as unknown as CourtesyModuleDeps);
}

describe("el panel no ofrece contratar lo que la compra va a rechazar", () => {
  it("en live sin habilitar está cerrada solo para las empresas con plan concedido", async () => {
    expect(await service({ mode: "live", courtesy: true }).closed("empresa-uno")).toBe(true);
    expect(await service({ mode: "live", courtesy: false }).closed("empresa-uno")).toBe(false);
  });

  it("abierta en pruebas y en live habilitado", async () => {
    expect(await service({ mode: "test", courtesy: true }).closed("empresa-uno")).toBe(false);
    expect(await service({ mode: "live", liveEnabled: true, courtesy: true }).closed("empresa-uno")).toBe(false);
  });
});
