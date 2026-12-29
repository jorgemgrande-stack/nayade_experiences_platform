// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

// Sin red ni proveedores: el idioma de la web es el español
// ES-047 (#2033): PageBlocksView carga los puntos de ruptura con tRPC; sin proveedor se sustituye por una versión inerte
vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

const GRAD = { layers: [{ kind: "gradient", color: "#112233", color2: "#445566", angle: 90, opacity: 100, blend: "normal" }], text: "light" };
const IMG = { layers: [{ kind: "image", url: "/uploads/a.jpg", fit: "cover", position: "center", opacity: 100, blend: "normal" }, { kind: "color", color: "#000000", opacity: 55, blend: "normal" }], look: { radius: { tl: 24, tr: 24, br: 24, bl: 24 } }, text: "light" };

function html(type: "cards" | "features" | "stats" | "testimonials" | "pricing", withApp: boolean): string {
  const b = createBlock(type) as unknown as { data: Record<string, Array<Record<string, unknown>>> };
  const key = type === "pricing" ? "plans" : "items";
  if (withApp) {
    b.data[key][0] = { ...b.data[key][0], app: GRAD };
    b.data[key][1] = { ...b.data[key][1], app: IMG };
  }
  const blocks = normalizeBlocks([{ ...(b as unknown as PageBlock), id: "b1" }]);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks, preview: true }))));
}

describe("BE-07 render: una apariencia distinta por tarjeta", () => {
  it("tarjeta 1 con degradado, 2 con imagen y superposición, 3 sin nada", () => {
    const out = html("cards", true);
    const arts = out.split("<article").slice(1);
    expect(arts.length).toBeGreaterThanOrEqual(3);
    expect(arts[0]).toContain("linear-gradient(90deg");
    expect(arts[0]).toContain("--foreground:#ffffff");
    expect(arts[1]).toContain("/uploads/a.jpg");
    expect(arts[1]).toContain("border-top-left-radius:24px");
    expect(arts[1]).toMatch(/background-color:#000000/);
    expect(arts[2]).not.toContain("data-ia");
    expect(arts[2]).not.toContain("data-bg-layer");
  });

  it("no regresión: sin `app` el HTML no contiene nada de BE-07", () => {
    for (const t of ["cards", "features", "stats", "testimonials", "pricing"] as const) {
      const out = html(t, false);
      expect(out, t).not.toContain("data-ia");
      expect(out, t).not.toContain("data-bg-layer");
    }
  });

  it("también en ventajas, cifras, opiniones y planes", () => {
    for (const t of ["features", "stats", "testimonials", "pricing"] as const) {
      const out = html(t, true);
      expect(out, t).toContain("linear-gradient(90deg");
      expect(out, t).toContain("/uploads/a.jpg");
    }
  });
});
