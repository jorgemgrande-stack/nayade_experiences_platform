/** Elephant Studio: ajustes por dispositivo y encuadre. */
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { applyToAll, blockDeviceCss, effectiveValue, ownValue, setDeviceValue, visibleArea } from "../shared/studio/responsive";
import { normalizeBlocks, readStoredBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";

const slideshow = () => createBlock("slideshow") as Extract<PageBlock, { type: "slideshow" }>;

describe("herencia por dispositivo", () => {
  it("cambiar el título en móvil no toca escritorio ni tableta", () => {
    const b = setDeviceValue(slideshow(), "headingSize", "mobile", "s");
    expect(effectiveValue(b, "headingSize", "mobile")).toBe("s");
    expect(effectiveValue(b, "headingSize", "tablet")).toBe("auto");
    expect(effectiveValue(b, "headingSize", "desktop")).toBe("auto");
    const css = blockDeviceCss(b);
    expect(css).toContain("@media (max-width:767.98px)");
    expect(css).not.toContain("min-width");
  });
  it("restablecer vuelve a la base y deja el bloque como estaba", () => {
    const base = slideshow();
    const b = setDeviceValue(setDeviceValue(base, "align", "tablet", "right"), "align", "tablet", undefined);
    expect(b).toEqual(base);
    expect(blockDeviceCss(b)).toBe("");
  });
  it("aplicar a todos cambia la base y quita los ajustes propios", () => {
    const b = applyToAll(setDeviceValue(setDeviceValue(slideshow(), "headingSize", "mobile", "s"), "headingSize", "tablet", "l"), "headingSize", "m");
    for (const d of ["desktop", "tablet", "mobile"] as const) {
      expect(effectiveValue(b, "headingSize", d)).toBe("m");
      expect(ownValue(b, "headingSize", d)).toBeUndefined();
    }
    const leading = applyToAll(b, "textLeading", "relaxed");
    expect(effectiveValue(leading, "textLeading", "desktop")).toBe("relaxed");
    expect(applyToAll(b, "height", "s").data).toMatchObject({ height: "s" });
  });
  it("respeta los ajustes para móvil que ya tenían las páginas", () => {
    const b = normalizeBlocks([{ ...createBlock("text"), style: { mobileAlign: "center", mobileSpacing: "less", padTop: "l" } }])[0];
    expect(effectiveValue(b, "align", "mobile")).toBe("center");
    expect(effectiveValue(b, "padTop", "mobile")).toBe("l-half");
    expect(effectiveValue(b, "padTop", "desktop")).toBe("l");
    expect(blockDeviceCss(b)).toBe("");
  });
});

describe("encuadre", () => {
  const framed = () => {
    const b = slideshow();
    b.data.slides[0] = { ...b.data.slides[0], imageUrl: "/a.jpg", focus: "top", framing: { mobile: { x: 72, y: 18 } } };
    return b;
  };
  it("el de móvil no cambia el de escritorio: los demás conservan el que tenían", () => {
    const css = blockDeviceCss(framed());
    expect(css).toMatch(/max-width:767\.98px\)\{[^}]*data-qs-frame="0"\]\{object-position:72% 18%/);
    expect(css).toMatch(/min-width:1024px\)\{[^}]*data-qs-frame="0"\]\{object-position:50% 15%/);
  });
  it("se guarda y se lee; sin ajustes, el bloque no gana claves nuevas", () => {
    const saved = readStoredBlocks(JSON.parse(JSON.stringify(normalizeBlocks([framed()]))))[0] as ReturnType<typeof framed>;
    expect(saved.data.slides[0].framing).toEqual({ mobile: { x: 72, y: 18 } });
    expect(saved.data.slides[1]).not.toHaveProperty("framing");
    for (const type of ["hero", "image", "slideshow"] as const) {
      const [b] = normalizeBlocks([createBlock(type)]);
      expect(b).not.toHaveProperty("responsive");
      expect(b.data).not.toHaveProperty("framing");
      expect(blockDeviceCss(b)).toBe("");
    }
  });
  it("sanea lo que llega: valores fuera de lista, números y direcciones", () => {
    const [b] = normalizeBlocks([{ ...createBlock("hero"), data: { imageUrl: "/a.jpg", mobileImageUrl: "javascript:alert(1)", framing: { mobile: { x: 500, y: "a" }, tablet: { x: -3, y: 41.6 } } }, responsive: { mobile: { headingSize: "xl}body{display:none", align: "left" }, watch: { align: "left" } } }]);
    expect(b.data).toMatchObject({ framing: { tablet: { x: 0, y: 42 } } });
    expect(b.data).not.toHaveProperty("mobileImageUrl");
    expect(b.responsive).toEqual({ mobile: { align: "left" } });
  });
  it("calcula lo que queda visible de una foto apaisada en una caja vertical", () => {
    const a = visibleArea({ w: 1600, h: 900 }, { w: 390, h: 600 }, { x: 100, y: 50 });
    expect(a.height).toBe(1);
    expect(a.width).toBeCloseTo(0.366, 2);
    expect(a.left).toBeCloseTo(1 - a.width, 5);
  });
});

describe("publicación", () => {
  it("los ajustes sobreviven al formato de filas publicadas", () => {
    const b = setDeviceValue(createBlock("slideshow") as PageBlock, "headingSize", "mobile", "s");
    const row = blockToRowData(b);
    const [back] = readStoredBlocks([rowToBlock({ ...row, type: b.type })]);
    expect(back.responsive).toEqual({ mobile: { headingSize: "s" } });
    expect(blockToRowData(createBlock("text") as PageBlock)).not.toHaveProperty("_responsive");
  });
});
