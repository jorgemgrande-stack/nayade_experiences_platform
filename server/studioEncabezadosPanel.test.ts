import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const left = readFileSync("client/src/components/admin/studio/LeftPanel.tsx", "utf8");

describe("Encabezados del panel izquierdo de Studio (ST-08, axe heading-order)", () => {
  it("el panel no tiene h1/h2 por encima: sus títulos de sección empiezan en h2 y los subtítulos son h3", () => {
    expect(left).not.toMatch(/<h4[ >]/);
    expect(left).toContain('<h2 id="sitio-paginas"');
    expect(left).toContain('<h2 id="sitio-ajustes"');
    expect((left.match(/<h2 /g) ?? []).length).toBe(4);
    expect(left).toMatch(/<h3 className="px-2 pb-0\.5 pt-2/);
  });
  it("las secciones siguen asociadas a su título", () => {
    expect(left).toContain('aria-labelledby="sitio-paginas"');
    expect(left).toContain('aria-labelledby="sitio-ajustes"');
  });
});
