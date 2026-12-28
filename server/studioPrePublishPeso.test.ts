import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { HEAVY_BLOCKS, prePublishIssues } from "../shared/studio/prePublish";

const msgs = (b: PageBlock[]) => prePublishIssues(b).map((i) => i.message);
describe("ES-033 peso de la página", () => {
  it("una página corriente no avisa", () => {
    expect(msgs([createBlock("heading"), createBlock("text")]).some((m) => m.includes("bloques:") || m.includes("imágenes:"))).toBe(false);
  });
  it("muchos bloques avisa una sola vez", () => {
    const page = Array.from({ length: HEAVY_BLOCKS + 1 }, () => createBlock("separator"));
    expect(msgs(page).filter((m) => m.includes("tiene {n} bloques"))).toHaveLength(1);
  });
  it("muchas imágenes avisa", () => {
    const g = createBlock("gallery");
    const d = g.data as unknown as { images: Array<Record<string, unknown>> };
    const page = [{ ...g, data: { ...d, images: Array.from({ length: 31 }, (_, i) => ({ kind: "image", url: `https://x.example/${i}.jpg`, alt: "a" })) } } as PageBlock];
    expect(msgs(page).some((m) => m.includes("carga unas {n} imágenes"))).toBe(true);
  });
});
