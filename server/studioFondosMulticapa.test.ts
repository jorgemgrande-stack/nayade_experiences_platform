import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "../server/_core/pageBlocks";

const text = (extra: object = {}) => ({ id: "b1", type: "text", data: { title: "A", body: "x" }, ...extra });

describe("ES-009 fondos multicapa", () => {
  it("conserva capas válidas y acota opacidad y ángulo", () => {
    const [b] = normalizeBlocks([text({ layers: [{ kind: "color", color: "#112233", opacity: 999, blend: "multiply" }, { kind: "gradient", color: "primary", color2: "#ffffff", angle: 9999, opacity: 1, blend: "overlay" }, { kind: "image", url: "https://example.com/a.jpg", fit: "contain", position: "top", opacity: 50, blend: "normal" }] })]);
    expect(b.layers).toEqual([
      { kind: "color", color: "#112233", opacity: 100, blend: "multiply" },
      { kind: "gradient", color: "primary", color2: "#ffffff", angle: 360, opacity: 1, blend: "overlay" },
      { kind: "image", url: "https://example.com/a.jpg", fit: "contain", position: "top", opacity: 50, blend: "normal" },
    ]);
  });
  it("respeta la opacidad exacta configurada, también 0 % y valores decimales", () => {
    const op = (n: number) => normalizeBlocks([text({ layers: [{ kind: "color", color: "primary", opacity: n, blend: "normal" }] })])[0].layers?.[0].opacity;
    expect([op(1), op(0), op(0.5), op(37.126), op(-4)]).toEqual([1, 0, 0.5, 37.13, 0]);
  });
  it("descarta capas inválidas, colores libres, imágenes no seguras y limita a 5", () => {
    const bad = [{ kind: "color", color: "red;}x{" }, { kind: "evil" }, { kind: "image", url: "javascript:alert(1)" }, { kind: "image", url: "" }];
    const [b] = normalizeBlocks([text({ layers: bad })]);
    expect(b.layers).toBeUndefined();
    const many = Array.from({ length: 9 }, () => ({ kind: "color", color: "primary", opacity: 50, blend: "normal" }));
    expect(normalizeBlocks([text({ layers: many })])[0].layers).toHaveLength(5);
  });
  it("modos de mezcla fuera de la lista vuelven a normal; páginas sin capas no cambian", () => {
    const [b] = normalizeBlocks([text({ layers: [{ kind: "color", color: "primary", opacity: 50, blend: "expression(1)" }] })]);
    expect(b.layers?.[0].blend).toBe("normal");
    expect("layers" in normalizeBlocks([text()])[0]).toBe(false);
  });
});
