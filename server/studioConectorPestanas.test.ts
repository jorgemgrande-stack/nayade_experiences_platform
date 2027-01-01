import { describe, expect, it } from "vitest";
import { effectiveVecStyle, vectorTabIds, type BlockVector } from "../shared/studio/vector";
import { remapToCopy } from "../shared/studio/components";
import { createBlock, duplicateBlocks, type PageBlock } from "../shared/pageBlocks";

const react = [{ key: "tab:pes1", is: "0", style: { stroke: "primary", width: 4 } }];
const vec: BlockVector = { connectors: [{ id: "c1", from: "a", to: "b", react }] };

describe("conectores que siguen a las pestañas", () => {
  it("sin pulsar nada la forma no adivina: la pestaña inicial la pone la página", () => {
    expect(effectiveVecStyle({ width: 1 }, react, {}).width).toBe(1);
    expect(effectiveVecStyle({ width: 1 }, react, { "tab:pes1": "0" }).width).toBe(4);
  });

  it("sabe qué pestañas sigue un gráfico", () => {
    expect(vectorTabIds(vec)).toEqual(["pes1"]);
    expect(vectorTabIds(undefined)).toEqual([]);
  });

  it("al duplicar de verdad, extremos y pestañas pasan a la copia", () => {
    const tabs = createBlock("tabs");
    const a = createBlock("heading");
    const section = createBlock("section", { columns: [{ blocks: [a] }] });
    const withVec = { ...section, vec: { connectors: [{ id: "c1", from: a.id, to: "fuera", react: [{ ...react[0], key: `tab:${tabs.id}` }] }] } } as PageBlock;
    const [tabsCopy, sectionCopy] = duplicateBlocks([tabs, withVec]) as [PageBlock, PageBlock & { vec: BlockVector; data: { columns: Array<{ blocks: PageBlock[] }> } }];
    const line = sectionCopy.vec.connectors![0];
    expect(line.from).toBe(sectionCopy.data.columns[0].blocks[0].id);
    expect(line.to).toBe("fuera");
    expect(line.react![0].key).toBe(`tab:${tabsCopy.id}`);
  });

  it("al copiar, la línea de la copia sigue a las pestañas de la copia", () => {
    const tabs = (id: string) => ({ id, type: "tabs", data: { items: [] } }) as unknown as PageBlock;
    const section = (id: string, key: string) => ({ id, type: "section", data: { columns: [{ blocks: [] }] }, vec: { connectors: [{ id: "c1", from: "a", to: "b", react: [{ ...react[0], key }] }] } }) as unknown as PageBlock;
    const copy = remapToCopy([tabs("pes1"), section("s1", "tab:pes1")], [tabs("pes2"), section("s2", "tab:pes1")]);
    expect((copy[1] as { vec?: BlockVector }).vec?.connectors?.[0].react?.[0].key).toBe("tab:pes2");
  });
});
