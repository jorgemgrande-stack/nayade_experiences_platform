// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { STUDIO_DE } from "../shared/i18n/studioLabels";
import { copyBoxToAll, setBoxSpec } from "../shared/studio/boxModel";
import { scaleGroup } from "../shared/studio/groupScale";
import { GEO_BY_TYPE, GEO_FORM_REGIONS, normalizeInnerGeometry } from "../shared/studio/innerGeometry";
import { layoutCss } from "../shared/studio/layoutCss";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

/** BE-24, BE-28, BE-34: medidas interiores por dispositivo. */
const px = (v: number) => ({ v, u: "px" });
const dim = (v: number) => ({ kind: "len", len: px(v) });
const make = (type: BlockType, box: object): PageBlock => normalizeBlocks([{ ...createBlock(type), id: "b1", box }])[0];
const render = (blocks: PageBlock[], preview: boolean) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks, preview }))));
const media = (css: string, q: string) => css.split("@media ").filter((x) => x.startsWith(q)).join("");

describe("medidas interiores: modelo", () => {
  it("acota números, descarta texto libre y no guarda nada vacío", () => {
    expect(normalizeInnerGeometry({ page: { pad: { l: { v: 1, u: "px;}x{" }, r: { v: -9, u: "px" }, t: { v: 9999, u: "px" }, b: { v: 80, u: "%" } }, align: "left}" }, evil: { maxW: dim(1) } })).toEqual({ page: { pad: { r: px(0), t: px(400), b: { v: 25, u: "%" } } } });
    expect(normalizeInnerGeometry({ rows: { minH: { kind: "kw", kw: "auto" } }, items: {} })).toBeUndefined();
  });

  it("cada dispositivo es independiente y sobrevive a guardar, publicar y reabrir", () => {
    const b = make("accordion", { desktop: { geo: { content: { maxW: dim(1268) }, rows: { minH: dim(61) } } }, mobile: { geo: { rows: { minH: dim(52) } } } });
    const back = rowToBlock({ ...blockToRowData(b), type: b.type }) as PageBlock;
    expect(back.box).toEqual(b.box);
    expect(normalizeBlocks([back])[0].box).toEqual(b.box);
    const css = layoutCss(back);
    expect(media(css, "(min-width:1024px)")).toContain("min-height:61px!important");
    expect(media(css, "(max-width:767.98px)")).toContain("min-height:52px!important");
    expect(media(css, "(max-width:767.98px)")).not.toContain("1268px");
    expect(css.split("@media ")).toHaveLength(3);
    const reset = setBoxSpec(back.box, "desktop", undefined);
    expect(reset?.desktop).toBeUndefined();
    expect(reset?.mobile).toEqual(b.box?.mobile);
    expect(copyBoxToAll(b.box, "mobile")?.tablet).toEqual(b.box?.mobile);
  });

  it("solo genera las medidas que tiene ese tipo de bloque", () => {
    expect(layoutCss(make("text", { desktop: { geo: { rows: { minH: dim(61) }, actions: { align: "start" } } } }))).toBe("");
    expect(layoutCss(make("faq", { desktop: { geo: { items: { maxW: dim(300) } } } }))).toBe("");
  });

  it("el escalado de un conjunto también escala las medidas interiores", () => {
    const b = { ...make("cards", { desktop: { geo: { content: { maxW: dim(1000), gapX: px(20) }, items: { minH: dim(200), pad: { t: px(10) } } } } }), group: { id: "g", name: "g" } } as PageBlock;
    expect(scaleGroup([b], "g", "desktop", 150).blocks[0].box?.desktop?.geo).toEqual({ content: { maxW: dim(1500), gapX: px(30) }, items: { minH: dim(300), pad: { t: px(15) } } });
  });
});

