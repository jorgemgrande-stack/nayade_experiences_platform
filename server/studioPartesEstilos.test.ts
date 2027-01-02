import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Tabs } from "../client/src/components/site/ExtraBlocks";
import { createBlock } from "../shared/pageBlocks";
import { normalizePartLooks, partLookCss, tabsPartSelectors, iconPartSelectors } from "../shared/studio/partLooks";
import { lookCss } from "../shared/studio/lookCss";
import { normalizeLook } from "../shared/studio/look";
import { normalizeBlocks } from "./_core/pageBlocks";

const h = { isColor: (v: unknown) => typeof v === "string" && /^(#[0-9a-f]{6}|primary|foreground)$/i.test(v), safeUrl: (v: unknown) => String(v ?? "") };
const shadow = { x: 0, y: 8, blur: 24, spread: 0, color: "#000000", alpha: 25 };

describe("estilos y efectos de partes (035, 036, 047, 051, 054)", () => {
  it("descarta claves desconocidas, placa, borde en degradado y vacíos", () => {
    expect(normalizePartLooks({ "x;y": { base: { opacity: 50 } }, tab: {} }, h)).toBeUndefined();
    const out = normalizePartLooks({ "tab.1": { base: { radius: { tl: 18 }, plate: { color: "primary", x: 1, y: 1 } }, open: { opacity: 1 } } }, h)!;
    expect(out["tab.1"]).toEqual({ base: { radius: { tl: 18 } } });
  });

  it("emite cada estado en su selector y mantiene visible el foco", () => {
    const css = partLookCss({ "tab.1": { base: { radius: { tl: 18 } } }, tab: { selected: { shadows: [shadow] }, hover: { shift: { x: 3, y: 0 } } } }, tabsPartSelectors("u", true));
    expect(css).toContain('[role=tab][aria-selected="true"]{box-shadow:');
    expect(css).toContain("translate:3px 0px");
    expect(css).toContain(":focus-visible{outline:2px solid var(--ring)");
    expect(css).not.toContain("overflow:hidden");
    // Lo de una sola pestaña va detrás de lo general
    expect(css.indexOf('id="u-t1"')).toBeGreaterThan(css.indexOf("aria-selected"));
    expect(partLookCss({ number: { base: { opacity: 50 } } }, tabsPartSelectors("u", false))).toBe("");
    expect(partLookCss({ icon: { selected: { shift: { x: 0, y: 0, scale: 106 } } } }, iconPartSelectors("b1"))).toContain("scale:1.06");
  });

  it("contorno y desplazamiento valen también para el bloque entero", () => {
    const look = normalizeLook({ focus: { outline: { w: 3, color: "#ff0000", offset: 2 } }, hover: { shift: { x: 0, y: -3 } } }, h)!;
    const css = lookCss(look, "b1");
    expect(css).toContain("outline:3px solid #ff0000");
    expect(css).toContain("translate 200ms");
  });

  it("sin configurar las Pestañas no cambian y el servidor guarda la propiedad", () => {
    const block = createBlock("tabs");
    const render = (looks?: object) => renderToStaticMarkup(createElement(Tabs, { d: block.data, looks: looks as never }));
    expect(render()).not.toContain("<style>");
    expect(render({ panel: { base: { radius: { tl: 4 } } } })).toContain("border-top-left-radius:4px");
    const save = (extra: object) => normalizeBlocks([{ ...block, ...extra }])[0];
    expect(save({})).not.toHaveProperty("partLooks");
    expect(save({ partLooks: { panel: { base: { radius: { tl: 4 } } } } }).partLooks).toEqual({ panel: { base: { radius: { tl: 4 } } } });
  });
});
