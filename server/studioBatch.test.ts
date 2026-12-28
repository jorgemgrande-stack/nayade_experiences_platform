import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { duplicateCost, duplicateMany, effectiveIds, removeMany, setHiddenOn } from "../shared/studio/batch";
import { countBlocks, findBlock } from "../shared/studio/tree";

const a = createBlock("text"), b = createBlock("text"), c = createBlock("text");
const sec = createBlock("section") as Extract<PageBlock, { type: "section" }>;
sec.data.columns[0]!.blocks.push(c);
const page: PageBlock[] = [a, sec, b];

describe("ES-028 lote", () => {
  it("no cuenta dos veces lo que va dentro de un contenedor elegido", () => {
    expect(effectiveIds(page, new Set([sec.id, c.id, a.id]))).toEqual([a.id, sec.id]);
    expect(effectiveIds(page, new Set(["no-existe"]))).toEqual([]);
  });
  it("oculta y muestra en un dispositivo sin tocar el original", () => {
    const hid = setHiddenOn(page, [a.id, c.id], "mobile", true);
    expect(findBlock(hid, a.id)!.block.style?.hideOn).toEqual(["mobile"]);
    expect(findBlock(hid, c.id)!.block.style?.hideOn).toEqual(["mobile"]);
    expect(a.style?.hideOn ?? []).toEqual([]);
    const shown = setHiddenOn(hid, [a.id], "mobile", false);
    expect(findBlock(shown, a.id)!.block.style?.hideOn).toEqual([]);
    expect(findBlock(setHiddenOn(hid, [a.id], "mobile", true), a.id)!.block.style?.hideOn).toEqual(["mobile"]);
  });
  it("elimina varios", () => {
    const out = removeMany(page, [a.id, c.id]);
    expect(findBlock(out, a.id)).toBeNull();
    expect(findBlock(out, c.id)).toBeNull();
    expect(findBlock(out, b.id)).not.toBeNull();
  });
  it("duplica cada uno detrás del original con ids nuevos", () => {
    const r = duplicateMany(page, [a.id, c.id]);
    expect(r.copies).toHaveLength(2);
    expect(countBlocks(r.blocks)).toBe(countBlocks(page) + 2);
    expect(r.blocks[1]!.id).toBe(r.copies.find((id) => findBlock(r.blocks, id)!.parent === null));
    expect(new Set(r.copies).size).toBe(2);
    expect(duplicateCost(page, [a.id, c.id])).toBe(2);
  });
});
