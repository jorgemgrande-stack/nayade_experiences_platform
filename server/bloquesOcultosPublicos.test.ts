import { describe, expect, it } from "vitest";
import { filterScheduledBlocks, hiddenEverywhere } from "../shared/pageBlocks";

const blk = (id: string, hideOn: string[] = [], extra: object = {}) => ({ id, type: "text", data: {}, style: { hideOn, ...extra } });

describe("bloques ocultos en los tres dispositivos (ES-022)", () => {
  it("no entran en el documento público: no ocupan DOM, ni montan consultas ni reciben foco", () => {
    const out = filterScheduledBlocks([blk("a"), blk("b", ["desktop", "tablet", "mobile"]), blk("c", ["mobile"])] as any[], Date.now());
    expect(out.map((b) => b.id)).toEqual(["a", "c"]);
  });
  it("también dentro de las columnas de una sección", () => {
    const sec = { id: "s", type: "section", data: { columns: [{ blocks: [blk("x", ["desktop", "tablet", "mobile"]), blk("y")] }] }, style: { hideOn: [] } };
    const out = filterScheduledBlocks([sec] as any[], Date.now()) as any[];
    expect(out[0].data.columns[0].blocks.map((b: any) => b.id)).toEqual(["y"]);
  });
  it("oculto solo en un tamaño se conserva (se oculta con CSS por dispositivo)", () => {
    expect(hiddenEverywhere({ hideOn: ["mobile"] })).toBe(false);
    expect(filterScheduledBlocks([blk("m", ["mobile"])] as any[], Date.now())).toHaveLength(1);
  });
  it("las páginas sin bloques ocultos no cambian", () => {
    const input = [blk("a"), blk("b", ["tablet"])] as any[];
    expect(filterScheduledBlocks(input, Date.now())).toEqual(input);
  });
});
