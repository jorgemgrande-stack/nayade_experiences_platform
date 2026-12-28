import { describe, expect, it } from "vitest";
import { buildTheme, cleanThemeValues, THEME_EDITABLE_KEYS, PUBLIC_THEME_KEYS, ThemeValueError } from "./_core/theme";

const get = (o: Record<string, string>) => (k: string) => o[k];

describe("ES-001 logotipo del panel", () => {
  it("vacío: no hay logotipo propio del panel y el público no cambia", () => {
    const t = buildTheme(get({ brand_logo_url: "https://cdn.example.com/publico.png" }), { multi: true });
    expect(t.panelLogoUrl).toBeNull();
    expect(t.logoUrl).toBe("https://cdn.example.com/publico.png");
  });
  it("con valor: logotipo propio del panel; el público sigue igual", () => {
    const t = buildTheme(get({ brand_logo_url: "https://cdn.example.com/publico.png", panel_logo_url: "https://cdn.example.com/panel.png" }), { multi: true });
    expect(t.panelLogoUrl).toBe("https://cdn.example.com/panel.png");
    expect(t.logoUrl).toBe("https://cdn.example.com/publico.png");
  });
  it("solo admite direcciones de imagen https seguras", () => {
    expect(buildTheme(get({ panel_logo_url: "javascript:alert(1)" }), { multi: true }).panelLogoUrl).toBeNull();
    expect(() => cleanThemeValues({ panel_logo_url: "javascript:alert(1)" })).toThrow(ThemeValueError);
    expect(cleanThemeValues({ panel_logo_url: "" })).toEqual({ panel_logo_url: "" });
  });
  it("es editable y se publica como clave del tema", () => {
    expect(THEME_EDITABLE_KEYS as readonly string[]).toContain("panel_logo_url");
    expect(PUBLIC_THEME_KEYS as readonly string[]).toContain("panel_logo_url");
  });
  it("cada empresa lee solo sus propios ajustes (aislamiento)", () => {
    const a = buildTheme(get({ panel_logo_url: "https://a.example/logo.png" }), { multi: true });
    const b = buildTheme(get({}), { multi: true });
    expect(a.panelLogoUrl).toBe("https://a.example/logo.png");
    expect(b.panelLogoUrl).toBeNull();
  });
});
