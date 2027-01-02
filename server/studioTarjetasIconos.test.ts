import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";

type B = { type: string; data: Record<string, unknown> };
const card = { imageUrl: "", imageAlt: "", title: "T", text: "x", buttonLabel: "", buttonUrl: "", iconUrl: "/media/i.png" };
const cards = (data: object) => (normalizeBlocks([{ id: "c1", type: "cards", data: { title: "", intro: "", layout: "grid", columns: "3", items: [card], ...data } }]) as B[])[0].data;

describe("056: icono en «Foto arriba»", () => {
  it("solo se guarda si se activa; las páginas anteriores no cambian", () => {
    expect("standardIcon" in cards({})).toBe(false);
    expect("standardIcon" in cards({ standardIcon: "auto" })).toBe(false);
    expect(cards({ standardIcon: "on" }).standardIcon).toBe("on");
    expect("standardIcon" in cards({ standardIcon: "x" })).toBe(false);
  });
});
