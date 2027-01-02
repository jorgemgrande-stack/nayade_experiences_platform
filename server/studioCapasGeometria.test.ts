import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { gradientCss, stopColor } from "../shared/studio/layers";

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
