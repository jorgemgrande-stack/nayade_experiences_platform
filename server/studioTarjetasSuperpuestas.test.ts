import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { createBlock, newCard } from "../shared/pageBlocks";

describe("tarjetas con contenido superpuesto", () => {
  it("guarda la variante, el icono y la capa de cada tarjeta", () => {
    const card = { ...newCard("Luz"), iconUrl: "/files/icono.png", overlayColor: "#E30613", overlayOpacity: "80" };
    const [b] = normalizeBlocks([createBlock("cards", { variant: "overlay", items: [card, newCard("Gas")] })]) as any[];
    expect(b.data.variant).toBe("overlay");
    expect(b.data.items[0]).toMatchObject({ iconUrl: "/files/icono.png", overlayColor: "#e30613", overlayOpacity: "80" });
    expect(b.data.items[1]).toMatchObject({ overlayColor: "", overlayOpacity: "60" });
  });

  it("una página anterior queda como estaba y no se admite un color que no sea hexadecimal", () => {
    const old = createBlock("cards") as any;
    delete old.data.variant;
    old.data.items = [{ title: "Antigua", text: "", imageUrl: "", imageAlt: "", buttonLabel: "", buttonUrl: "", overlayColor: "red;}" }];
    const [b] = normalizeBlocks([old]) as any[];
    expect(b.data.variant).toBe("standard");
    expect(b.data.items[0].overlayColor).toBe("");
  });
});
