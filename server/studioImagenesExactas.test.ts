import { describe, expect, it } from "vitest";
import { normalizeParts, partCss, setPartFx } from "../shared/studio/parts";
import { imageFxCss, normalizeImageFx } from "../shared/studio/visualFx";

describe("ES-017 imágenes: recorte, proporción, enfoque y filtros", () => {
  it("acota filtros, enfoque y descarta valores no permitidos", () => {
    const i = normalizeImageFx({ clip: "url(x)", ratio: "99/1", focusX: 500, focusY: -5, filter: { blur: 999, brightness: 100, grayscale: 40, saturate: -3, evil: 1 } });
    expect(i).toEqual({ focusX: 100, focusY: 0, filter: { blur: 20, grayscale: 40, saturate: 0 } });
    expect(normalizeImageFx({ clip: "circle", ratio: "16/9" })).toEqual({ clip: "circle", ratio: "16/9" });
    expect(normalizeImageFx({ filter: { brightness: 100, contrast: 100 } })).toBeUndefined();
  });
  it("genera CSS solo con valores de listas cerradas", () => {
    const c = imageFxCss({ clip: "hexagon", ratio: "1/1", filter: { grayscale: 100, blur: 2 }, focusX: 30, focusY: 70 });
    expect(c.box).toContain("clip-path:polygon(");
    expect(c.box).toContain("aspect-ratio:1/1!important;");
    expect(c.box).toContain("filter:blur(2px) grayscale(100%)!important;");
    expect(c.fit).toContain("object-position:30% 70%!important;");
    expect(imageFxCss(undefined)).toEqual({ box: "", fit: "" });
  });
  it("solo afecta a partes de imagen; el móvil sustituye al base; sin configurar no cambia", () => {
    const parts = normalizeParts({ imageUrl: { fx: { image: { clip: "circle", ratio: "4/3" } }, mobile: { fx: { image: { ratio: "1/1" } } } }, title: { fx: { image: { clip: "circle" } } } });
    const css = partCss({ id: "b1", parts });
    expect(css).toMatch(/\[data-part="imageUrl"\]\{[^}]*clip-path:circle/);
    expect(css).toMatch(/\(max-width:767.98px\)\{[^@]*aspect-ratio:1\/1/);
    expect(css).not.toMatch(/\[data-part="title"\]\{[^}]*clip-path/);
    expect(partCss({ id: "b1", parts: normalizeParts({ imageUrl: { align: "center" } }) })).not.toMatch(/clip-path|filter:|aspect-ratio/);
    expect(normalizeParts(parts)).toEqual(parts);
  });
  it("setPartFx añade y limpia la imagen", () => {
    let b: { parts?: ReturnType<typeof normalizeParts> } = {};
    b = setPartFx(b, "imageUrl", "tablet", "image", { ratio: "16/9" });
    expect(b.parts?.imageUrl?.tablet?.fx?.image).toEqual({ ratio: "16/9" });
    b = setPartFx(b, "imageUrl", "tablet", "image", undefined);
    expect(b.parts).toBeUndefined();
  });
});
