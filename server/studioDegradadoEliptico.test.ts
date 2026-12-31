import { describe, expect, it } from "vitest";
import { gradientCss, normalizeLayers } from "../shared/studio/layers";

const isColor = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const norm = (l: Record<string, unknown>) => normalizeLayers([{ kind: "gradient", color: "#112233", color2: "#445566", opacity: 100, blend: "normal", ...l }], isColor, (u) => String(u))?.[0];

describe("Degradado radial elíptico y paradas (BE-21)", () => {
  it("sin extras el CSS es el de siempre", () => {
    expect(gradientCss("radial", "a", "b", undefined, 10, 20)).toBe("radial-gradient(circle at 10% 20%, a, b)");
    expect(gradientCss(undefined, "a", "b", 90, undefined, undefined)).toBe("linear-gradient(90deg, a, b)");
  });
  it("radios independientes y paradas", () => {
    expect(gradientCss("radial", "a", "b", undefined, 50, 50, { rx: 80, ry: 40, stop1: 10, stop2: 70 })).toBe("radial-gradient(80% 40% at 50% 50%, a 10%, b 70%)");
    expect(gradientCss("linear", "a", "b", 0, undefined, undefined, { stop1: 20, stop2: 80 })).toBe("linear-gradient(0deg, a 20%, b 80%)");
  });
  it("normaliza: radios solo en radial y en pareja; paradas ordenadas y no por defecto", () => {
    expect(norm({ shape: "radial", rx: 80, ry: 40 })).toMatchObject({ rx: 80, ry: 40 });
    expect(norm({ shape: "radial", rx: 80 })?.rx).toBeUndefined();
    expect(norm({ shape: "conic", rx: 80, ry: 40 })?.rx).toBeUndefined();
    expect(norm({ shape: "radial", rx: 5000, ry: 1 })).toMatchObject({ rx: 300, ry: 10 });
    expect(norm({ stop1: 70, stop2: 20 })?.stop1).toBeUndefined();
    expect(norm({ stop1: 0, stop2: 100 })?.stop1).toBeUndefined();
    expect(norm({ stop1: 20, stop2: 90 })).toMatchObject({ stop1: 20, stop2: 90 });
  });
});
