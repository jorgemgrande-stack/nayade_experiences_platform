import { describe, expect, it } from "vitest";
import { routeAccess, TASK_NAV } from "../shared/adminNav";

describe("Dominio propio, en cualquier plan", () => {
  it("la página se abre aunque el plan no incluya ninguna capacidad; el resto de configuración sigue igual", () => {
    expect(routeAccess("/admin/configuracion/dominios", () => null)).toBe("allowed");
    expect(routeAccess("/admin/configuracion/marca", () => null)).toBe("not_included");
    expect(routeAccess("/admin/configuracion", () => null)).toBe("not_included");
  });

  it("la entrada del menú no depende del plan y sigue siendo solo de la administración", () => {
    const item = TASK_NAV.flatMap((s) => s.items).find((i) => i.key === "t-dominios")!;
    expect(item.capabilities).toBeUndefined();
    expect(item.roles).toEqual(["admin"]);
  });
});
