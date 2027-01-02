import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { gradientCss, stopColor } from "../shared/studio/layers";
import { lookCss } from "../shared/studio/lookCss";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { title: "A", body: "x" }, ...extra });

describe("transparencia por parada en degradados de capa", () => {
  const layer = (extra: object) => normalizeBlocks([text({ layers: [{ kind: "gradient", color: "primary", color2: "#ffffff", opacity: 100, blend: "normal", ...extra }] })])[0].layers![0];
  it("conserva y acota la opacidad de cada color; opaco no se guarda", () => {
    expect(layer({ a1: 40, a2: -5 })).toMatchObject({ a1: 40, a2: 0 });
    const opaque = layer({ a1: 100, a2: "x" });
    expect("a1" in opaque || "a2" in opaque).toBe(false);
  });
  it("sin opacidad el CSS es el de siempre; con ella usa color-mix", () => {
    expect(stopColor("var(--primary)", undefined)).toBe("var(--primary)");
    expect(gradientCss("radial", stopColor("#112233", 50), stopColor("#112233", 0), 0, 50, 50))
      .toBe("radial-gradient(circle at 50% 50%, color-mix(in srgb, #112233 50%, transparent), color-mix(in srgb, #112233 0%, transparent))");
  });
});

describe("no recortar el bloque", () => {
  it("solo guarda `true`", () => {
    const [b] = normalizeBlocks([text({ unclip: true })]);
    expect((rowToBlock(blockToRowData(b)) as { unclip?: boolean }).unclip).toBe(true);
    for (const v of [false, "true", 1]) expect("unclip" in normalizeBlocks([text({ unclip: v })])[0]).toBe(false);
  });
});

describe("opacidad en «Bordes por lado»", () => {
  it("llega al CSS publicado", () => {
    const [b] = normalizeBlocks([text({ look: { base: { border: { top: { w: 2, style: "solid", color: "#112233", alpha: 40 } } } } })]);
    expect(lookCss(b.look, "b1")).toContain("border-top:2px solid color-mix(in srgb, #112233 40%, transparent)");
  });
});

describe("sombra interior sobre las capas y el fondo", () => {
  const shadow = { x: 0, y: 0, blur: 20, spread: 0, color: "#112233", alpha: 100, inset: true };
  const css = (extra: object) => lookCss(normalizeBlocks([text({ look: { base: { shadows: [{ ...shadow, ...extra }] } } })])[0].look, "b1");
  it("sin marcar, el CSS es el de siempre", () => {
    expect(css({})).toBe('[data-lk="b1"]{box-shadow:inset 0px 0px 20px 0px #112233}');
    expect(css({ above: "si" })).toBe(css({}));
  });
  it("marcada, pasa al elemento propio y no se duplica en el bloque", () => {
    expect(css({ above: true })).toBe('[data-lk="b1"]{box-shadow:none}[data-lk="b1"] [data-lk-inset="b1"]{box-shadow:inset 0px 0px 20px 0px #112233}');
  });
});
