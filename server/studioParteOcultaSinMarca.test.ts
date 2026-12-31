// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/components/admin/studio/useStudioText", () => ({ useStudioText: () => (s: string) => s }));

import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { hiddenParts, partHidden, pasteItemStyle, setPartColor, setPartHidden, type PartStyles } from "../shared/studio/parts";
import { HiddenParts, PartInspector, PartRows, PartSelectionContext } from "../client/src/components/admin/studio/PartInspector";

const tabs = (parts: PartStyles): PageBlock =>
  ({ ...createBlock("tabs", { items: [{ label: "Ficha", title: "Título", text: "Texto", badge: "Nuevo" }] } as never), id: "b1", parts }) as PageBlock;
const K = "items.0.title";
const list = (block: PageBlock) => renderToStaticMarkup(createElement(HiddenParts, { block, update: () => undefined }));
const rows = (block: PageBlock) => renderToStaticMarkup(createElement(PartSelectionContext.Provider, { value: { part: null, select: () => undefined } }, createElement(PartRows, { block })));
const panel = (block: PageBlock) => renderToStaticMarkup(createElement(PartInspector, { block, partKey: K, update: () => undefined, onBlock: () => undefined }));

describe("una parte interior «quitada» sin marca se ve en la página, y el inspector lo dice", () => {
  const idle = tabs({ [K]: { hidden: true } });
  const gone = tabs({ [K]: { hidden: true, v: 2 } });
  it("sin marca: ni en «Partes quitadas» ni tachada en Estructura", () => {
    expect(hiddenParts(idle)).toEqual([]);
    expect(list(idle)).toBe("");
    expect(rows(idle)).toContain(`data-part-row="${K}"`);
    expect(rows(idle)).not.toContain("line-through");
  });
  it("con marca: en las dos", () => {
    expect(hiddenParts(gone)).toEqual([K]);
    expect(list(gone)).toContain("Recuperar");
    expect(rows(gone)).toContain("line-through");
  });
  it("lo que ya era una parte antes no cambia: quitada sin marca sigue quitada", () => {
    expect(hiddenParts(tabs({ title: { hidden: true } }))).toEqual(["title"]);
    const card = { ...createBlock("cards"), id: "c1", parts: { "items.0.buttonLabel": { hidden: true } } } as PageBlock;
    expect(partHidden(card, "items.0.buttonLabel")).toBe(true);
    expect(setPartColor(card, "items.0.buttonLabel", "#111111").parts!["items.0.buttonLabel"].hidden).toBe(true);
  });
  it("editar otra cosa de la parte visible no la hace desaparecer; «Quitar» sí", () => {
    expect(setPartColor(idle, K, "#111111").parts).toEqual({ [K]: { color: "#111111", v: 2 } });
    expect(pasteItemStyle(idle, "items", 0, { title: { color: "#111111" } }).parts).toEqual({ [K]: { color: "#111111", v: 2 } });
    expect(setPartColor(gone, K, "#111111").parts![K].hidden).toBe(true);
    expect(hiddenParts(setPartHidden(idle, K, true))).toEqual([K]);
    expect(setPartHidden(gone, K, false).parts).toBeUndefined();
  });
  it("el aviso de ajustes dormidos solo sale si hay aspecto guardado que aplicar", () => {
    expect(panel(idle)).not.toContain("data-part-idle");
    expect(panel(tabs({ [K]: { color: "#111111" } }))).toContain("data-part-idle");
  });
});
