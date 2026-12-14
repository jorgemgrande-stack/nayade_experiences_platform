import { describe, expect, it } from "vitest";
import { buildTheme, cleanThemeValues } from "./_core/theme";
import { parseSiteFonts, siteFontsCss } from "../shared/siteFonts";

const get = (values: Record<string, string>) => (k: string) => values[k];

describe("fuentes de la web pública", () => {
  it("sin elegir, nada cambia; la elección no altera la apariencia de colores", () => {
    expect(buildTheme(get({}), { multi: true }).fonts).toBeNull();
    const theme = buildTheme(get({ site_font_heading: "playfair" }), { multi: true });
    expect(theme.fonts?.heading).toContain("Playfair");
    expect(theme.appearance).toBeNull();
  });

  it("titulares y cuerpo por separado, solo en la web y por debajo de la fuente del bloque", () => {
    const css = siteFontsCss(parseSiteFonts(get({ site_font_heading: "montserrat", site_font_body: "inter" }))!);
    expect(css).toContain("@layer components{[data-site-root]{font-family:'Inter'");
    expect(css).toContain(".font-heading){font-family:'Montserrat'");
  });

  it("solo admite fuentes del catálogo", () => {
    expect(() => cleanThemeValues({ site_font_body: "x';}body{display:none" })).toThrow();
    expect(cleanThemeValues({ site_font_body: "dm-sans", site_font_heading: "" })).toMatchObject({ site_font_body: "dm-sans" });
  });
});
