// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { normalizeLook } from "../shared/studio/look";
import { lookCss } from "../shared/studio/lookCss";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

/** Borde en degradado, placa desplazada y marco de ventana personalizable. */
const h = { isColor: (v: unknown) => typeof v === "string" && (/^#[0-9a-f]{6}$/i.test(v) || v === "primary" || v === "background"), safeUrl: (v: unknown) => String(v ?? "") };
const make = (type: BlockType, data: object): PageBlock => {
  const b = createBlock(type);
  return normalizeBlocks([{ ...b, id: "b1", data: { ...b.data, ...data } }])[0];
};
const render = (b: PageBlock) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: [b] }))));

describe("borde en degradado y placa", () => {
  it("acota y descarta lo que no sea un color conocido", () => {
    expect(normalizeLook({ base: { ring: { w: 99, color: "#112233", color2: "red;}", angle: 10 } } }, h)).toBeUndefined();
    expect(normalizeLook({ base: { ring: { w: 99, color: "#112233", color2: "#445566", angle: 999, target: "x{" }, plate: { color: "#112233", x: 999, y: -999, rotate: 90 } } }, h)?.base).toEqual({
      ring: { w: 32, color: "#112233", color2: "#445566", angle: 360 },
      plate: { color: "#112233", x: 200, y: -200, rotate: 45 },
    });
  });

  it("alrededor del bloque va en un pseudoelemento; alrededor de las imágenes, en las imágenes", () => {
    const block = lookCss({ base: { ring: { w: 2, color: "#112233", color2: "#445566", angle: 90 } } }, "b1");
    expect(block).toContain('[data-lk="b1"]::before{content:""');
    expect(block).toContain("mask-composite:exclude");
    expect(block).toContain(':where([data-lk="b1"]){position:relative}');
    const media = lookCss({ base: { ring: { w: 2, color: "#112233", color2: "#445566", angle: 90, target: "media" } } }, "b1");
    expect(media).toContain('[data-lk="b1"] img:not([data-fx="icon"]){padding:2px!important');
    expect(media).not.toContain("::before");
  });

  it("la placa queda detrás, se puede cambiar por tamaño y no se recorta con las esquinas", () => {
    const css = lookCss({ base: { radius: { tl: 12 }, plate: { color: "#112233", x: 16, y: -16, rotate: -3 } }, mobile: { plate: { color: "#112233", x: 4, y: -4 } } }, "b1");
    expect(css).toContain('[data-lk="b1"]::after{');
    expect(css).toContain("translate(16px,-16px) rotate(-3deg)");
    expect(css).toContain("z-index:-1");
    expect(css).toContain("translate(4px,-4px)");
    expect(css).not.toContain("overflow:hidden");
    expect(lookCss({ base: { radius: { tl: 12 } } }, "b1")).toContain("overflow:hidden");
  });
});

describe("placa y borde por tamaño", () => {
  const plate = { color: "#112233", x: 16, y: -16 };
  it("una placa solo de móvil o al pasar el ratón no se recorta, y no hay desplazamiento lateral", () => {
    for (const k of ["mobile", "hover"] as const) {
      const css = lookCss({ base: { radius: { tl: 12 } }, [k]: { plate } }, "b1");
      expect(css).not.toContain("overflow:hidden");
      expect(css).toContain("body{overflow-x:clip}");
    }
    expect(lookCss({ base: { radius: { tl: 12 } } }, "b1")).not.toContain("body{");
  });

  it("cambiar en móvil el sitio del borde retira el de ordenador", () => {
    const ring = { w: 2, color: "#112233", color2: "#445566", angle: 90 };
    expect(lookCss({ base: { ring }, mobile: { ring: { ...ring, target: "media" } } }, "b1")).toContain('[data-lk="b1"]::before{content:none}');
    expect(lookCss({ base: { ring: { ...ring, target: "media" } }, mobile: { ring } }, "b1")).toContain("padding:0!important;background:none!important");
  });
});

describe("marco de ventana", () => {
  it("imagen: sin ajustes propios, la barra de siempre; con título, se ve el título y no la dirección de relleno", () => {
    const plain = render(make("image", { url: "/a.png", frame: "browser" }));
    expect(plain).toContain("tu-empresa.example");
    expect(plain).toContain("bg-amber-400/80");
    const own = render(make("image", { url: "/a.png", frame: "browser", frameTitle: "Elephant Core · Clientes", frameDots: "first", frameBarColor: "#ffffff" }));
    expect(own).toContain("Elephant Core · Clientes");
    expect(own).not.toContain("tu-empresa.example");
    expect(own).not.toContain("bg-amber-400/80");
    expect(own).toContain("background-color:#ffffff");
  });

  it("pestañas: marco y margen opcionales, con el título de cada pestaña", () => {
    const items = [{ label: "Uno", text: "t", imageUrl: "/a.png", imageAlt: "A", frameTitle: "Clientes" }];
    expect(render(make("tabs", { items }))).not.toContain("data-window-bar");
    const html = render(make("tabs", { items, imageFrame: "browser", imageInset: "28" }));
    expect(html).toContain("data-window-bar");
    expect(html).toContain("Clientes");
    expect(html).toContain("padding:28px");
  });
});
