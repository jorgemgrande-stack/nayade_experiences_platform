// @vitest-environment node
/**
 * Un bloque sin medidas interiores (`geo`) se pinta EXACTAMENTE igual que antes de que existieran: web, vista previa y lienzo.
 * `studioGeometriaAntes.json` es el render de la rama base (SHA dentro del fichero), generado con este mismo test sobre su código:
 *   git checkout <base> -- client shared && STUDIO_FIXTURE=<base> npx vitest run server/studioGeometriaSinMedidas.test.ts
 * No se regenera con el código nuevo: dejaría de comparar con el de antes.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView, StudioEditContext, type StudioEdit } from "../client/src/components/site/PageBlocksView";

const FILE = "server/__fixtures__/studioGeometriaAntes.json";
const render = (blocks: PageBlock[], preview: boolean, ed?: Partial<StudioEdit>) => {
  const view = createElement(PageBlocksView, { blocks, preview });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, ed ? createElement(StudioEditContext.Provider, { value: ed as StudioEdit }, view) : view)));
};
const px = (v: number) => ({ kind: "len", len: { v, u: "px" } });
const make = (type: BlockType, data: object = {}, extra: object = {}, id = "b1"): PageBlock => ({ ...createBlock(type), id, ...extra, data: { ...createBlock(type).data, ...data } }) as PageBlock;

const CTA = { buttonLabel: "Ir", buttonUrl: "/ir", secondaryLabel: "Más", secondaryUrl: "/mas" };
const CARDS = { items: [{ title: "T", text: "t", iconUrl: "/uploads/i.png", buttonLabel: "Ir", buttonUrl: "/ir", button2Label: "Más", button2Url: "/mas", backTitle: "R", backButtonLabel: "Ver", backButtonUrl: "/r" }] };
// Con las medidas exteriores que ya existían, que no son `geo`
const BOX = { box: { desktop: { maxW: px(900), minH: px(300) }, mobile: { w: { kind: "len", len: { v: 100, u: "%" } } } } };
const FAQ = { items: [{ question: "¿Uno?", answer: "Sí" }, { question: "¿Dos?", answer: "" }] };
const inside = () => [{ blocks: [make("faq", FAQ, {}, "n1"), make("text", {}, {}, "n2")] }, { blocks: [make("cards", CARDS, {}, "n3"), make("button", {}, {}, "n4")] }];

const CASES: Record<string, PageBlock> = {
  acordeon: make("accordion"),
  acordeonConCaja: make("accordion", { exclusive: "on", toggleAll: "on" }, BOX),
  preguntas: make("faq", FAQ),
  preguntasConCaja: make("faq", FAQ, BOX),
  seccion: make("section", { columns: inside() }),
  seccionConCaja: make("section", { width: "full", columns: inside() }, { box: { desktop: { contentMax: px(1303), cols: { gapX: { v: 24, u: "px" } } } } }),
  seccionCarrusel: make("section", { composition: "carousel", columns: inside() }),
  portadaDividida: make("section", { composition: "split", columns: [{ blocks: [make("heading", {}, {}, "n1"), make("button", {}, {}, "n2"), make("faq", FAQ, {}, "n5")] }, { blocks: [make("image", { url: "/uploads/a.jpg" }, {}, "n3")] }] }),
  tarjetas: make("cards", CARDS),
  tarjetasConCaja: make("cards", CARDS, BOX),
  tarjetasSobreFoto: make("cards", { ...CARDS, variant: "overlay" }),
  tarjetasReverso: make("cards", { ...CARDS, variant: "flip" }),
  ventajas: make("features"),
  ventajasEnFilas: make("features", { variant: "rows" }),
  cifras: make("stats"),
  planes: make("pricing"),
  opiniones: make("testimonials"),
  opinionesEditorial: make("testimonials", { layout: "editorial" }),
  boton: make("button"),
  botonEnlace: make("button", { variant: "link" }),
  botonConCaja: make("button", {}, BOX),
  grupoDeBotones: make("button_group"),
  llamada: make("cta", CTA),
  portada: make("hero", CTA),
  cabeceraDividida: make("hero", { ...CTA, imageUrl: "/uploads/a.jpg", layout: "split" }),
  texto: make("text"),
  titular: make("heading"),
  imagen: make("image", { url: "/uploads/a.jpg" }),
  textoEImagen: make("columns", { buttonLabel: "Ir", buttonUrl: "/ir" }),
};
const canvas = { selectedId: null, device: "desktop", readOnly: true, raw: new Map(), onSelect: () => undefined, onText: () => undefined, dragTypes: () => false } as unknown as Partial<StudioEdit>;
const output = () => Object.fromEntries(Object.entries(CASES).map(([k, b]) => { const s = normalizeBlocks([b]); return [k, { web: render(s, false), preview: render(s, true), canvas: render(s, true, canvas) }]; }));

if (process.env.STUDIO_FIXTURE) {
  it("genera el render de la base", () => {
    mkdirSync("server/__fixtures__", { recursive: true });
    writeFileSync(FILE, `${JSON.stringify({ base: process.env.STUDIO_FIXTURE, cases: output() }, null, 1)}\n`);
  });
} else {
  const before = JSON.parse(readFileSync(FILE, "utf8")) as { cases: ReturnType<typeof output> };
  const now = output();
  describe("sin medidas interiores, el HTML y el CSS son los de la base", () => {
    it("compara todos los casos", () => expect(Object.keys(before.cases)).toEqual(Object.keys(CASES)));
    it.each(Object.keys(CASES))("%s", (k) => {
      expect(now[k]).toEqual(before.cases[k]);
      expect(now[k].web).not.toContain("data-geo");
    });
  });
}
