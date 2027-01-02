import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Tabs } from "../client/src/components/site/ExtraBlocks";
import { createBlock } from "../shared/pageBlocks";

const base = createBlock("tabs").data;
const html = (props: object, data: object = {}) => renderToStaticMarkup(createElement(Tabs, { d: { ...base, ...data } as typeof base, ...props }));
const visible = (out: string) => [...out.matchAll(/<div role="tabpanel"[^>]*>/g)].map((m) => !/ hidden=""/.test(m[0]));

describe("053: el lienzo muestra la pestaña que se edita", () => {
  it("sin foco del editor se ve la primera", () => {
    expect(visible(html({}))[0]).toBe(true);
  });
  it("con el selector oculto se ve la pestaña enfocada en el inspector", () => {
    const v = visible(html({ activeIndex: 1 }, { selector: "hide" }));
    expect(v[0]).toBe(false);
    expect(v[1]).toBe(true);
  });
  it("la parte seleccionada manda al montar", () => {
    expect(visible(html({ activeIndex: 0, partIndex: 1 }))[1]).toBe(true);
  });
});
