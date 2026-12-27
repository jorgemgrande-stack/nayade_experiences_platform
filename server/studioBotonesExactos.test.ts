import { describe, expect, it } from "vitest";
import { normalizeParts, partCssWith, setPartButton } from "../shared/studio/parts";
import { buttonCss, normalizeButton } from "../shared/studio/buttonStyle";

const isColor = (v: unknown): v is string => typeof v === "string" && (/^#[0-9a-f]{6}$/i.test(v) || v === "primary");
const css = (parts: ReturnType<typeof normalizeParts>) => partCssWith(parts!, (k) => ({ sel: `[data-part="${k}"]`, btn: `a:has(>[data-part="${k}"])` }));

describe("ES-011 botones exactos", () => {
  it("acota números y rechaza valores no permitidos", () => {
    expect(normalizeButton({ variant: "evil", radius: 5000, borderWidth: 99, padX: -4, padY: 999, borderColor: "red;}" }, isColor)).toEqual({ radius: 999, borderWidth: 8, padX: 0, padY: 48 });
    expect(normalizeButton({ radius: 70 }, isColor)).toEqual({ radius: 64 });
  });
  it("contorno, transparente y ancho completo generan CSS acotado", () => {
    expect(buttonCss({ variant: "outline", borderWidth: 2, borderColor: "#112233" }, (c) => c)).toBe("background-color:transparent!important;border-style:solid!important;border-width:2px!important;border-style:solid!important;border-color:#112233!important;");
    expect(buttonCss({ variant: "ghost", borderColor: "#112233" }, (c) => c)).not.toContain("#112233");
    expect(buttonCss({ fullWidth: true }, (c) => c)).toContain("width:100%!important");
    expect(buttonCss(undefined, (c) => c)).toBe("");
  });
  it("solo afecta a partes de botón y el móvil sustituye al base", () => {
    const parts = normalizeParts({ buttonLabel: { button: { radius: 12, padX: 24 }, mobile: { button: { fullWidth: true } } }, title: { button: { radius: 12 } } });
    const out = css(parts);
    expect(out).toMatch(/a:has\(>\[data-part="buttonLabel"\]\)\{[^}]*border-radius:12px/);
    expect(out).toMatch(/\(max-width:767.98px\)\{[^@]*width:100%/);
    expect(out).not.toMatch(/\[data-part="title"\]\{[^}]*border-radius/);
    expect(normalizeParts(parts)).toEqual(parts);
  });
  it("sin configurar no cambia nada y setPartButton limpia", () => {
    expect(css(normalizeParts({ buttonLabel: { bg: "#112233" } }))).not.toContain("padding-left");
    let b: { parts?: ReturnType<typeof normalizeParts> } = {};
    b = setPartButton(b, "buttonLabel", "tablet", "radius", 8);
    expect(b.parts?.buttonLabel?.tablet?.button).toEqual({ radius: 8 });
    b = setPartButton(b, "buttonLabel", "tablet", "radius", undefined);
    expect(b.parts).toBeUndefined();
  });
});
