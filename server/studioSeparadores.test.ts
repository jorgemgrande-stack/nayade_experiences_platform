import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "../server/_core/pageBlocks";
import { DIVIDER_PATHS, DIVIDER_SHAPES, normalizeDivider, setDivider } from "../shared/studio/divider";
import { isPartColor } from "../shared/studio/parts";

describe("ES-014 separadores de sección", () => {
  it("acota la altura y descarta formas y colores no permitidos", () => {
    const d = normalizeDivider({ top: { shape: "wave", color: "#112233", height: 9999 }, bottom: { shape: "<script>", color: "primary", height: 50 } }, isPartColor);
    expect(d).toEqual({ top: { shape: "wave", color: "#112233", height: 240 } });
    expect(normalizeDivider({ top: { shape: "tilt", color: "red;}body{x:y", height: 50 } }, isPartColor)).toBeUndefined();
    expect(normalizeDivider({ bottom: { shape: "tilt", color: "foreground", height: 1 } }, isPartColor)?.bottom?.height).toBe(16);
  });
  it("cada forma tiene un trazo predefinido seguro", () => {
    for (const s of DIVIDER_SHAPES) expect(DIVIDER_PATHS[s]).toMatch(/^M[0-9 ,CLZ.-]+$/);
  });
  it("se conserva en el bloque al normalizar la página y las páginas sin separador no cambian", () => {
    const withDiv = normalizeBlocks([{ id: "b1", type: "text", data: { title: "A", body: "x" }, divider: { bottom: { shape: "curve", color: "background", height: 60, flip: true } } }]);
    expect(withDiv[0].divider).toEqual({ bottom: { shape: "curve", color: "background", height: 60, flip: true } });
    const plain = normalizeBlocks([{ id: "b2", type: "text", data: { title: "A", body: "x" } }]);
    expect("divider" in plain[0]).toBe(false);
  });
  it("setDivider añade y limpia", () => {
    let d = setDivider(undefined, "top", { shape: "zigzag", color: "primary", height: 40 }, isPartColor);
    expect(d?.top?.shape).toBe("zigzag");
    d = setDivider(d, "top", undefined, isPartColor);
    expect(d).toBeUndefined();
  });
});
