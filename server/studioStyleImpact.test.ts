import { describe, expect, it } from "vitest";
import { contrastLevel, paletteContrast, styleUsage } from "../shared/studio/styleImpact";
import type { SiteAppearance } from "../shared/siteAppearance";

const base: SiteAppearance = { choice: false, mode: "light", bg: "#ffffff", text: "#111111", muted: "#6b7280", accent: "#1d4ed8", headerBg: null, headerText: null, footerBg: "#111111", footerText: "#777777" };

describe("ES-027 panel de impacto del estilo global", () => {
  it("niveles de contraste WCAG", () => {
    expect(contrastLevel(21)).toBe("aaa");
    expect(contrastLevel(4.6)).toBe("aa");
    expect(contrastLevel(3.2)).toBe("large");
    expect(contrastLevel(2)).toBe("fail");
  });
  it("evalúa las parejas de la paleta guardada y marca las que no llegan", () => {
    const rows = paletteContrast(base);
    const by = Object.fromEntries(rows.map((r) => [r.id, r.level]));
    expect(by.text).toBe("aaa");
    expect(by.accent).toBe("aa");
    expect(by.footer).toBe("large"); // #777 sobre #111 ≈ 4.1
    expect(paletteContrast(null)).toEqual([]);
    expect(paletteContrast({ ...base, accent: "#ffff66" }).find((r) => r.id === "accent")?.level).toBe("fail");
  });
  it("cuenta bloques que siguen el estilo y los que llevan colores o fuentes propios, también dentro de secciones", () => {
    const pages = [
      { slug: "a", blocks: [{ type: "text", data: {}, style: { background: "none" } }, { type: "cta", data: {}, style: { background: "color", bgColor: "#ff0000" } }, { type: "page_accent", data: { color: "#00ff00" } }] },
      { slug: "b", blocks: [{ type: "section", data: { columns: [[{ type: "text", data: {}, style: { headingFont: "serif" } }, { type: "image", data: {}, style: { textColor: "" } }]] }, style: {} }, { type: "floating", data: {} }] },
    ];
    const u = styleUsage(pages);
    expect(u.pages).toBe(2);
    expect(u.blocks).toBe(5); // text, cta, section, text, image (sin page_accent ni floating)
    expect(u.ownColors).toBe(1);
    expect(u.ownFonts).toBe(1);
    expect(u.following).toBe(3);
    expect(u.pageAccents).toEqual(["a"]);
    expect(u.mostOverridden[0]).toMatchObject({ own: 1 });
  });
  it("sin páginas no rompe", () => {
    expect(styleUsage([])).toMatchObject({ pages: 0, blocks: 0, following: 0 });
  });
});
