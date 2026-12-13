/**
 * Elephant Studio: portada y presentación con altura mínima. La altura es la de la foto: las capas hasta ella crecen y la
 * llenan, para que el bloque no crezca dejando un hueco bajo la diapositiva.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

(globalThis as { React?: unknown }).React = React;

vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));

import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { createBlock, DEFAULT_BLOCK_STYLE, type PageBlock } from "../shared/pageBlocks";

const html = (type: "hero" | "slideshow" | "text", style?: Record<string, unknown>) => {
  const block = { ...createBlock(type), id: "p1", ...(style ? { style: { ...DEFAULT_BLOCK_STYLE, ...style } } : {}) } as PageBlock;
  return renderToStaticMarkup(React.createElement(Router, { ssrPath: "/" }, React.createElement(PageBlocksView, { blocks: [block] })));
};
const FILL = "[&amp;_[data-qr-height]]:flex-1";

describe("portada y presentación con altura mínima", () => {
  it("lo ya publicado no cambia: sin activarlo, la foto conserva su propia altura aunque el bloque tenga altura mínima", () => {
    for (const type of ["hero", "slideshow"] as const) {
      expect(html(type, { minHeightM: 700 })).not.toContain(FILL);
      expect(html(type, { minHeight: "custom", minHeightPx: 900 })).not.toContain(FILL);
    }
  });

  it("activado, la foto llena la altura elegida, también si solo se fija la del móvil", () => {
    for (const type of ["hero", "slideshow"] as const) {
      expect(html(type, { coverFill: "on", minHeightM: 700 })).toContain(FILL);
      expect(html(type, { coverFill: "on", minHeight: "custom", minHeightPx: 900 })).toContain(FILL);
    }
  });

  it("sin altura mínima, o en otros bloques, no hace nada", () => {
    expect(html("hero", { coverFill: "on" })).not.toContain(FILL);
    expect(html("slideshow")).not.toContain(FILL);
    expect(html("text", { coverFill: "on", minHeight: "custom", minHeightPx: 900 })).not.toContain(FILL);
  });

  it("se guarda al publicar y solo cuando está activado", () => {
    const saved = (style: Record<string, unknown>) => normalizeBlocks([{ ...createBlock("hero"), id: "p1", style }])[0].style;
    expect(saved({ minHeightM: 700, coverFill: "on" })).toMatchObject({ coverFill: "on" });
    expect(saved({ minHeightM: 700 })).toMatchObject({ coverFill: "off" });
  });
});
