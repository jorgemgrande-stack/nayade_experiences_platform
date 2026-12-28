import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { foldedIds, visibleIds } from "../shared/studio/treeSearch";

describe("ES-029 búsqueda en Estructura", () => {
  const a = createBlock("text"), b = createBlock("text");
  const sec = createBlock("section") as Extract<PageBlock, { type: "section" }>;
  sec.data.columns[0]!.blocks.push(b);
  const blocks: PageBlock[] = [a, sec];
  const textOf = (x: PageBlock) => (x.id === a.id ? "Portada Ñandú" : x.id === b.id ? "Precios" : "Sección");
  it("sin búsqueda se muestra todo", () => { expect(visibleIds(blocks, "  ", textOf)).toBeNull(); });
  it("ignora acentos y mayúsculas", () => { expect([...visibleIds(blocks, "nandu", textOf)!]).toEqual([a.id]); });
  it("incluye los contenedores del bloque encontrado", () => {
    expect([...visibleIds(blocks, "PRECIOS", textOf)!].sort()).toEqual([b.id, sec.id].sort());
  });
  it("sin coincidencias, conjunto vacío", () => { expect(visibleIds(blocks, "zzz", textOf)!.size).toBe(0); });
  it("buscar despliega lo plegado", () => {
    expect(foldedIds(new Set([sec.id]), true).size).toBe(0);
    expect(foldedIds(new Set([sec.id]), false).has(sec.id)).toBe(true);
  });
});
