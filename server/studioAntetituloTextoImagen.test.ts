import { describe, expect, it } from "vitest";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";

const mk = (extra: Record<string, unknown>) => normalizeBlocks([{ id: "c1", type: "columns", data: { title: "T", html: "<p>x</p>", imageUrl: "", imageAlt: "", imagePosition: "right", buttonLabel: "", buttonUrl: "", ...extra } }] as never);

describe("Antetítulo independiente en «Texto e imagen»", () => {
  it("se conserva y es independiente del titular", () => {
    const b = mk({ eyebrow: "  Antes  " })[0] as unknown as { data: { eyebrow?: string; title: string } };
    expect(b.data.eyebrow).toBe("Antes");
    expect(b.data.title).toBe("T");
  });
  it("sin antetítulo no aparece la clave (páginas guardadas no cambian)", () => {
    const b = mk({})[0] as unknown as { data: Record<string, unknown> };
    expect("eyebrow" in b.data).toBe(false);
  });
  it("el HTML resumido lo incluye escapado", () => {
    expect(blocksToHtml(mk({ eyebrow: "A<b>" }))).toContain("<p>A&lt;b&gt;</p>");
  });
});
