import { describe, expect, it } from "vitest";
import { normalizeParts, partCssWith, setPartLogo } from "../shared/studio/parts";
import { logoBoxCss, normalizeLogoBox } from "../shared/studio/typography";

const css = (parts: ReturnType<typeof normalizeParts>) => partCssWith(parts!, (k) => ({ sel: `[data-part="${k}"]` }));

describe("ES-001 medidas exactas del logotipo", () => {
  it("acota alto y ancho máximo y rechaza unidades no permitidas", () => {
    expect(normalizeLogoBox({ height: { v: 9999, u: "px" }, maxWidth: { v: 5, u: "%" } })).toEqual({ height: { v: 320, u: "px" }, maxWidth: { v: 10, u: "%" } });
    expect(normalizeLogoBox({ height: { v: 40, u: "vw" } })).toBeUndefined();
    expect(normalizeLogoBox({ height: { v: 40, u: "calc(1px)" } })).toBeUndefined();
  });
  it("genera CSS solo con números y deja intacto lo no configurado", () => {
    expect(logoBoxCss({ height: { v: 48, u: "px" }, maxWidth: { v: 60, u: "%" } })).toBe("height:48px!important;width:auto!important;max-height:none!important;max-width:60%!important;object-fit:contain!important;");
    expect(logoBoxCss(undefined)).toBe("");
    expect(css(normalizeParts({ headerLogo: { size: "m" } }))).not.toContain("object-fit");
  });
  it("el móvil sustituye al base y se conserva al normalizar", () => {
    const parts = normalizeParts({ headerLogo: { logo: { height: { v: 56, u: "px" } }, mobile: { logo: { height: { v: 36, u: "px" } } } } });
    const out = css(parts);
    expect(out).toMatch(/@media \(min-width:1024px\)\{[^}]*height:56px/);
    expect(out).toMatch(/@media \(max-width:767.98px\)\{[^}]*height:36px/);
    expect(normalizeParts(parts)).toEqual(parts);
  });
  it("setPartLogo añade y limpia", () => {
    let b: { parts?: ReturnType<typeof normalizeParts> } = {};
    b = setPartLogo(b, "headerLogo", "tablet", "height", { v: 40, u: "px" });
    expect(b.parts?.headerLogo?.tablet?.logo?.height).toEqual({ v: 40, u: "px" });
    b = setPartLogo(b, "headerLogo", "tablet", "height", undefined);
    expect(b.parts).toBeUndefined();
  });
});
