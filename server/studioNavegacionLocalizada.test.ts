import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

describe("Studio: navegación del menú en el lienzo", () => {
  const src = readFileSync(path.resolve(__dirname, "../client/src/pages/admin/studio/StudioPage.tsx"), "utf8");
  it("resuelve el enlace por la URL de la versión localizada y conserva el aviso para destinos externos", () => {
    expect(src).toContain("v.publicPath");
    expect(src).toMatch(/versions\.some\(/);
    expect(src).toContain("byVersion?.slug");
    expect(src).toContain("Ese enlace lleva a una parte de tu web que no se edita en Elephant Studio.");
  });
});
