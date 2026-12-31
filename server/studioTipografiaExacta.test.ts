import { describe, expect, it } from "vitest";
import { normalizeParts, partCss, setPartType } from "../shared/studio/parts";
import { normalizeType, normalizeTypeValue, typeCss } from "../shared/studio/typography";

describe("ES-002 tipografía exacta", () => {
  it("acota valores y descarta lo inválido", () => {
    expect(normalizeType({ fontSize: { v: 5000, u: "px" }, lineHeight: 99, letterSpacing: -5, fontWeight: 1450 })).toEqual({ fontSize: { v: 400, u: "px" }, lineHeight: 3, letterSpacing: -0.1 });
    expect(normalizeTypeValue({ v: 12, u: "calc(1px)" })).toBeUndefined();
    expect(normalizeType({ fontSize: "expression(1)", fontFamily: "x" })).toBeUndefined();
  });
  it("tamaño fluido ordena mínimo y máximo", () => {
    expect(normalizeTypeValue({ min: 3, max: 1 })).toEqual({ min: 1, max: 3 });
    expect(typeCss({ fontSize: { min: 1, max: 3 } })).toMatch(/^font-size:clamp\(1rem,.+,3rem\)!important;$/);
  });
  it("genera CSS solo con números", () => {
    expect(typeCss({ fontSize: { v: 2.5, u: "rem" }, lineHeight: 1.1, letterSpacing: 0.02, fontWeight: 800 })).toBe("font-size:2.5rem!important;line-height:1.1!important;letter-spacing:0.02em!important;font-weight:800!important;");
    expect(typeCss(undefined)).toBe("");
  });
  it("se conserva en parts y la de tableta sustituye a la base", () => {
    const parts = normalizeParts({ title: { type: { fontSize: { v: 3, u: "rem" }, lineHeight: 1.1 }, tablet: { type: { fontSize: { v: 2, u: "rem" } } } } });
    const css = partCss({ id: "b1", parts });
    expect(css).toContain("font-size:3rem");
    expect(css).toMatch(/@media \(min-width:768px\) and \(max-width:1023.98px\)\{[^}]*font-size:2rem[^}]*line-height:1.1/);
    expect(normalizeParts(parts)).toEqual(parts);
  });
  it("páginas sin ajuste no cambian y setPartType limpia", () => {
    expect(partCss({ id: "b1", parts: normalizeParts({ title: { align: "center" } }) })).not.toContain("letter-spacing");
    let b: { parts?: ReturnType<typeof normalizeParts> } = {};
    b = setPartType(b, "title", "mobile", "fontWeight", 700);
    expect(b.parts?.title?.mobile?.type).toEqual({ fontWeight: 700 });
    b = setPartType(b, "title", "mobile", "fontWeight", undefined);
    expect(b.parts).toBeUndefined();
  });
});
