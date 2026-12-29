import { describe, expect, it } from "vitest";
import { inheritsHidden, isVisuallyHidden } from "../shared/studio/visuallyHidden";
import { overflowIssues, type OverflowSample } from "../shared/studio/overflow";
import { classifyOverflow } from "../shared/studio/responsiveAv";

const s = (o: Partial<OverflowSample>): OverflowSample => ({ blockId: "a", width: 300, left: 0, right: 300, scrollWidth: 300, scrolls: false, ...o });
const srBox = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0px, 0px, 0px, 0px)", marginLeft: "-1px", marginTop: "-1px" };

describe("BE-11 isVisuallyHidden", () => {
  it("reconoce la clase sr-only / visually-hidden", () => {
    expect(isVisuallyHidden({ classes: ["sr-only"] })).toBe(true);
    expect(isVisuallyHidden({ classes: ["x", "visually-hidden"] })).toBe(true);
  });
  it("reconoce el patrón por estilo calculado (1px + overflow hidden/clip/margen -1px)", () => {
    expect(isVisuallyHidden(srBox)).toBe(true);
    expect(isVisuallyHidden({ position: "absolute", width: 1, height: 1, clipPath: "inset(50%)" })).toBe(true);
    expect(isVisuallyHidden({ position: "fixed", width: 1, height: 1, overflow: "hidden" })).toBe(true);
  });
  it("un elemento visible o de tamaño real no es sr-only", () => {
    expect(isVisuallyHidden({ classes: ["card"], position: "relative", width: 300, height: 40 })).toBe(false);
    expect(isVisuallyHidden({ position: "absolute", width: 180, height: 20, overflow: "hidden" })).toBe(false);
    expect(isVisuallyHidden({ position: "absolute", width: 1, height: 1 })).toBe(false);
    expect(isVisuallyHidden({ position: "static", width: 1, height: 1, overflow: "hidden" })).toBe(false);
  });
  it("los descendientes de un contenedor sr-only también quedan ocultos", () => {
    expect(inheritsHidden([{ position: "static", width: 100, height: 20 }, srBox])).toBe(true);
    expect(inheritsHidden([{ position: "static", width: 100, height: 20 }])).toBe(false);
  });
});

describe("BE-11 diagnóstico de desbordamiento", () => {
  // Medida real: caja de 1 px con texto de 183 px => 182 px de «exceso»
  const sr = (blockId: string, extra = 182) => s({ blockId, width: 1, right: 1, scrollWidth: 1 + extra, hidden: true });
  it("texto sr-only en ventajas, carrusel y tabla no cuenta", () => {
    const samples = [sr("ventajas", 182), sr("carrusel", 132), sr("tabla", 57)];
    expect(overflowIssues(samples, 1353, 1353)).toEqual([]);
    expect(classifyOverflow(samples, 1353, 1353, [])).toEqual([]);
  });
  it("sin la marca, el mismo texto de 1 px sí sumaría (causa raíz)", () => {
    expect(overflowIssues([{ ...sr("t"), hidden: false }], 1353, 1353)).toEqual([{ blockId: "t", kind: "block", by: 182 }]);
  });
  it("contenido visible recortado sí avisa, junto a sr-only", () => {
    const samples = [sr("ventajas"), s({ blockId: "ventajas", scrollWidth: 380 })];
    expect(overflowIssues(samples, 1353, 1353)).toEqual([{ blockId: "ventajas", kind: "block", by: 80 }]);
    expect(classifyOverflow(samples, 1353, 1353, []).map((o) => [o.blockId, o.kind, o.by])).toEqual([["ventajas", "block", 80]]);
  });
  it("contenido visible que sobresale de la página sí avisa", () => {
    expect(overflowIssues([sr("x"), s({ blockId: "y", right: 1500 })], 1353, 1500)).toEqual([{ blockId: "y", kind: "outside", by: 147 }]);
  });
  it("un texto del mismo tipo con tamaño real (no 1px) sí cuenta", () => {
    const real = s({ blockId: "t", width: 120, right: 120, scrollWidth: 302 });
    expect(isVisuallyHidden({ position: "absolute", width: 120, height: 20, overflow: "hidden" })).toBe(false);
    expect(overflowIssues([real], 1353, 1353)).toEqual([{ blockId: "t", kind: "block", by: 182 }]);
  });
});
