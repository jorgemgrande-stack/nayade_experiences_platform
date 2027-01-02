import { describe, expect, it } from "vitest";
import { normalizeLook } from "../shared/studio/look";
import { lookCss } from "../shared/studio/lookCss";

const h = { isColor: (v: unknown) => typeof v === "string" && v.startsWith("#"), safeUrl: () => "" };
const css = (plate: Record<string, unknown>) => lookCss(normalizeLook({ base: { plate: { color: "#111111", x: 0, y: 0, ...plate } } }, h), "b1");

describe("036: placa de tres colores, desenfocada y cónica", () => {
  it("sin las opciones nuevas, el relleno de siempre y sin filtro", () => {
    const out = css({ color2: "#222222" });
    expect(out).not.toContain("filter:blur");
    expect(out).not.toContain("conic");
  });
  it("tercera parada, desenfoque y halo cónico que sobresale", () => {
    expect(css({ color2: "#222222", color3: "#333333", angle: 90, blur: 1 })).toContain("linear-gradient(90deg,");
    const halo = css({ color2: "#222222", shape: "conic", angle: 0, blur: 60, inset: -30 });
    expect(halo).toContain("conic-gradient(from 0deg,");
    expect(halo).toContain("filter:blur(60px)");
    expect(halo).toContain("inset:-30px");
  });
});
