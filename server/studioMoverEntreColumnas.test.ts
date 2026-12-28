import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { findBlock, moveBlock } from "../shared/studio/tree";

describe("ES-029 mover entre columnas (lo que usa el arrastre de Estructura)", () => {
  const a = createBlock("text"), b = createBlock("text"), c = createBlock("text");
  const sec = createBlock("section") as Extract<PageBlock, { type: "section" }>;
  sec.data.columns[0]!.blocks.push(a);
  const page: PageBlock[] = [sec, b, c];
  it("de la página a una columna de la sección", () => {
    const out = moveBlock(page, b.id, { parent: sec.id, col: 1, index: 0 });
    const f = findBlock(out, b.id)!;
    expect([f.parent, f.col]).toEqual([sec.id, 1]);
    expect(out.map((x) => x.id)).toEqual([sec.id, c.id]);
  });
  it("de una columna a otra y de vuelta a la página", () => {
    const one = moveBlock(page, a.id, { parent: sec.id, col: 1, index: 0 });
    expect(findBlock(one, a.id)!.col).toBe(1);
    const two = moveBlock(one, a.id, { parent: null, col: 0, index: 0 });
    expect(two[0]!.id).toBe(a.id);
  });
  it("una sección no entra en sí misma", () => {
    expect(moveBlock(page, sec.id, { parent: sec.id, col: 0, index: 0 })).toBe(page);
  });
});
