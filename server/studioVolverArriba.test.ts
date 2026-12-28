import { describe, expect, it } from "vitest";
import { buildTheme, cleanThemeValues, PUBLIC_THEME_KEYS, THEME_EDITABLE_KEYS, ThemeValueError } from "./_core/theme";

const theme = (vals: Record<string, string>) => buildTheme((k) => vals[k], { multi: true });

describe("ES-019 botón flotante «Volver arriba»", () => {
  it("las claves son editables por la empresa y llegan al tema público", () => {
    for (const k of ["site_back_to_top", "site_back_to_top_side"]) {
      expect(THEME_EDITABLE_KEYS as readonly string[]).toContain(k);
      expect(PUBLIC_THEME_KEYS as readonly string[]).toContain(k);
    }
  });
  it("por defecto está desactivado y a la derecha: las webs existentes no cambian", () => {
    expect(theme({}).backToTop).toEqual({ enabled: false, side: "right" });
  });
  it("activado y a la izquierda", () => {
    expect(theme({ site_back_to_top: "true", site_back_to_top_side: "left" }).backToTop).toEqual({ enabled: true, side: "left" });
  });
  it("valida las opciones (lista cerrada)", () => {
    expect(cleanThemeValues({ site_back_to_top: "true", site_back_to_top_side: "left" })).toEqual({ site_back_to_top: "true", site_back_to_top_side: "left" });
    expect(() => cleanThemeValues({ site_back_to_top: "sí" })).toThrow(ThemeValueError);
    expect(() => cleanThemeValues({ site_back_to_top_side: "centro" })).toThrow(ThemeValueError);
  });
});
