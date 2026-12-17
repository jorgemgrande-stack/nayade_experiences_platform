import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SITE_UI_TEXT } from "../shared/siteUiText";

const blocks = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");
const editions = readFileSync("client/src/components/site/Editions.tsx", "utf8");

describe("Estados de los bloques dinámicos (ST-10/ST-11)", () => {
  it("hay texto de error y de reintento en todos los idiomas de la web", () => {
    for (const loc of Object.keys(SITE_UI_TEXT) as Array<keyof typeof SITE_UI_TEXT>) {
      expect(SITE_UI_TEXT[loc].blockLoadError.length, loc).toBeGreaterThan(5);
      expect(SITE_UI_TEXT[loc].blockRetry.length, loc).toBeGreaterThan(2);
    }
  });
  it("el bloque de productos distingue error de vacío y limita los reintentos", () => {
    expect(blocks).toContain("const failed = products.isError && !products.data;");
    expect(blocks).toContain("retry: 1 }");
    expect(blocks).toContain('data-testid="bloque-error"');
    expect(blocks).toContain("void products.refetch()");
  });
  it("vacío sigue sin mostrar nada al visitante (no se inventa disponibilidad)", () => {
    expect(blocks).toContain("if (!products.isLoading && !failed && !items.length && !ed) return null;");
  });
  it("el esqueleto reserva una altura acotada (no desplaza el resto de la página al desaparecer)", () => {
    expect(blocks).toContain('cn(g.wrap, "max-h-[26rem] overflow-hidden")');
  });
  it("las próximas fechas muestran el error con reintento", () => {
    expect(editions).toContain("if (q.isError && !q.data)");
    expect(editions).toContain("void q.refetch()");
    expect(editions).toContain('role="alert"');
  });
  it("no se toca el motor de catálogo: ninguna consulta nueva", () => {
    expect((blocks.match(/trpc\.public\.getExperiences\.useQuery/g) ?? []).length).toBe(2);
  });
});
