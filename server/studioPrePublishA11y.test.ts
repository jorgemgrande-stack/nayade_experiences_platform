import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { prePublishIssues } from "../shared/studio/prePublish";

const msgs = (blocks: PageBlock[]) => prePublishIssues(blocks).map((i) => i.message);

describe("ES-034 accesibilidad en la prepublicación", () => {
  it("vídeo sin título avisa; con título no", () => {
    const v = createBlock("video");
    const url = "https://www.youtube.com/watch?v=abcdefghijk";
    const sin = { ...v, data: { ...v.data, url, title: "", caption: "" } } as PageBlock;
    const con = { ...v, data: { ...v.data, url, title: "Presentación" } } as PageBlock;
    expect(msgs([sin]).some((m) => m.includes("no tiene título"))).toBe(true);
    expect(msgs([con]).some((m) => m.includes("no tiene título"))).toBe(false);
  });
  it("campo de formulario sin etiqueta avisa", () => {
    const f = createBlock("form");
    const d = f.data as unknown as { fields: Array<Record<string, unknown>> };
    const blk = { ...f, data: { ...d, fields: [...d.fields, { kind: "text", label: "", role: "none" }] } } as unknown as PageBlock;
    expect(msgs([blk]).some((m) => m.includes("no tiene etiqueta"))).toBe(true);
    expect(msgs([f]).some((m) => m.includes("no tiene etiqueta"))).toBe(false);
  });
});
