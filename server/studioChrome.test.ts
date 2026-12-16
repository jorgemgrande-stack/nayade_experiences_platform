/**
 * Elephant Studio › partes de la cabecera y el pie (logotipo, navegación, teléfono, botón, enlaces): ajustes de toda la web
 * validados por el servidor, hoja de estilos generada solo de listas cerradas y nada que cambie si no hay ajustes.
 */
import { describe, expect, it } from "vitest";
import { buildTheme, cleanThemeValues } from "./_core/theme";
import { CHROME_PARTS, chromeCss, parseChromeParts, serializeChromeParts } from "../shared/studio/chrome";
import { resetPartStyle, setPartColor, setPartDevice, setPartExtra } from "../shared/studio/parts";
import type { PageBlock } from "../shared/pageBlocks";

const theme = (vals: Record<string, string>) => buildTheme((k) => vals[k], { multi: true });
const base = () => ({ id: "chrome", type: "text", data: {} }) as unknown as PageBlock;

describe("partes de cabecera y pie", () => {
  it("sin ajustes no se genera nada y el tema trae null: la web se ve igual", () => {
    expect(chromeCss(undefined)).toBe("");
    expect(theme({}).chromeParts).toBeNull();
    expect(parseChromeParts("")).toBeUndefined();
    expect(parseChromeParts("no es json")).toBeUndefined();
  });

  it("se guardan solo claves y valores conocidos; lo demás se descarta", () => {
    const raw = JSON.stringify({
      headerNav: { color: "primary", weight: "bold", mobile: { size: "s" }, evil: "x" },
      headerLogo: { desktop: 1, size: "l", mobile: { size: "s" } },
      footerLinks: { color: "red; background:url(x)" },
      otraCosa: { color: "primary" },
    });
    const out = parseChromeParts(raw)!;
    expect(Object.keys(out).sort()).toEqual(["headerLogo", "headerNav"]);
    expect(out.headerNav).toEqual({ color: "primary", weight: "bold", mobile: { size: "s" } });
    expect(cleanThemeValues({ site_chrome_parts: raw }).site_chrome_parts).toBe(serializeChromeParts(out));
    expect(cleanThemeValues({ site_chrome_parts: "{}" }).site_chrome_parts).toBe("");
    expect(() => cleanThemeValues({ site_chrome_parts: "x".repeat(2100) })).toThrow();
    expect(() => cleanThemeValues({ site_footer_text: "x".repeat(700) })).toThrow();
    expect(theme({ site_chrome_parts: raw }).chromeParts).toEqual(out);
  });

  it("la hoja de estilos apunta a los elementos de cada parte, con ajustes por dispositivo y estados", () => {
    let b = base();
    b = setPartColor(b, "headerNav", "accent");
    b = setPartExtra(b, "headerNav", "weight", "bold");
    b = setPartDevice(b, "headerNav", "mobile", "size", "s");
    b = setPartDevice(b, "headerLogo", "desktop", "size", "l");
    b = setPartDevice(b, "headerLogo", "mobile", "size", "s");
    b = setPartExtra(b, "headerCta", "bg", "primary");
    b = setPartExtra(b, "headerCta", "hoverBg", "accent");
    b = setPartExtra(b, "headerPhone", "hoverColor", "#112233");
    b = setPartColor(b, "footerLinks", "#445566");
    const css = chromeCss(b.parts);
    expect(css).toContain(':is(header nav a, header nav button, header [data-chrome="nav"]){color:var(--accent)!important}');
    expect(css).toContain("font-weight:700!important");
    expect(css).toMatch(/max-width:767\.98px\)\{.*?:is\(header nav a, header nav button, header \[data-chrome="nav"\]\)\{font-size:/);
    expect(css).toMatch(/min-width:1024px\)\{.*?:is\(header img\)\{height:4rem!important/);
    expect(css).toMatch(/max-width:767\.98px\)\{.*?:is\(header img\)\{height:2\.25rem!important/);
    expect(css).toContain(':is(header [data-chrome="cta"]){background-color:var(--primary)!important');
    expect(css).toContain(':is(header [data-chrome="cta"]):is(:hover,:focus-visible){background-color:var(--accent)!important');
    expect(css).toContain(':is(header a[href^="tel:"]):is(:hover,:focus-visible){color:#112233!important}');
    expect(css).toContain("{color:#445566!important}");
    expect(css).not.toMatch(/[<>]|javascript|url\(/);
  });

  it("restablecer devuelve la parte a lo de serie y vuelve a no generar nada", () => {
    let b = setPartColor(base(), "headerNav", "accent");
    b = resetPartStyle(b, "headerNav");
    expect(chromeCss(b.parts)).toBe("");
    expect(CHROME_PARTS.map((p) => p.key)).toEqual(["headerCta", "headerPhone", "headerNav", "headerLogo", "footerContact", "footerLinks"]);
  });
});

describe("renderizado inicial del servidor", () => {
  it("escribe la hoja de cabecera y pie en el HTML; sin ajustes, el HTML no cambia ni un byte", async () => {
    const { applyChromeHtml } = await import("../shared/studio/chrome");
    const html = "<html><head><title>x</title></head><body></body></html>";
    expect(applyChromeHtml(html, undefined)).toBe(html);
    const out = applyChromeHtml(html, setPartColor(base(), "headerNav", "accent").parts);
    expect(out).toContain('<style id="site-chrome-parts">:is(header nav a, header nav button, header [data-chrome="nav"]){color:var(--accent)!important}</style></head>');
    expect(out.replace(/<style id="site-chrome-parts">.*?<\/style>/, "")).toBe(html);
  });
});
