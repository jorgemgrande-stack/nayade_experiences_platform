import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { accentInk, contrastOf, parseSiteAppearance, siteAccentVars, siteAppearanceCss } from "../shared/siteAppearance";
import { brandTokens } from "../shared/loginBrand";

const hex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

describe("texto de los botones de acento: blanco o negro con 4,5:1 (ST-08)", () => {
  it("cualquier acento da al menos 4,5:1 con el texto elegido (barrido RGB)", () => {
    let peor = 99;
    for (let r = 0; r < 256; r += 5) for (let g = 0; g < 256; g += 5) for (let b = 0; b < 256; b += 5) {
      const c = hex(r, g, b);
      peor = Math.min(peor, contrastOf(c, accentInk(c)));
    }
    expect(peor).toBeGreaterThanOrEqual(4.5);
  });
  it("casos conocidos: el rojo de QA y los acentos medios pasan a texto negro; los oscuros siguen en blanco", () => {
    expect(accentInk("#ff3035")).toBe("#000000");
    expect(accentInk("#f97316")).toBe("#000000");
    expect(accentInk("#1f3a5f")).toBe("#ffffff");
    expect(contrastOf("#ff3035", accentInk("#ff3035"))).toBeGreaterThanOrEqual(4.5);
  });
  it("la paleta de la web publica el color del texto del botón de cabecera y del de cookies", () => {
    const a = parseSiteAppearance((k) => ({ site_appearance: "fixed", site_accent_color: "#ff3035" } as Record<string, string>)[k])!;
    const v = siteAccentVars(a);
    expect(v["--cta-fg"]).toBe("#000000");
    expect(v["--brand-accent-foreground"]).toBe("#000000");
    expect(v["--brand-accent"]).toBe("#ff3035"); // el acento de la marca no cambia
    expect(siteAppearanceCss(a)).toContain("--cta-fg:#000000");
  });
  it("sin acento configurado no se publica nada: queda el blanco de siempre", () => {
    const a = parseSiteAppearance((k) => ({ site_appearance: "fixed" } as Record<string, string>)[k])!;
    expect(siteAccentVars(a)).toEqual({});
  });
  it("las webs de empresa sin marca propia reciben el mismo cálculo", () => {
    const t = brandTokens({ neutralSite: true, primaryColor: "#1f3a5f", accentColor: "#f2b705" })!;
    expect(contrastOf(t["--brand-accent"], t["--brand-accent-foreground"])).toBeGreaterThanOrEqual(4.5);
    expect(t["--cta-fg"]).toBe(t["--brand-accent-foreground"]);
  });
  it("el botón de cabecera (7 sitios) y el de cookies usan esas variables, con blanco por defecto", () => {
    const nav = readFileSync("client/src/components/PublicNav.tsx", "utf8").split(/\r?\n/).filter((l) => l.includes('data-chrome="cta"'));
    expect(nav.length).toBe(7);
    for (const l of nav) {
      expect(l).toContain("text-[color:var(--cta-fg,#fff)]");
      expect(l).not.toMatch(/\btext-white\b/);
    }
    const ck = readFileSync("client/src/components/CookieBanner.tsx", "utf8");
    expect(ck).toContain('color: "var(--brand-accent-foreground, #fff)"');
  });
  it("el tema de la empresa fija el texto de cookies junto a su acento", () => {
    const src = readFileSync("client/src/components/TenantTheme.tsx", "utf8");
    expect(src).toContain('"--brand-accent-foreground", accentInk(');
  });
});
