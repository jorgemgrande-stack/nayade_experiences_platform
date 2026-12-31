/**
 * Lo que se APLICA al pulsar «Convertir en composición» (replaceWithComposition) es lo mismo que anuncia la comprobación
 * previa (planConversion). Visto en el navegador: la aplicada perdía el titular principal (H1) de la página.
 */
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { planConversion, replaceWithComposition } from "../shared/studio/componentComposition";

const mod = (type: "features" | "cards", id: string) => ({ ...createBlock(type), id, data: { ...createBlock(type).data, title: `Título ${id}` } }) as PageBlock;
const levels = (blocks: readonly PageBlock[]) => blocks.filter((b) => b.type === "heading" && (b.data as { title: string }).title.startsWith("Título")).map((b) => (b.data as { level: string }).level);

describe("conversión aplicada en el editor", () => {
  it("el módulo que abre la página conserva el H1; los siguientes quedan en H2", () => {
    let page: PageBlock[] = [mod("features", "a"), mod("cards", "b")];
    const check = planConversion(page, "a");
    page = replaceWithComposition(page, "a")!.blocks;
    expect(levels(page)).toEqual(["h1"]);
    expect(check && check.ok && levels(check.blocks)).toEqual(["h1"]);
    page = replaceWithComposition(page, "b")!.blocks;
    expect(levels(page)).toEqual(["h1", "h2"]);
  });
});
