import { describe, expect, it } from "vitest";
import { createBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

describe("bloque de productos con las tarjetas de la tienda (landings por categoría)", () => {
  const norm = (data: Record<string, unknown>) => (normalizeBlocks([{ ...createBlock("products"), data }]) as any[])[0].data;

  it("conserva la presentación de tienda, «todos» y los textos de botón de la página", () => {
    expect(norm({ title: "Retiros", categorySlug: "viajes-del-alma", limit: "all", layout: "offer", cardLabel: "Ver retiro", requestLabel: "Consultar disponibilidad", buttonLabel: "", intro: "" }))
      .toMatchObject({ categorySlug: "viajes-del-alma", limit: "all", layout: "offer", cardLabel: "Ver retiro", requestLabel: "Consultar disponibilidad" });
  });

  it("un bloque ya publicado, sin los campos nuevos, sigue igual", () => {
    expect(norm({ title: "Nuestros productos", intro: "", categorySlug: "talleres", limit: "8", buttonLabel: "Ver toda la tienda", layout: "grid" }))
      .toMatchObject({ limit: "8", layout: "grid", cardLabel: "", requestLabel: "" });
  });
});

describe("productos puestos delante y enlace en las tarjetas informativas", () => {
  const norm = (type: "products" | "features", data: Record<string, unknown>) => (normalizeBlocks([{ ...createBlock(type), data }]) as any[])[0].data;

  it("conserva las direcciones puestas delante", () => {
    expect(norm("products", { categorySlug: "formacion", limit: "all", layout: "offer", firstSlugs: "reconnect" })).toMatchObject({ firstSlugs: "reconnect" });
  });

  it("conserva el enlace de una tarjeta y descarta una dirección peligrosa", () => {
    const items = norm("features", { columns: "4", items: [
      { icon: "check", title: "A", text: "", linkLabel: "Mehr erfahren", linkUrl: "https://example.com/programa" },
      { icon: "check", title: "B", text: "", linkLabel: "x", linkUrl: "javascript:alert(1)" },
    ] }).items;
    expect(items[0]).toMatchObject({ linkLabel: "Mehr erfahren", linkUrl: "https://example.com/programa" });
    expect(items[1].linkUrl).not.toContain("javascript");
  });
});
