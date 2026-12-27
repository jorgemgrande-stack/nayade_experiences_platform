/** La imagen para compartir (seo_og_image_url) se edita desde Ajustes de marca: clave editable, solo imágenes https o propias, vacía = quitarla. */
import { describe, it, expect } from "vitest";
import { cleanThemeValues, THEME_EDITABLE_KEYS, PUBLIC_THEME_KEYS, ThemeValueError } from "./_core/theme";

describe("imagen para compartir (SEO)", () => {
  it("es un ajuste editable y no se publica en el tema público", () => {
    expect(THEME_EDITABLE_KEYS as readonly string[]).toContain("seo_og_image_url");
    expect(PUBLIC_THEME_KEYS as readonly string[]).not.toContain("seo_og_image_url");
  });
  it("acepta una imagen propia o https y vacío la quita", () => {
    expect(cleanThemeValues({ seo_og_image_url: "/files/01HZX/social.jpg" })).toEqual({ seo_og_image_url: "/files/01HZX/social.jpg" });
    expect(cleanThemeValues({ seo_og_image_url: "https://cdn.example.com/social.jpg" })).toEqual({ seo_og_image_url: "https://cdn.example.com/social.jpg" });
    expect(cleanThemeValues({ seo_og_image_url: "  " })).toEqual({ seo_og_image_url: "" });
  });
  it("rechaza esquemas peligrosos", () => {
    expect(() => cleanThemeValues({ seo_og_image_url: "javascript:alert(1)" })).toThrow(ThemeValueError);
    expect(() => cleanThemeValues({ seo_og_image_url: "data:text/html,x" })).toThrow(ThemeValueError);
  });
});
