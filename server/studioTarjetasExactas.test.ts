import { describe, expect, it } from "vitest";
import { normalizeBySchema } from "../server/_core/pageBlocks";

const base = { title: "T", intro: "", layout: "grid", columns: "3", variant: "standard", items: [] };

describe("ES-012 tarjetas: aspecto exacto", () => {
  it("conserva valores válidos de los ajustes nuevos", () => {
    const d = normalizeBySchema("cards", { ...base, cardRadius: "l", cardShadow: "none", cardBorder: "strong", cardRatio: "wide", cardOrientation: "horizontal", cardAlign: "center", cardLinkAll: "on" });
    expect(d).toMatchObject({ cardRadius: "l", cardShadow: "none", cardBorder: "strong", cardRatio: "wide", cardOrientation: "horizontal", cardAlign: "center", cardLinkAll: "on" });
  });
  it("descarta valores no permitidos (nunca CSS libre)", () => {
    const d = normalizeBySchema("cards", { ...base, cardRadius: "99px;}body{x:y", cardRatio: "url(x)", cardLinkAll: "yes" });
    expect(d.cardRadius ?? "auto").not.toMatch(/px|body/);
    expect(["auto", undefined]).toContain(d.cardRatio);
    expect(["auto", undefined]).toContain(d.cardLinkAll);
  });
  it("las tarjetas existentes sin estos ajustes no cambian", () => {
    const d = normalizeBySchema("cards", base);
    for (const k of ["cardRadius", "cardShadow", "cardBorder", "cardRatio", "cardOrientation", "cardAlign", "cardLinkAll"]) expect([undefined, "auto"]).toContain(d[k]);
  });
});
