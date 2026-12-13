/**
 * Elephant Studio: insertar desde la biblioteca. Un clic con ratón inserta una copia (la vista previa al pasar por encima
 * no puede tapar las tarjetas vecinas ni un temblor convertir el clic en arrastre), se sabe dónde caerá y el panel y el
 * «+» ofrecen lo mismo.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createBlock, type BlockOf, type PageBlock } from "../shared/pageBlocks";
import { destinationOf, libraryElements, wasClick } from "../shared/studio/insertion";
import { LIBRARY_ELEMENTS, MODULES } from "../shared/studio/modules";

const block = (type: "heading" | "text" | "section", id: string) => ({ ...createBlock(type), id }) as PageBlock;

describe("un clic con ratón", () => {
  it("un arrastre casi sin moverse y sin destino cuenta como clic; uno de verdad, no", () => {
    expect(wasClick({ x: 100, y: 100 }, { x: 106, y: 102 }, "none")).toBe(true);
    expect(wasClick({ x: 100, y: 100 }, { x: 600, y: 300 }, "none")).toBe(false);
    expect(wasClick({ x: 100, y: 100 }, { x: 101, y: 100 }, "copy")).toBe(false);
    expect(wasClick(null, { x: 0, y: 0 }, "none")).toBe(false);
  });

  it("la vista previa de la biblioteca no intercepta el puntero y el doble clic no duplica", () => {
    const panel = readFileSync("client/src/components/admin/studio/LeftPanel.tsx", "utf8");
    expect(panel).toContain('className="pointer-events-none w-96');
    expect(panel).toContain("if (e.detail <= 1) onInsert(payload);");
    expect(readFileSync("client/src/components/admin/studio/QuickInsert.tsx", "utf8")).toContain("if (e.detail > 1) return;");
  });
});

describe("dónde caerá lo que se añade", () => {
  const section = block("section", "s1") as BlockOf<"section">;
  section.data.columns[0].blocks = [block("text", "t2")];
  const page = [block("heading", "h1"), block("text", "t1"), section];

  it("al final, al principio, después de un bloque o dentro de una columna", () => {
    expect(destinationOf(page, { parent: null, col: 0, index: 3 })).toEqual({ kind: "end" });
    expect(destinationOf(page, { parent: null, col: 0, index: 0 })).toEqual({ kind: "start" });
    expect(destinationOf(page, { parent: null, col: 0, index: 1 })).toMatchObject({ kind: "after", block: { id: "h1" } });
    expect(destinationOf(page, { parent: "s1", col: 0, index: 1 })).toMatchObject({ kind: "inside", col: 0, after: { id: "t2" } });
    expect(destinationOf(page, { parent: "s1", col: 1, index: 0 })).toMatchObject({ kind: "inside", col: 1, after: null });
  });
});

describe("la búsqueda ofrece lo mismo en el panel y en el «+»", () => {
  const de = (s: string) => ({ Título: "Überschrift" })[s] ?? s;

  it("sin buscar salen todos los elementos por categoría; buscando, por nombre traducido o por categoría", () => {
    const all = libraryElements(MODULES, "", (s) => s).flatMap((g) => g.list.map((m) => m.type));
    expect(all).toEqual(LIBRARY_ELEMENTS.flatMap((g) => g.types).filter((t) => MODULES.some((m) => m.type === t)));
    expect(libraryElements(MODULES, "überschrift", de).flatMap((g) => g.list.map((m) => m.type))).toContain("heading");
    for (const file of ["LeftPanel", "QuickInsert"]) expect(readFileSync(`client/src/components/admin/studio/${file}.tsx`, "utf8")).toContain("libraryElements(modules, q, tx)");
  });
});
