import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// H-13: el filtro de categoría va en el servidor, antes del límite (la prueba con MySQL está en productosCategoriaServidor.mysql.test.ts)
describe("bloque Productos: categoría filtrada en el servidor (H-13)", () => {
  const view = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
  const block = view.slice(view.indexOf("function ProductsBlock("), view.indexOf("function ProductsBlock(") + 7000);
  it("pide la categoría al servidor y ya no depende de que cargue la lista de categorías para mostrar productos", () => {
    expect(block).toContain("...(d.categorySlug ? { categorySlug: d.categorySlug } : {})");
    expect(block).not.toContain("p.categoryId === cat.id");
    expect(block).not.toMatch(/return cat \?/);
  });
  it("«poner primero» se pide por dirección al servidor (de cualquier categoría)", () => {
    expect(block).toContain("slugs: firstList");
    expect(block).toContain("enabled: firstList.length > 0");
  });
  it("el servidor acepta `slugs` y filtra la categoría antes del límite", () => {
    const db = readFileSync("server/db.ts", "utf8");
    const fn = db.slice(db.indexOf("export async function getPublicExperiences"), db.indexOf("export async function getExperienceBySlug"));
    expect(fn.indexOf("categories.slug")).toBeGreaterThan(0);
    expect(fn.indexOf("categories.slug")).toBeLessThan(fn.indexOf(".limit("));
    expect(readFileSync("server/routers.ts", "utf8")).toContain("slugs: z.array(z.string().regex(");
  });
});
