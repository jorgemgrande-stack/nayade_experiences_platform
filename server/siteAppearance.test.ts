import { describe, expect, it } from "vitest";
import { buildTheme, cleanThemeValues } from "./_core/theme";
import { applySiteAppearanceHtml, isPanelPath, parseSiteAppearance, siteAppearanceCss } from "../shared/siteAppearance";

const get = (values: Record<string, string>) => (k: string) => values[k];
const DARK = { site_appearance: "fixed", site_bg_color: "#000000", site_text_color: "#ffffff", site_accent_color: "#e30613" };
const INDEX = '<!doctype html>\n<html lang="es">\n<head><meta charset="UTF-8" /></head><body></body></html>';

describe("apariencia de la web pública", () => {
  it("sin ajustes no cambia nada: ni paleta ni opciones nuevas de cabecera", () => {
    const theme = buildTheme(get({ theme_primary_color: "#123456" }), { multi: true });
    expect(theme.appearance).toBeNull();
    expect(theme.header).toMatchObject({ logoOnly: false, showPhone: false, autoContact: true });
  });

  it("la paleta es de la web: no toca los colores del panel ni del acceso", () => {
    const theme = buildTheme(get({ ...DARK, theme_primary_color: "#123456" }), { multi: true });
    expect(theme.primaryColor).toBe("#123456");
    expect(theme.appearance).toMatchObject({ mode: "dark", choice: false, bg: "#000000", accent: "#e30613" });
    expect(theme.login).toEqual(buildTheme(get({ theme_primary_color: "#123456" }), { multi: true }).login);
  });

  it("el CSS solo vale bajo la clase de la web y cubre superficie, cabecera, desplegables y pie", () => {
    const css = siteAppearanceCss(parseSiteAppearance(get({ ...DARK, site_header_bg_color: "#111111", site_footer_bg_color: "#222222" }))!);
    for (const part of ["--background:#000000", "--foreground:#ffffff", "--primary:#e30613", "[data-site-header]", "[data-site-surface]{background:#111111", "html.site-palette footer{background:#222222"]) expect(css).toContain(part);
    for (const rule of css.split("}").filter(Boolean)) expect(rule.split("{")[0].replace(/:is\([^)]*\)/g, "").split(",").every((s) => s.startsWith("html.site-palette"))).toBe(true);
  });

  it("se escribe en el HTML del servidor, con el guion del visitante solo si hay selector", () => {
    const fixed = applySiteAppearanceHtml(INDEX, parseSiteAppearance(get(DARK))!);
    expect(fixed).toContain('<html class="site-palette dark" data-site-mode="dark" lang="es">');
    expect(fixed).toContain('<style id="site-appearance">');
    expect(fixed).not.toContain("<script>");
    expect(applySiteAppearanceHtml(INDEX, parseSiteAppearance(get({ ...DARK, site_appearance: "choice" }))!)).toContain("site-public-choice");
  });

  it("panel y acceso quedan fuera; la vista previa de una página, dentro", () => {
    for (const path of ["/admin", "/admin/cms/marca", "/login", "/recuperar-contrasena"]) expect(isPanelPath(path)).toBe(true);
    for (const path of ["/", "/contacto", "/administracion-de-fincas", "/admin/cms/paginas/vista-previa/inicio"]) expect(isPanelPath(path)).toBe(false);
  });

  it("valida lo que se guarda: colores y opciones de listas cerradas", () => {
    expect(cleanThemeValues({ site_bg_color: "#000", site_header_brand: "logo", site_header_contact: "false" })).toMatchObject({ site_header_brand: "logo" });
    expect(() => cleanThemeValues({ site_bg_color: "red}body{display:none" })).toThrow();
    expect(() => cleanThemeValues({ site_appearance: "auto" })).toThrow();
  });
});