describe("medidas interiores: el lienzo, la vista previa y la web pintan lo mismo", () => {
  const MARK: Record<string, (t: BlockType) => string> = {
    page: (t) => (t === "section" ? 'data-geo-page="b1"' : '<section'),
    content: () => 'data-geo="content"',
    items: (t) => (t === "tabs" ? "data-tab-box" : t === "accordion" || t === "faq" ? 'data-geo="item"' : 'data-fx="item"'),
    rows: () => 'data-geo="row"',
    answers: () => 'data-geo="answer"',
    actions: () => 'data-geo="actions"',
  };
  it("cada parte ofrecida existe en el HTML del bloque", () => {
    // Los que dependen de datos del servidor o de contenido propio solo tienen marco
    for (const [type, regions] of Object.entries(GEO_BY_TYPE) as Array<[BlockType, object]>) {
      // Las partes de formulario no llevan marca en el HTML (van al elemento): studioMedidasFormulario.test.ts
      const keys = Object.keys(regions).filter((k) => !(GEO_FORM_REGIONS as readonly string[]).includes(k));
      if (!keys.length || (keys.length === 1 && keys[0] === "page" && type !== "section")) continue;
      const b = createBlock(type) as PageBlock;
      const data = b.data as Record<string, unknown>;
      if (type === "image") data.url = "/uploads/a.jpg";
      if (type === "hero" || type === "cta") Object.assign(data, { buttonLabel: "Ir", buttonUrl: "/x" });
      if (type === "cards") Object.assign((data.items as object[])[0], { buttonLabel: "Ir", buttonUrl: "/x" });
      let out = "";
      try { out = render(normalizeBlocks([{ ...b, id: "b1", box: { mobile: { geo: { [keys[0]]: { align: "start", maxW: dim(300) } } } } }]), true); } catch (e) {
        // `newsletter` y `trial_signup` piden el cliente tRPC, que aquí no existe
        if (type === "newsletter" || type === "trial_signup") continue;
        throw e;
      }
      for (const k of keys) expect(out, `${type}.${k}`).toContain(MARK[k](type));
    }
  });
  it("vista previa y web llevan la misma hoja", () => {
    const b = make("cta", { desktop: { geo: { actions: { align: "start" }, page: { pad: { l: { v: 68.5, u: "px" } } } } } });
    const css = layoutCss(b);
    expect(css).toContain("justify-content:flex-start!important");
    expect(css).toContain("padding-left:68.5px!important");
    for (const preview of [true, false]) expect(render([b], preview)).toContain(css);
  });
  it("las medidas de una sección no alcanzan a los bloques de dentro", () => {
    const css = layoutCss(make("section", { desktop: { geo: { page: { pad: { l: px(68) } } } } }));
    expect(css).toContain('[data-geo-page="b1"]{padding-left:68px!important}');
    expect(css).not.toContain("section.container");
  });
  it("preguntas frecuentes: solo con medidas propias el relleno vertical pasa a la fila", () => {
    const rows = render([make("faq", { desktop: { geo: { rows: { minH: dim(61) } } } })], false);
    expect(rows).toContain('[data-geo="row"]{min-height:61px!important}');
    expect(rows).toMatch(/<details data-geo="item" class="group px-5 \[&/);
    expect(rows).toMatch(/<summary data-geo="row" class="[^"]*gap-4 py-4 /);
    const plain = render([make("faq", { desktop: { w: dim(700) } })], false);
    expect(plain).toContain('class="group px-5 py-4 [&');
    expect(plain).not.toContain("data-geo");
  });
  it("sin medidas propias no hay hoja ni marco añadido", () => {
    expect(render([make("accordion", {})], false)).not.toContain("data-lay");
  });
});

describe("medidas interiores: panel", () => {
  const src = fs.readFileSync(path.resolve(__dirname, "../client/src/components/admin/studio/BoxEditor.tsx"), "utf8");
  it("se ofrece dentro de «Dimensiones y contenedores» y sus etiquetas tienen alemán", () => {
    expect(src).toContain("<InnerGeometryFields");
    for (const l of ["Marco del bloque", "Caja del contenido", "Cada tarjeta o apartado", "Fila visible de cada apartado", "Fila de botones", "Relleno arriba", "Relleno derecha", "Relleno abajo", "Relleno izquierda"]) {
      expect(src).toContain(`"${l}"`);
      expect(STUDIO_DE[l], l).toBeTruthy();
    }
  });
});
