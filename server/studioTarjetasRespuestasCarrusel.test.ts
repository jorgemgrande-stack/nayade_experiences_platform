// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { carouselPro } from "../shared/studio/carrusel";
import { layoutCss } from "../shared/studio/layoutCss";
import { untranslatedFields } from "../shared/i18n";
import { losslessPlan } from "../shared/studio/compositionLossless";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

/** Antetítulo propio en tarjetas, espaciado de la respuesta en acordeón/preguntas y carrusel sin recorte. */
const make = (type: BlockType, data: object = {}, extra: object = {}): PageBlock => {
  const b = createBlock(type);
  return normalizeBlocks([{ ...b, id: "b1", data: { ...b.data, ...data }, ...extra }])[0];
};
const render = (blocks: PageBlock[]) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks }))));

const card = { imageUrl: "", imageAlt: "", title: "Gestiona tu empresa", text: "Texto", buttonLabel: "", buttonUrl: "" };
const feature = { icon: "check", title: "Ventaja", text: "Texto", linkLabel: "", linkUrl: "" };

describe("antetítulo propio en tarjetas y ventajas", () => {
  it("se guarda, se pinta antes del título y sin él no cambia nada", () => {
    for (const [type, item] of [["cards", card], ["features", feature]] as const) {
      const con = make(type, { items: [{ ...item, eyebrow: "Elephant Core" }] });
      const html = render([con]);
      expect((con.data as { items: Array<{ eyebrow?: string }> }).items[0].eyebrow).toBe("Elephant Core");
      expect(html.indexOf("Elephant Core")).toBeGreaterThan(-1);
      expect(html.indexOf("Elephant Core")).toBeLessThan(html.indexOf(item.title));
      const sin = make(type, { items: [{ ...item, eyebrow: "" }] });
      expect("eyebrow" in (sin.data as { items: object[] }).items[0]).toBe(false);
      expect(render([sin])).not.toContain("tracking-widest");
    }
  });
});

describe("espaciado de la respuesta", () => {
  it.each([["accordion", { title: "Uno", text: "Respuesta" }], ["faq", { question: "Uno", answer: "Respuesta" }]] as const)("%s: medida propia solo para la respuesta", (type, item) => {
    const geo = { desktop: { geo: { answers: { pad: { b: { v: 40, u: "px" } } } } } };
    const b = make(type, { items: [item] }, { box: geo });
    expect(b.box).toEqual(geo);
    expect(layoutCss(b)).toContain('[data-geo="answer"]{padding-bottom:40px!important}');
    expect(render([b])).toContain('data-geo="answer"');
    expect(render([make(type, { items: [item] })])).not.toContain("data-geo");
  });
});

describe("carrusel de imágenes sin recorte", () => {
  const images = [{ url: "/a.png", alt: "A" }, { url: "/b.png", alt: "B" }];
  it("«natural» quita el recorte 4:3; de serie sigue igual", () => {
    const de = make("carousel", { images });
    expect("fit" in de.data).toBe(false);
    expect(render([de])).toContain("aspect-[4/3]");
    const natural = make("carousel", { images, fit: "natural" });
    expect(render([natural])).not.toContain("aspect-[4/3]");
    expect(carouselPro(natural.data as unknown as Record<string, unknown>).natural).toBe(true);
    expect("fit" in make("carousel", { images, fit: "otra" }).data).toBe(false);
  });
});

describe("ajustes de la revisión", () => {
  it("una respuesta vacía no deja hueco aunque el bloque tenga medidas", () => {
    for (const [type, item] of [["accordion", { title: "Uno", text: "" }], ["faq", { question: "Uno", answer: "" }]] as const) {
      const b = make(type, { items: [item] }, { box: { desktop: { geo: { content: { maxW: { kind: "len", len: { v: 800, u: "px" } } } } } } });
      expect(render([b])).not.toContain('data-geo="answer"');
    }
  });

  it("el carrusel sin recorte no cuenta como texto sin traducir", () => {
    const b = make("carousel", { images: [{ url: "/a.png", alt: "" }], fit: "natural" });
    expect(untranslatedFields([b], [b]).join(" ")).not.toContain("fit");
  });

  it("al convertir las ventajas en composición el antetítulo se conserva", () => {
    const b = make("features", { items: [{ ...feature, eyebrow: "Elephant Core" }] });
    const plan = losslessPlan(b);
    expect(JSON.stringify(plan)).toContain("Elephant Core");
  });
});
