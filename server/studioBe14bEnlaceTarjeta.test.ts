// @vitest-environment node
/**
 * BE-14b: enlace propio de cada tarjeta (`linkUrl`, `linkNew`, `linkLabel` en cada elemento de «Tarjetas»). Independiente por tarjeta,
 * mismas direcciones que los botones, ida y vuelta de la fila, duplicación, render en las tres variantes y editor inerte.
 */
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { duplicateBlock } from "../shared/pageBlocks";
import type { PageBlock } from "../shared/pageBlocks";
vi.mock("@/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("@/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], isLoading: false }) }));
import { PageBlocksView, StudioEditContext } from "../client/src/components/site/PageBlocksView";

const item = (title: string, extra: object = {}) => ({ imageUrl: "", imageAlt: "", title, text: "t", buttonLabel: "", buttonUrl: "", ...extra });
const cards = (items: object[], variant = "standard", extra: object = {}) => ({ id: "c", type: "cards", data: { title: "T", intro: "", layout: "grid", columns: "3", variant, items, ...extra } });
const view = (blocks: unknown[], opts: { preview?: boolean; edit?: boolean } = {}) => {
  const bs = normalizeBlocks(blocks);
  const el = createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: bs, preview: opts.preview }));
  return renderToStaticMarkup(opts.edit ? createElement(StudioEditContext.Provider, { value: new Proxy({ a11y: undefined, fx: undefined, itemFocus: null, selectedPart: null, selectedId: null, readOnly: false, device: "desktop", raw: new Map() }, { get: (t: any, k) => (k in t ? t[k] : () => false) }) as never }, el) : el);
};
const covers = (html: string) => html.match(/<a [^>]*data-blk-cover=""[^>]*>/g) ?? [];
const dataOf = (b: PageBlock) => (b.data as { items: Record<string, unknown>[] }).items;

describe("BE-14b saneado y persistencia", () => {
  it("conserva interno, ancla, externo, correo y teléfono; descarta javascript:/data:", () => {
    const [b] = normalizeBlocks([cards([
      item("a", { linkUrl: "/tienda" }), item("b", { linkUrl: "#servicios" }), item("c", { linkUrl: "https://ejemplo.org/x" }),
      item("d", { linkUrl: "mailto:a@b.es" }), item("e", { linkUrl: "tel:+34600000000" }), item("f", { linkUrl: "javascript:alert(1)" }), item("g", { linkUrl: "data:text/html,x" }),
    ])]);
    expect(dataOf(b).map((i) => i.linkUrl)).toEqual(["/tienda", "#servicios", "https://ejemplo.org/x", "mailto:a@b.es", "tel:+34600000000", undefined, undefined]);
  });
  it("campos dispersos: sin enlace no se guarda nada; `new` y el nombre se conservan", () => {
    const [b] = normalizeBlocks([cards([item("a"), item("b", { linkUrl: "/x", linkNew: "new", linkLabel: "Ir a X" }), item("c", { linkUrl: "/y", linkNew: "otra cosa" })])]);
    const it = dataOf(b);
    expect(it[0]).not.toHaveProperty("linkUrl");
    expect(it[0]).not.toHaveProperty("linkNew");
    expect(it[1]).toMatchObject({ linkUrl: "/x", linkNew: "new", linkLabel: "Ir a X" });
    expect(it[2].linkNew).toBeUndefined();
  });
  it("ida y vuelta por la fila de base de datos y duplicación (cada tarjeta conserva el suyo)", () => {
    const [b] = normalizeBlocks([cards([item("a", { linkUrl: "/a" }), item("b", { linkUrl: "https://x.org", linkNew: "new" }), item("c")])]);
    const back = rowToBlock(blockToRowData(b) as never);
    expect(dataOf(back as PageBlock).map((i) => i.linkUrl)).toEqual(["/a", "https://x.org", undefined]);
    const dup = duplicateBlock(b);
    expect(dup.id).not.toBe(b.id);
    expect(dataOf(dup).map((i) => i.linkUrl)).toEqual(["/a", "https://x.org", undefined]);
  });
});

describe("BE-14b render", () => {
  for (const variant of ["standard", "overlay", "flip"]) {
    it(`${variant}: solo las tarjetas con enlace llevan <a> estirado, cada una con el suyo`, () => {
      const html = view([cards([item("Uno", { linkUrl: "/uno" }), item("Dos"), item("Tres", { linkUrl: "https://ejemplo.org", linkNew: "new", linkLabel: "Abrir tres" })], variant)]);
      const cs = covers(html);
      expect(cs).toHaveLength(2);
      expect(cs[0]).toContain('href="/uno"');
      expect(cs[0]).toContain('aria-label="Uno"');
      expect(cs[1]).toContain('href="https://ejemplo.org"');
      expect(cs[1]).toContain('target="_blank"');
      expect(cs[1]).toContain('rel="noopener noreferrer"');
      expect(cs[1]).toContain('aria-label="Abrir tres"');
      expect((html.match(/data-blk-link=""/g) ?? []).length).toBe(2);
      expect(html).toContain("[data-blk-link]>a[data-blk-cover]");
    });
  }
  it("el enlace no envuelve el contenido (sin enlaces anidados) y el botón de dentro sigue siendo un enlace propio", () => {
    const html = view([cards([item("Uno", { linkUrl: "/uno", buttonLabel: "Reservar", buttonUrl: "/reservar" })])]);
    expect(covers(html)).toHaveLength(1);
    expect(html).not.toMatch(/<a [^>]*data-blk-cover[^>]*>[^<]/);
    expect(html).toContain('href="/reservar"');
  });
  it("sin enlaces en las tarjetas el HTML no cambia (ni marcas ni hoja de estilos)", () => {
    const html = view([cards([item("Uno"), item("Dos")])]);
    expect(html).not.toContain("data-blk");
    expect(html).not.toContain("blk-cover");
  });
  it("«toda la tarjeta» antiguo (cardLinkAll) sigue igual cuando no hay enlace propio", () => {
    const html = view([cards([item("Uno", { buttonLabel: "Ver", buttonUrl: "/ver" })], "standard", { cardLinkAll: "on" })]);
    expect(html).toContain("after:absolute");
    expect(covers(html)).toHaveLength(0);
  });
  it("el editor no pinta el enlace (el clic selecciona)", () => {
    const html = view([cards([item("Uno", { linkUrl: "/uno" })])], { edit: true });
    expect(covers(html)).toHaveLength(0);
  });
  it("vista previa: enlace inerte (no navega fuera), con su destino", () => {
    const html = view([cards([item("Uno", { linkUrl: "/uno" })])], { preview: true });
    expect(covers(html)).toHaveLength(1);
  });
  it("una tarjeta dentro de un componente con enlace queda por encima del enlace del contenedor", () => {
    const html = view([{ ...cards([item("Uno", { linkUrl: "/uno" })]), link: { url: "/todo" } }]);
    const z = covers(html).map((c) => Number(/z-index:(\d+)/.exec(c)?.[1]));
    expect(covers(html)).toHaveLength(2);
    expect(Math.max(...z)).toBeGreaterThan(Math.min(...z));
    expect(covers(html)[0]).toContain('href="/uno"');
  });
});
