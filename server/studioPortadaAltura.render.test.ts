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

import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { createBlock, DEFAULT_BLOCK_STYLE, type PageBlock } from "../shared/pageBlocks";

const html = (type: "hero" | "slideshow" | "text", style?: Record<string, unknown>) => {
  const block = { ...createBlock(type), id: "p1", ...(style ? { style: { ...DEFAULT_BLOCK_STYLE, ...style } } : {}) } as PageBlock;
  return renderToStaticMarkup(React.createElement(Router, { ssrPath: "/" }, React.createElement(PageBlocksView, { blocks: [block] })));
};
const FILL = "[&amp;_[data-qr-height]]:flex-1";

describe("portada y presentación con altura mínima", () => {
  it("la foto llena la altura elegida, también si solo se fija la del móvil", () => {
    for (const type of ["hero", "slideshow"] as const) {
      expect(html(type, { minHeightM: 700 })).toContain(FILL);
      expect(html(type, { minHeight: "custom", minHeightPx: 900 })).toContain(FILL);
    }
  });

  it("sin altura mínima, la portada conserva su altura propia", () => {
    expect(html("hero")).not.toContain(FILL);
    expect(html("slideshow")).not.toContain(FILL);
  });

  it("los demás bloques no cambian", () => {
    expect(html("text", { minHeight: "custom", minHeightPx: 900 })).not.toContain(FILL);
  });
});
