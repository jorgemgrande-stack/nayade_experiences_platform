import { describe, expect, it } from "vitest";
import { normalizeParts, partCss, setPartFx } from "../shared/studio/parts";
import { normalizeFx, normalizeTransform } from "../shared/studio/visualFx";

const isColor = (v: unknown): v is string => typeof v === "string" && (/^#[0-9a-f]{6}$/i.test(v) || v === "foreground");

describe("ES-015/016/018 efectos visuales exactos", () => {
  it("acota sombra y transformación y descarta lo inválido", () => {
    const fx = normalizeFx({ shadow: { x: 999, y: -999, blur: 9999, spread: 999, alpha: 5, color: "red;}body{x:y" }, transform: { rotate: 999, scale: 99, x: 9999, y: -9999 }, underline: "evil" }, isColor);
    expect(fx?.shadow).toEqual({ x: 100, y: -100, blur: 200, spread: 100, alpha: 1, color: "foreground" });
    expect(fx?.transform).toEqual({ rotate: 180, scale: 2, x: 200, y: -200 });
    expect(fx?.underline).toBeUndefined();
    expect(normalizeTransform({ rotate: 0, scale: 1 })).toBeUndefined();
  });
  it("sombra de texto sin dispersión; de caja con ella", () => {
    const text = partCss({ id: "b1", parts: normalizeParts({ title: { fx: { shadow: { x: 1, y: 2, blur: 3, spread: 9, alpha: 0.5, color: "#112233" } } } }) });
    expect(text).toContain("text-shadow:1px 2px 3px color-mix(in srgb,#112233 50%,transparent)");
    const box = partCss({ id: "b1", parts: normalizeParts({ imageUrl: { fx: { shadow: { x: 1, y: 2, blur: 3, spread: 9, alpha: 0.5, color: "primary", inset: true } } } }) });
    expect(box).toContain("box-shadow:inset 1px 2px 3px 9px color-mix(in srgb,var(--primary) 50%,transparent)");
  });
  it("transformación y subrayado de enlaces; el móvil sustituye al base", () => {
    const parts = normalizeParts({ title: { fx: { transform: { rotate: -3, scale: 1.1 }, underline: "hover" }, mobile: { fx: { underline: "none" } } } });
    const css = partCss({ id: "b1", parts });
    expect(css).toContain("transform:rotate(-3deg) scale(1.1)!important;transform-origin:center!important;");
    expect(css).toMatch(/\(min-width:1024px\)\{[^@]*a:is\(:hover,:focus-visible\)\{text-decoration:underline/);
    expect(css).toMatch(/\(max-width:767.98px\)\{[^@]*text-decoration:none/);
    expect(normalizeParts(parts)).toEqual(parts);
  });
  it("sin configurar no cambia nada y setPartFx limpia", () => {
    expect(partCss({ id: "b1", parts: normalizeParts({ title: { align: "center" } }) })).not.toMatch(/shadow|transform|text-decoration/);
    let b: { parts?: ReturnType<typeof normalizeParts> } = {};
    b = setPartFx(b, "title", "tablet", "underline", "always");
    expect(b.parts?.title?.tablet?.fx).toEqual({ underline: "always" });
    b = setPartFx(b, "title", "tablet", "underline", undefined);
    expect(b.parts).toBeUndefined();
  });
});
