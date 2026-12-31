/**
 * BE-19: los valores por dispositivo de un bloque (relleno, dimensiones, posición) son los mismos en el lienzo sin seleccionar, en el
 * lienzo con el bloque seleccionado y en la web, también cuando los cortes propios del sitio llegan después del primer pintado.
 */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

(globalThis as { React?: unknown }).React = React;
const calls = vi.hoisted(() => ({ subscribed: 0 }));
vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => {
  const real = await orig<{ useActiveBreakpoints: () => unknown }>();
  return { ...real, useApplySiteBreakpoints: () => undefined, useActiveBreakpoints: () => { calls.subscribed++; return real.useActiveBreakpoints(); } };
});
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { PageBlocksView, StudioEditContext, type StudioEdit } from "../client/src/components/site/PageBlocksView";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { canvasWidthFor, deviceForWidth } from "../shared/studio/previewWidth";
import { BREAKPOINT_CHOICES, DEFAULT_BREAKPOINTS, deviceAtWidth, setActiveBreakpoints } from "../shared/studio/siteBreakpoints";

beforeEach(() => { calls.subscribed = 0; });
afterEach(() => setActiveBreakpoints(DEFAULT_BREAKPOINTS));

const px = (v: number) => ({ v, u: "px" });
const maxW = (v: number) => ({ maxW: { kind: "len", len: px(v) } });
const own = {
  space: { desktop: { pt: px(50) }, tablet: { pt: px(40) }, mobile: { pt: px(10) } },
  box: { desktop: maxW(900), tablet: maxW(500), mobile: maxW(200) },
};
const text = (id: string) => ({ ...createBlock("text", { title: id, html: "<p>x</p>" }), ...own, id }) as unknown as PageBlock;
const page = (): PageBlock[] => {
  const s = createBlock("section");
  return [text("a"), { ...s, ...own, id: "s", data: { ...s.data, layout: "1", columns: [{ blocks: [text("hijo")] }] } } as unknown as PageBlock];
};
const noop = () => {};
const edit = (blocks: PageBlock[], selectedId: string | null) => ({
  selectedId, device: "desktop", readOnly: false, raw: new Map(blocks.map((b) => [b.id, b])), onSelect: noop, onText: noop, onPickImage: noop,
  onAction: noop, onAddAt: noop, onDrop: noop, dragTypes: () => false, readDrop: () => "",
}) as unknown as StudioEdit;
const html = (blocks: PageBlock[], ed: StudioEdit | null) =>
  renderToStaticMarkup(createElement(Router, { ssrPath: "/" }, createElement(StudioEditContext.Provider, { value: ed }, createElement(PageBlocksView, { blocks }))));
const sheets = (out: string) => (out.match(/<style>[\s\S]*?<\/style>/g) ?? []).filter((s) => /data-(qr|lay)=/.test(s));

describe("BE-19 valores por dispositivo coherentes en el lienzo y en la web", () => {
  it("la página (que genera el CSS de dimensiones y posición) se repinta con los cortes, no solo el marco de cada bloque", () => {
    // Sin bloques no hay marcos: la única suscripción posible es la de la página. Antes del arreglo era 0
    html([], null);
    expect(calls.subscribed).toBe(1);
  });

  it.each([DEFAULT_BREAKPOINTS, { tablet: 430, desktop: 1366 }])("sin seleccionar = seleccionado = web, con los cortes %o", (bp) => {
    setActiveBreakpoints(bp);
    const blocks = page();
    const web = sheets(html(blocks, null));
    expect(web).toHaveLength(6);
    for (const s of web) expect(s).toContain(`(min-width:${bp.desktop}px)`);
    for (const sel of [null, "a", "s", "hijo"]) expect(sheets(html(blocks, edit(blocks, sel)))).toEqual(web);
  });
});

describe("BE-19 el ancho del lienzo cae en el dispositivo elegido", () => {
  const usual = { desktop: 1280, tablet: 768, mobile: 390 } as const;
  it("con los cortes de serie, los anchos de siempre", () => {
    for (const d of ["desktop", "tablet", "mobile"] as const) expect(canvasWidthFor(d, usual[d])).toBe(usual[d]);
  });
  it("con cualquier pareja de cortes admitida, el lienzo activa las reglas de ese dispositivo", () => {
    for (const tablet of BREAKPOINT_CHOICES) for (const desktop of BREAKPOINT_CHOICES) {
      if (tablet >= desktop) continue;
      for (const d of ["desktop", "tablet", "mobile"] as const) expect(deviceAtWidth(canvasWidthFor(d, usual[d], { tablet, desktop }), { tablet, desktop })).toBe(d);
    }
    setActiveBreakpoints({ tablet: 430, desktop: 1366 });
    expect(deviceForWidth(usual.desktop)).toBe("tablet"); // el fallo: «Ordenador» a 1280 px pintaba tableta
    expect(canvasWidthFor("desktop", usual.desktop)).toBe(1366);
  });
});
