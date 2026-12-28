import { describe, expect, it } from "vitest";
import { CUSTOM_RATIO, effectiveRatio } from "../shared/pageBlocks";
import { fractions } from "../shared/studio/sectionDevices";
import { normalizeBlocks } from "./_core/pageBlocks";

describe("ES-004 proporciones propias de las columnas", () => {
  it("formato admitido", () => {
    for (const ok of ["1", "3-2", "3-2-1", "9-1-1-1"]) expect(CUSTOM_RATIO.test(ok)).toBe(true);
    for (const bad of ["", "0-1", "10-1", "1-1-1-1-1", "a-b", "1--1", "3-2-", "1;2"]) expect(CUSTOM_RATIO.test(bad)).toBe(false);
  });
  it("solo vale si coincide con el número de columnas", () => {
    expect(effectiveRatio("1-1", "3-2")).toBe("3-2");
    expect(effectiveRatio("1-1", "3-2-1")).toBe("1-1");
    expect(effectiveRatio("1-1", "x")).toBe("1-1");
    expect(effectiveRatio("1-1", undefined)).toBe("1-1");
    expect(fractions(effectiveRatio("1-1", "3-2"))).toBe("minmax(0, 3fr) minmax(0, 2fr)");
  });
  it("el servidor conserva las válidas y descarta las demás", () => {
    const sec = (fr: unknown) => normalizeBlocks([{ id: "s1", type: "section", data: { layout: "1-1", fr, columns: [{ blocks: [] }, { blocks: [] }] } }]) as unknown as Array<{ data: { fr?: string } }>;
    expect(sec("3-2")[0]!.data.fr).toBe("3-2");
    expect(sec("3-2-1")[0]!.data.fr).toBeUndefined();
    expect(sec("<script>")[0]!.data.fr).toBeUndefined();
    expect("fr" in sec(undefined)[0]!.data).toBe(false);
  });
});
