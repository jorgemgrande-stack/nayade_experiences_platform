// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

const block = (type: BlockType, extra: Record<string, unknown> = {}): PageBlock => {
  const b = createBlock(type);
  return normalizeBlocks([{ ...b, id: "b1", data: { ...(b.data as object), ...extra } }] as never)[0];
};
const html = (b: PageBlock) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: [b], preview: true }))));

describe("Antetítulo en Texto, CTA, FAQ, Acordeón y Pestañas", () => {
  for (const type of ["text", "cta", "faq", "accordion", "tabs"] as const) {
    it(`${type}: sin él no cambia nada; con él se guarda, se pinta y va al resumen`, () => {
      expect("eyebrow" in (block(type, { eyebrow: "  " }).data as object)).toBe(false);
      const b = block(type, { eyebrow: "Antes<b>" });
      expect((b.data as { eyebrow?: string }).eyebrow).toBe("Antes<b>");
      expect(html(b)).toContain("Antes&lt;b&gt;");
      expect(blocksToHtml([b])).toContain("<p>Antes&lt;b&gt;</p>");
    });
  }
});

describe("Aspecto del apartado abierto", () => {
  for (const type of ["faq", "accordion"] as const) {
    it(`${type}: sin configurar no añade nada; con colores válidos, estilo solo para el abierto`, () => {
      expect(html(block(type))).not.toContain("data-acc-open");
      const out = html(block(type, { openBg: "#112233", openTitleColor: "#445566", openBorder: "red;}body{x" }));
      expect(out).toContain('data-acc-open="b1"');
      expect(out).toContain("background-color:#112233");
      expect(out).toContain("summary{color:#445566}");
      expect(out).not.toContain("body{x");
    });
  }
});

describe("Composición de la cabecera y de «Texto e imagen»", () => {
  const columns = (extra: Record<string, unknown>) => block("columns", { imageUrl: "/uploads/a.jpg", ...extra });

  it("sin proporción elegida la foto sigue en 4:3; con ella, la propia de cada pantalla", () => {
    expect(html(columns({}))).toContain("aspect-[4/3] w-full rounded-2xl");
    expect("ratio" in (columns({ ratio: "4-3", ratioMobile: "same" }).data as object)).toBe(false);
    expect(html(columns({ ratio: "16-10" }))).toContain("aspect-[16/10]");
    expect(html(columns({ ratio: "16-10", ratioMobile: "1-1" }))).toContain("aspect-square md:aspect-[16/10]");
  });

  it("cabecera con foto lateral fundida y prioridad de carga", () => {
    const out = html(block("hero", { imageUrl: "/uploads/a.jpg", layout: "fade" }));
    expect(out).toContain('data-composition="fade"');
    expect(out).toContain("aspect-[16/10]");
    expect(out.toLowerCase()).toContain('fetchpriority="high"');
  });

  it("migas antes del antetítulo, una sola navegación", () => {
    const hero = block("hero", { crumbs: "on", eyebrow: "Antetitulo de prueba" });
    const out = html(hero);
    expect(out.match(/<nav /g)).toHaveLength(1);
    expect(out).toContain('aria-current="page"');
    expect(out.indexOf("<nav ")).toBeLessThan(out.indexOf("Antetitulo de prueba"));
    expect(html(block("hero"))).not.toContain("<nav ");
  });
});
