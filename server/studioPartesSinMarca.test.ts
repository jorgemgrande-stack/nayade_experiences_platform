// @vitest-environment node
/**
 * Lo ya guardado se publica igual que antes de que existieran las partes interiores. `studioPartesAntes.json` es el render de la
 * rama base (SHA dentro del fichero), generado con este mismo test sobre el código de la base:
 *   git checkout <base> -- client shared && STUDIO_FIXTURE=<base> npx vitest run server/studioPartesSinMarca.test.ts
 * No se regenera con el código nuevo: dejaría de comparar con el de antes.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { copyItemStyle, normalizeParts, pasteItemStyle, resetPartStyle, setPartColor, setPartHidden, setPartType, type PartStyles } from "../shared/studio/parts";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView, StudioEditContext, type StudioEdit } from "../client/src/components/site/PageBlocksView";

const FILE = "server/__fixtures__/studioPartesAntes.json";
const render = (blocks: PageBlock[], preview: boolean, ed?: Partial<StudioEdit>) => {
  const view = createElement(PageBlocksView, { blocks, preview });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, ed ? createElement(StudioEditContext.Provider, { value: ed as StudioEdit }, view) : view)));
};
const make = (type: "features" | "tabs" | "cards", items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}, parts?: Record<string, unknown>): PageBlock =>
  ({ ...createBlock(type, { items, ...extra } as never), id: "b1", ...(parts ? { parts } : {}) }) as PageBlock;

// Datos inventados con la forma del caso real: siete fichas y tipografía guardada en texto, título y etiqueta de cada una
const OLD = { color: "#4a505b", type: { fontSize: { v: 15, u: "px" }, fontWeight: 400, lineHeight: 1.5, letterSpacing: 0 } };
const TABS = Array.from({ length: 7 }, (_, i) => ({ label: `Ficha ${i + 1}`, title: `Título ${i + 1}`, text: `Texto ${i + 1}`, badge: `Etiqueta ${i + 1}`, bullets: "Uno\nDos", imageUrl: `/uploads/${i}.jpg`, imageAlt: "Foto", linkLabel: "Ver", linkUrl: `/f${i}` }));
const OLD_PARTS = Object.fromEntries(TABS.flatMap((_, i) => ["text", "title", "badge"].map((f) => [`items.${i}.${f}`, OLD])));
const FEATURES = [{ icon: "check", title: "A", text: "a", linkLabel: "Ver", linkUrl: "/a" }, { icon: "star", title: "B", text: "b", linkLabel: "", linkUrl: "", imageUrl: "/uploads/b.jpg", imageAlt: "B" }];
const CARDS = [{ title: "T", text: "t", iconUrl: "/uploads/i.png", buttonLabel: "Ir", buttonUrl: "/ir", button2Label: "Más", button2Url: "/mas", backTitle: "R", backIconUrl: "/uploads/r.png" }];
const CARD_PARTS = { "items.0.buttonLabel": { hidden: true }, "items.0.button2Label": { color: "#111111", hoverColor: "#222222" }, "items.0.iconUrl": { color: "#333333", bg: "#444444", size: "l" }, "items.0.title": OLD };

const CASES: Record<string, PageBlock> = {
  portada: make("tabs", TABS, { layout: "side", numbered: "on" }, OLD_PARTS),
  portadaArriba: make("tabs", TABS, {}, { ...OLD_PARTS, title: { color: "#ff0000" } }),
  ordenPorDispositivo: make("tabs", TABS, { panelOrder: "title,text,image", panelOrderMobile: "text,image" }, { ...OLD_PARTS, title: { color: "#ff0000", size: "l" } }),
  fotoAlLado: make("tabs", TABS.map((t) => ({ ...t, panelLayout: "side", panelStyle: "dark", orderTablet: "text,image" })), {}, OLD_PARTS),
  soloTexto: make("tabs", TABS.map(({ label, text }) => ({ label, text })), {}, OLD_PARTS),
  partesQuitadas: make("tabs", TABS, {}, { "items.0.title": { hidden: true }, "items.0.label": { hidden: true }, "items.0.imageUrl": { hidden: true, radius: "l" } }),
  sinPartes: make("tabs", TABS),
  ventajas: make("features", FEATURES),
  ventajasConPartes: make("features", FEATURES, { variant: "rows" }, { "items.0.linkLabel": OLD, "items.0.icon": { color: "#111111", bg: "#222222", size: "l", hidden: true }, "items.1.imageUrl": { hidden: true, radius: "l" }, "items.0.title": OLD }),
  tarjetas: make("cards", CARDS, {}, CARD_PARTS),
  tarjetasSobreFoto: make("cards", CARDS, { variant: "overlay" }, CARD_PARTS),
  tarjetasReverso: make("cards", CARDS, { variant: "flip" }, CARD_PARTS),
};
const output = () => Object.fromEntries(Object.entries(CASES).map(([k, b]) => { const s = normalizeBlocks([b]); return [k, { parts: s[0].parts ?? null, web: render(s, false), preview: render(s, true) }]; }));

if (process.env.STUDIO_FIXTURE) {
  it("genera el render de la base", () => {
    mkdirSync("server/__fixtures__", { recursive: true });
    writeFileSync(FILE, `${JSON.stringify({ base: process.env.STUDIO_FIXTURE, cases: output() }, null, 1)}\n`);
    expect(existsSync(FILE)).toBe(true);
  });
} else {
  const before = JSON.parse(readFileSync(FILE, "utf8")) as { cases: ReturnType<typeof output> };
  const now = output();
  describe("lo guardado sin marca se publica idéntico a la base", () => {
    it.each(Object.keys(CASES))("%s", (k) => expect(now[k]).toEqual(before.cases[k]));
    it("compara todos los casos", () => expect(Object.keys(before.cases)).toEqual(Object.keys(CASES)));
  });

  describe("la marca la escribe la edición y solo activa esa parte", () => {
    const edited = () => normalizeBlocks([setPartType(CASES.portada, "items.2.title", "desktop", "fontWeight", 700)])[0];
    it("editar una parte la marca; las demás siguen dormidas, también tras guardar y reabrir", () => {
      const b = normalizeBlocks([edited()])[0];
      expect(b.parts!["items.2.title"]).toEqual({ ...OLD, type: { ...OLD.type, fontWeight: 700 }, v: 2 });
      expect(Object.entries(b.parts!).filter(([, p]) => p.v).map(([k]) => k)).toEqual(["items.2.title"]);
      const out = render([b], false);
      expect(out).toMatch(/<h3 [^>]*data-part="items\.2\.title"/);
      expect(out.match(/<\w+ [^>]*data-part="items\./g)).toHaveLength(1);
      // Fuera de la hoja de estilos y de esa parte, el HTML es el de siempre
      const strip = (h: string) => h.replace(/<style>.*?<\/style>/g, "").replace(/ data-part="items\.2\.title"/, "");
      expect(strip(out).replace(/ class="([^"]*)"/g, "")).toBe(strip(before.cases.portada.web).replace(/ class="([^"]*)"/g, ""));
    });
    it("todas las formas de editar escriben la marca; borrar el último ajuste la retira", () => {
      const k = "items.0.badge";
      expect(setPartColor(CASES.sinPartes, k, "#123456").parts).toEqual({ [k]: { color: "#123456", v: 2 } });
      expect(setPartHidden(CASES.sinPartes, k, true).parts).toEqual({ [k]: { hidden: true, v: 2 } });
      expect(setPartColor(setPartColor(CASES.sinPartes, k, "#123456"), k, undefined).parts).toBeUndefined();
      expect(resetPartStyle(CASES.portada, k).parts![k]).toBeUndefined();
      const pasted = pasteItemStyle(CASES.portada, "items", 3, copyItemStyle(CASES.portada, "items", 0));
      expect(pasted.parts!["items.3.title"].v).toBe(2);
      expect(pasted.parts!["items.0.title"].v).toBeUndefined();
      expect(setPartColor(CASES.sinPartes, "title", "#123456").parts).toEqual({ title: { color: "#123456" } });
    });
    it("la marca sola o con otro valor no se guarda", () => {
      expect(normalizeParts({ "items.0.title": { v: 2 } })).toBeUndefined();
      expect(normalizeParts({ "items.0.title": { v: 3, color: "#111111" } } as unknown as PartStyles)).toEqual({ "items.0.title": { color: "#111111" } });
    });
    it("en el lienzo tampoco se aplica lo dormido: se puede seleccionar, sin clave", () => {
      const ed = { selectedId: "b1", device: "desktop", readOnly: false, raw: new Map([["b1", CASES.portada]]), selectedPart: { blockId: "b1", key: "items.0.title" }, onSelect: () => undefined, onText: () => undefined, dragTypes: () => false } as unknown as Partial<StudioEdit>;
      const out = render([CASES.portada], true, ed);
      expect(out).not.toMatch(/<\w+ [^>]*data-part="items\./);
      expect(out).toMatch(/<h3 [^>]*data-part-selected=""/);
    });
  });
}
