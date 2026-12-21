import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SITE_UI_TEXT } from "../shared/siteUiText";
import { MODULES } from "../shared/studio/modules";
import { createBlock } from "../shared/pageBlocks";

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
    expect(blocks).toContain("products.refetch()");
  });
  it("vacío sigue sin mostrar nada al visitante salvo que la persona escriba un mensaje (apagado por defecto)", () => {
    expect(blocks).toContain("if (!products.isLoading && !failed && !items.length && !ed && !emptyMessage) return null;");
    expect(blocks).toContain('const emptyMessage = (d.emptyText ?? "").trim();');
    expect((createBlock("products").data as { emptyText?: string }).emptyText).toBe("");
  });
  it("el mensaje de vacío es un campo editable del inspector, distinto del error y de la carga", () => {
    const mod = MODULES.find((m) => m.type === "products")!;
    const f = mod.fields.find((x) => x.key === "emptyText");
    expect(f).toMatchObject({ kind: "text", max: 300 });
    expect(blocks).toContain('data-testid="bloque-vacio"');
    expect(blocks).toContain('data-testid="bloque-error"');
    expect(blocks.indexOf("products.isLoading ?")).toBeLessThan(blocks.indexOf(") : failed ? ("));
    expect(blocks.indexOf(") : failed ? (")).toBeLessThan(blocks.indexOf(") : !items.length && emptyMessage ? ("));
  });
  it("el esqueleto reserva una altura acotada (no desplaza el resto de la página al desaparecer)", () => {
    expect(blocks).toContain('cn(g.wrap, "max-h-64 overflow-hidden")');
  });
  it("las próximas fechas muestran el error con reintento", () => {
    expect(editions).toContain("if (q.isError && !q.data)");
    expect(editions).toContain("q.refetch()");
    expect(editions).toContain('role="alert"');
  });
  it("no se toca el motor de catálogo: solo las consultas conocidas (primeras, página 1 y resto de más de 50, #1440)", () => {
    expect((blocks.match(/trpc\.public\.getExperiences\.useQuery/g) ?? []).length).toBe(3);
  });
});

describe("Altura reservada coherente entre carga, error y vacío", () => {
  it("el esqueleto, el error y el mensaje de vacío comparten la misma altura mínima (sin saltos entre estados)", () => {
    expect(blocks).toContain('"max-h-64 overflow-hidden"');
    expect(blocks).toContain('data-testid="bloque-error" className="flex min-h-64');
    expect(blocks).toContain('data-testid="bloque-vacio" className="flex min-h-64');
  });
});
