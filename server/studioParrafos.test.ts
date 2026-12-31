import { describe, expect, it } from "vitest";
import { isDeviceKey, normalizeTypo, setTypoProp, typoCss } from "../shared/studio/typo";
import { isPartColor } from "../shared/studio/parts";

const H = { isColor: isPartColor, safeUrl: (v: unknown) => String(v ?? "") };

describe("separación entre párrafos (H75-08)", () => {
  it("se guarda solo en el texto, dentro de límites", () => {
    expect(normalizeTypo({ body: { paragraphGap: { v: 1.5, u: "em" } } }, H)).toEqual({ body: { paragraphGap: { v: 1.5, u: "em" } } });
    expect(normalizeTypo({ body: { paragraphGap: { v: 900, u: "px" } } }, H)).toEqual({ body: { paragraphGap: { v: 96, u: "px" } } });
    expect(normalizeTypo({ title: { paragraphGap: { v: 1, u: "em" }, mobile: { paragraphGap: { v: 1, u: "em" } } } }, H)).toBeUndefined();
  });

  it("actúa entre párrafos seguidos y admite valor propio en móvil", () => {
    expect(isDeviceKey("paragraphGap")).toBe(true);
    let typo = setTypoProp(undefined, "body", "desktop", "paragraphGap", { v: 24, u: "px" }, H);
    typo = setTypoProp(typo, "body", "mobile", "paragraphGap", { v: 12, u: "px" }, H);
    const css = typoCss({ id: "b1", typo });
    expect(css).toContain('[data-qr="b1"] p+p{margin-top:24px!important}');
    expect(css).toContain('[data-qr="b1"] p:has(+p){margin-bottom:0!important}');
    expect(css).toContain('[data-qr="b1"] p+p{margin-top:12px!important}');
  });

  it("sin el ajuste no cambia nada", () => {
    expect(typoCss({ id: "b1", typo: { body: { color: "#000000" } } })).not.toContain("p+p");
  });
});
