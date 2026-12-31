import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { toComposition } from "../shared/studio/componentComposition";

const withId = (b: PageBlock, id: string): PageBlock => ({ ...b, id }) as PageBlock;
const feat = (n: number) => Array.from({ length: n }, (_, i) => ({ icon: "star", title: `V${i}`, text: `Texto ${i}` }));

describe("conversión de Ventajas y Tarjetas con medidas exactas (H75-02)", () => {
  it("Ventajas: separación 20/24 px, relleno 24 px y hueco entre filas, y todo sobrevive al guardado", () => {
    const b = withId(createBlock("features", { title: "T", intro: "", columns: "3", items: feat(6) } as never) as PageBlock, "f1");
    const out = normalizeBlocks(toComposition(b)!) as unknown as Array<{ type: string; box?: Record<string, any>; data: any }>;
    const rows = out.filter((x) => x.type === "section");
    expect(rows.length).toBe(2);
    expect(rows[0].box?.desktop?.cols?.gapX).toEqual({ v: 24, u: "px" });
    expect(rows[0].box?.mobile?.cols?.gapY).toEqual({ v: 20, u: "px" });
    expect(rows[0].box?.desktop?.geo?.page?.pad?.b).toEqual({ v: 24, u: "px" });
    expect(rows[1].box?.desktop?.geo?.page?.pad?.b).toBeUndefined();
    expect(rows[0].data.vspace).toBe("none");
    const card = rows[0].data.columns[0].blocks[0] as { box?: Record<string, any> };
    expect(card.box?.desktop?.geo?.page?.pad?.l).toEqual({ v: 24, u: "px" });
  });

  it("Tarjetas: relleno 20 px", () => {
    const b = withId(createBlock("cards", { title: "", intro: "", columns: "3", items: [{ title: "A", text: "a" }] } as never) as PageBlock, "c1");
    const out = normalizeBlocks(toComposition(b)!) as unknown as Array<{ type: string; data: any }>;
    const card = out.find((x) => x.type === "section")!.data.columns[0].blocks[0] as { box?: Record<string, any> };
    expect(card.box?.desktop?.geo?.page?.pad?.t).toEqual({ v: 20, u: "px" });
  });
});
