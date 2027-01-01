import { describe, expect, it } from "vitest";
import { createBlock, readBlockText } from "../shared/pageBlocks";
import { writeCanvasText } from "../shared/studio/canvasText";
import { normalizeBlocks } from "./_core/pageBlocks";

describe("texto opcional escrito sobre la página", () => {
  it("crea el antetítulo de «Texto e imagen», que no existe hasta rellenarlo, y el servidor lo conserva", () => {
    const b = createBlock("columns");
    expect(readBlockText(b.data, "eyebrow")).toBeUndefined();
    const data = writeCanvasText(b.type, b.data, "eyebrow", "Plataforma");
    expect(readBlockText(data, "eyebrow")).toBe("Plataforma");
    const [saved] = normalizeBlocks([{ ...b, data }]);
    expect(readBlockText(saved.data, "eyebrow")).toBe("Plataforma");
  });

  it("no inventa campos que el módulo no declara ni guarda un texto vacío", () => {
    const b = createBlock("columns");
    expect(writeCanvasText(b.type, b.data, "otro", "x")).toBe(b.data);
    expect(writeCanvasText(b.type, b.data, "eyebrow", "")).toBe(b.data);
    expect(writeCanvasText(b.type, b.data, "imagePosition.0.title", "x")).toBe(b.data);
  });

  it("los textos que ya existen se escriben como siempre", () => {
    const b = createBlock("columns");
    expect(readBlockText(writeCanvasText(b.type, b.data, "title", "Otro"), "title")).toBe("Otro");
  });
});
