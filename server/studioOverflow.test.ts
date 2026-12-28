import { describe, expect, it } from "vitest";
import { overflowIssues, type OverflowSample } from "../shared/studio/overflow";

const s = (o: Partial<OverflowSample>): OverflowSample => ({ blockId: "a", width: 300, left: 0, right: 300, scrollWidth: 300, scrolls: false, ...o });

describe("ES-021 desbordes", () => {
  it("sin problemas no avisa y tolera redondeos", () => {
    expect(overflowIssues([s({}), s({ scrollWidth: 301, right: 301 })], 390, 390)).toEqual([]);
  });
  it("página con scroll horizontal: señala al bloque que sobresale", () => {
    const r = overflowIssues([s({ blockId: "x", right: 500 }), s({ blockId: "y" })], 390, 500);
    expect(r).toEqual([{ blockId: "x", kind: "outside", by: 110 }]);
  });
  it("página con scroll y sin culpable identificado: aviso de página", () => {
    expect(overflowIssues([s({})], 390, 420)).toEqual([{ blockId: "", kind: "page", by: 30 }]);
  });
  it("contenido más ancho que su caja (texto cortado)", () => {
    expect(overflowIssues([s({ blockId: "t", scrollWidth: 380 })], 390, 390)).toEqual([{ blockId: "t", kind: "block", by: 80 }]);
  });
  it("el desplazamiento intencionado (carrusel) no cuenta", () => {
    expect(overflowIssues([s({ scrolls: true, scrollWidth: 900, right: 900 })], 390, 390)).toEqual([]);
  });
  it("imagen deformada y un solo aviso por bloque y tipo", () => {
    const r = overflowIssues([s({ blockId: "i", distorted: true }), s({ blockId: "i", distorted: true })], 390, 390);
    expect(r).toEqual([{ blockId: "i", kind: "distorted", by: 0 }]);
  });
});
