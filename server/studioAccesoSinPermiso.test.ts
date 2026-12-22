import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LEGACY_NAV, TASK_NAV } from "../shared/adminNav";
import { STUDIO_NAV_ROLES, studioRouteAccess } from "../shared/studio/routeAccess";

describe("acceso a Studio en la interfaz", () => {
  it("el administrador pasa sin esperar a nada", () => {
    expect(studioRouteAccess({ role: "admin", corporate: undefined, corporateSettled: false })).toBe("allowed");
  });
  it("un rol acotado no ve la cáscara: espera (carga) y luego se le niega", () => {
    expect(studioRouteAccess({ role: "agente", corporate: undefined, corporateSettled: false })).toBe("loading");
    expect(studioRouteAccess({ role: "agente", corporate: { restricted: false }, corporateSettled: true })).toBe("denied");
    expect(studioRouteAccess({ role: "monitor", corporate: undefined, corporateSettled: true })).toBe("denied");
    expect(studioRouteAccess({ role: "readonly", corporate: undefined, corporateSettled: true })).toBe("denied");
    expect(studioRouteAccess({ role: undefined, corporate: undefined, corporateSettled: true })).toBe("denied");
  });
  it("la sesión corporativa con capacidades de Studio sigue entrando", () => {
    expect(studioRouteAccess({ role: "agente", corporate: { restricted: true }, corporateSettled: true })).toBe("allowed");
  });
  it("rol legacy distinto de admin con settings.manage entra, igual que en el servidor", () => {
    const base = { role: "agente", corporate: { restricted: false }, corporateSettled: true, permissionsSettled: true };
    expect(studioRouteAccess({ ...base, permissions: ["settings.manage", "orders.view"] })).toBe("allowed");
    expect(studioRouteAccess({ ...base, permissions: ["orders.view"] })).toBe("denied");
    expect(studioRouteAccess({ ...base, permissions: [] })).toBe("denied");
  });
  it("sin parpadeo: espera a myPermissions antes de negar", () => {
    expect(studioRouteAccess({ role: "agente", corporate: { restricted: false }, corporateSettled: true, permissionsSettled: false })).toBe("loading");
  });
  it("si myPermissions falla no se convierte en «sin acceso»: decide el servidor", () => {
    expect(studioRouteAccess({ role: "agente", corporate: undefined, corporateSettled: true, permissionsSettled: true, permissionsFailed: true })).toBe("allowed");
    expect(studioRouteAccess({ role: "admin", corporate: undefined, corporateSettled: false, permissionsFailed: true })).toBe("allowed");
  });
  it("coincide con los roles de la entrada «Elephant Studio» del menú", () => {
    const studio = TASK_NAV.flatMap((s) => s.items).find((i) => i.href === "/admin/studio");
    expect(studio?.roles).toEqual([...STUDIO_NAV_ROLES]);
    expect(LEGACY_NAV.some((i) => i.href === "/admin/studio")).toBe(false);
  });
  it("StudioPage usa el criterio antes de montar el editor", () => {
    const src = readFileSync("client/src/pages/admin/studio/StudioPage.tsx", "utf8");
    const a = src.indexOf("studioRouteAccess({");
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(src.indexOf("<StudioForLanguage routeSlug"));
    expect(src).toMatch(/data-testid="studio-sin-acceso"/);
  });
});
