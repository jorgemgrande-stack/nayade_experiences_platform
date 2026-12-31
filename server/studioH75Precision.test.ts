import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { partCss } from "../shared/studio/parts";
import { innerGeometryCss } from "../shared/studio/innerGeometry";
import { normalizeBlocks } from "./_core/pageBlocks";
import { normalizeTypeValue, normalizeType } from "../shared/studio/typography";

const save = (b: PageBlock) => (normalizeBlocks([{ ...b, id: "h1" }]) as unknown as Array<{ data: Record<string, unknown> }>)[0].data;
const make = (type: "features" | "cards" | "accordion", data: Record<string, unknown>) => createBlock(type, data as never) as PageBlock;

describe("H75-05/06: columnas por dispositivo, acordeón y peso exacto", () => {
  it("las columnas de tableta y móvil se guardan y «de serie» no deja rastro", () => {
    expect(save(make("features", { columns: "5", columnsTablet: "3", columnsMobile: "1" }))).toMatchObject({ columns: "5", columnsTablet: "3", columnsMobile: "1" });
    expect(save(make("cards", { columns: "3", columnsTablet: "auto" }))).not.toHaveProperty("columnsTablet");
    expect(save(make("features", { columns: "3" }))).not.toHaveProperty("columnsMobile");
  });

  it("acordeón: indicador, marco y colores propios; lo de serie no se guarda", () => {
    expect(save(make("accordion", { marker: "plus", markerColor: "#D0161C", frame: "boxes", lineColor: "#222222" }))).toMatchObject({ marker: "plus", markerColor: "#d0161c", frame: "boxes", lineColor: "#222222" });
    const plain = save(make("accordion", { marker: "chevron", frame: "card", markerColor: "red" }));
    for (const k of ["marker", "frame", "markerColor", "lineColor"]) expect(plain).not.toHaveProperty(k);
  });

  it("peso 650 en una parte", () => {
    expect(normalizeType({ fontWeight: 650 })).toEqual({ fontWeight: 650 });
    expect(normalizeType({ fontWeight: 1000 })).toBeUndefined();
    void normalizeTypeValue;
  });
});

describe("H75-04: medidas interiores de las pestañas", () => {
  const data = { layout: "side" as const, items: [{ label: "Uno", text: "Texto", title: "Título" }, { label: "Dos", text: "Texto dos" }] };
  const make = (geo?: object) => normalizeBlocks([{ ...createBlock("tabs", data), id: "t1", ...(geo ? { box: { desktop: { geo } } } : {}) } as PageBlock])[0];
  it("fija el ancho del conjunto y del selector, cada botón y el relleno del panel", () => {
    const css = innerGeometryCss("tabs", "t1", make({ content: { maxW: { kind: "len", len: { v: 1100, u: "px" } } }, actions: { maxW: { kind: "len", len: { v: 320, u: "px" } } }, rows: { minH: { kind: "len", len: { v: 64, u: "px" } } }, items: { pad: { t: { v: 30, u: "px" } } } }).box);
    expect(css).toContain('[data-geo="content"]{max-width:1100px!important}');
    expect(css).toContain('[data-geo-side="left"]{grid-template-columns:minmax(0,320px) minmax(30%,1fr)!important}');
    expect(css).toContain('[data-geo-side] [data-geo="actions"]{max-width:none!important}');
    expect(css).toContain('@media (min-width:768px){[data-lay="t1"] [data-geo-side="left"]');
    expect(css).toContain('[data-geo="row"]{min-height:64px!important}');
    expect(css).toContain('[data-tab-box] [data-geo="pad"],[data-lay="t1"] [data-tab-box][data-geo="pad"]{padding-top:30px!important}');
  });
  it("sin medidas propias el HTML no cambia", () => {
    expect(innerGeometryCss("tabs", "t1", make().box)).toBe("");
  });
});

describe("H75-05: degradado en el fondo de un icono de ventaja", () => {
  const block = (parts: object) => normalizeBlocks([{ ...createBlock("features"), id: "g1", parts } as unknown as PageBlock])[0];
  const css = (parts: object) => partCss(block(parts) as never);
  it("con dos colores pinta un degradado y con uno solo, como siempre", () => {
    expect(css({ "items.0.icon": { v: 2, bg: "#111111", bg2: "#d0161c" } })).toContain("background-image:linear-gradient(135deg,#111111,#d0161c)!important");
    expect(css({ "items.0.icon": { v: 2, bg: "#111111" } })).not.toContain("linear-gradient");
    expect(block({ "items.0.icon": { v: 2, bg: "#111111", bg2: "red" } }).parts!["items.0.icon"]).not.toHaveProperty("bg2");
  });
});

describe("H75-06: preguntas frecuentes con el mismo indicador y marco que el acordeón", () => {
  it("se guardan los propios y lo de serie no deja rastro", () => {
    const faq = (data: object) => save(createBlock("faq", data as never) as PageBlock);
    expect(faq({ marker: "plus", markerColor: "#D0161C", frame: "boxes", lineColor: "#222222" })).toMatchObject({ marker: "plus", markerColor: "#d0161c", frame: "boxes", lineColor: "#222222" });
    for (const k of ["marker", "markerColor", "frame", "lineColor"]) expect(faq({ marker: "chevron", frame: "card" })).not.toHaveProperty(k);
  });
});
