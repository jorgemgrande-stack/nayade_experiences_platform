import { describe, expect, it } from "vitest";
import { isRouteActive, isToggleOnly, nextMenuIndex, ownMenuUrl } from "../client/src/lib/navMenu";

describe("navMenu", () => {
  it("ownMenuUrl normaliza null, vacío y espacios", () => {
    expect(ownMenuUrl(null)).toBe("");
    expect(ownMenuUrl(undefined)).toBe("");
    expect(ownMenuUrl("   ")).toBe("");
    expect(ownMenuUrl(" /precios ")).toBe("/precios");
  });
  it("grupo con hijos y sin URL solo despliega", () => {
    expect(isToggleOnly("", true)).toBe(true);
    expect(isToggleOnly("  ", true)).toBe(true);
    expect(isToggleOnly("/precios", true)).toBe(false);
    expect(isToggleOnly("", false)).toBe(false);
  });
  it("un grupo sin URL no marca ruta activa (nunca equivale a /)", () => {
    expect(isRouteActive("/precios", "")).toBe(false);
    expect(isRouteActive("/precios/x", "/precios")).toBe(true);
  });
  it("flechas circulares, Home y End", () => {
    expect(nextMenuIndex(-1, 3, "ArrowDown")).toBe(0);
    expect(nextMenuIndex(-1, 3, "ArrowUp")).toBe(2);
    expect(nextMenuIndex(2, 3, "ArrowDown")).toBe(0);
    expect(nextMenuIndex(0, 3, "ArrowUp")).toBe(2);
    expect(nextMenuIndex(1, 3, "Home")).toBe(0);
    expect(nextMenuIndex(1, 3, "End")).toBe(2);
    expect(nextMenuIndex(0, 0, "ArrowDown")).toBe(-1);
  });
});
