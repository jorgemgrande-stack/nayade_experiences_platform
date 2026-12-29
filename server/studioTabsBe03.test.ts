// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { fieldTab, moduleDef } from "../shared/studio/modules";
import { hiddenDevices, tabResponsiveCss } from "../shared/studio/tabResponsive";
import { normalizeBlocks } from "./_core/pageBlocks";
import { Tabs } from "../client/src/components/site/ExtraBlocks";

const items = Array.from({ length: 7 }, (_, i) => ({ label: `Ficha ${i + 1}`, text: `Texto ${i + 1}`, title: `Título ${i + 1}`, imageUrl: `/files/1/${i}.jpg`, imageAlt: "Foto" }));
const base = { title: "", items };
const html = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(Tabs, { d: { ...base, ...extra } as never, blockId: "t1" }));
const tabOf = (key: string, pro = false) => fieldTab(moduleDef("tabs")!.fields.find((f) => f.key === key)!, pro);

describe("BE-03 pestañas por dispositivo", () => {
  it("las opciones existentes se ven en Diseño (antes estaban en Contenido)", () => {
    for (const k of ["layout", "selector", "selectorAlign", "selectorHidden", "selectorFallback", "panelOrder", "panelOrderTablet", "panelOrderMobile"]) expect(tabOf(k)).toBe("design");
    expect(tabOf("items")).toBe("content");
  });
  it("dispositivos ocultos: lo anterior (hide) es todos; sin ajuste, ninguno", () => {
    expect(hiddenDevices("hide", undefined)).toEqual(["d", "t", "m"]);
    expect(hiddenDevices(undefined, "d")).toEqual(["d"]);
    expect(hiddenDevices("show", "tm")).toEqual(["t", "m"]);
    expect(hiddenDevices(undefined, undefined)).toEqual([]);
  });
  it("sin ajustes nuevos el HTML no cambia", () => {
    const h = html({});
    expect(h).not.toContain("data-tabs-list");
    expect(h).not.toContain("data-tabs-fb");
    expect(h).not.toContain("data-part");
    expect(h).not.toContain("<style>");
  });
  it("oculto solo en escritorio: CSS por dispositivo y desplegable de respaldo con las siete fichas", () => {
    const h = html({ selectorHidden: "d" });
    expect(h).toContain("(min-width:1024px)");
    expect(h).not.toContain("(max-width:767px)");
    expect(h).toContain("[data-tabs-list]{display:none}");
    expect(h).toContain('role="tablist"');
    expect(h).toContain("<select");
    expect((h.match(/<option/g) ?? []).length).toBe(7);
    expect((h.match(/role="tabpanel"/g) ?? []).length).toBe(7);
  });
  it("oculto en móvil y tableta: el respaldo aparece en esos rangos y no en escritorio", () => {
    const css = tabResponsiveCss({ id: "x", selectorHidden: "tm", tabOrders: [] });
    expect(css).toContain("(min-width:768px) and (max-width:1023px)");
    expect(css).toContain("(max-width:767px)");
    expect(css).not.toContain("min-width:1024px");
    expect(css).toContain('[data-tabs-fb]{display:none}');
    expect(css).toContain('[data-tabs-fb]{display:block}');
  });
  it("respaldo desactivado: no hay desplegable", () => {
    const h = html({ selectorHidden: "d", selectorFallback: "off" });
    expect(h).not.toContain("<select");
    expect(h).toContain("[data-tabs-list]{display:none}");
  });
  it("lo anterior (selector hide) sigue sin selector ni respaldo", () => {
    const h = html({ selector: "hide" });
    expect(h).not.toContain('role="tablist"');
    expect(h).not.toContain("<select");
  });
  it("orden por dispositivo: texto antes que imagen en tableta y móvil, el de escritorio intacto", () => {
    const css = tabResponsiveCss({ id: "x", panelOrder: "image,title,text,bullets,badge,link", panelOrderTablet: "text,image", panelOrderMobile: "title,text", tabOrders: [undefined, "link,text"] });
    expect(css).toContain('[id="x-p0"] [data-part="image"]{order:0}');
    expect(css).toMatch(/@media \(max-width:1023px\)\{[^}]*\[id="x-p0"\] \[data-part="text"\]\{order:0\}/);
    expect(css).toMatch(/@media \(max-width:767px\)\{[^}]*\[id="x-p0"\] \[data-part="title"\]\{order:0\}/);
    // la pestaña con orden propio no se toca por dispositivo
    expect(css).toContain('[id="x-p1"] [data-part="link"]{order:0}');
    expect(css.split('[id="x-p1"]').length - 1).toBe(6);
    const h = html({ panelOrderMobile: "text,image" });
    expect(h).toContain('data-part="image"');
    expect(h).toContain("flex flex-col");
  });
  it("persiste: ida y vuelta por el guardado, y lo de serie no se guarda", () => {
    const sent = { ...base, selectorHidden: "dm", selectorFallback: "off", panelOrderTablet: "text,image,zzz", panelOrderMobile: "link,text" };
    const [saved] = normalizeBlocks([{ id: "t1", type: "tabs", data: sent }]);
    expect(saved.data).toMatchObject({ selectorHidden: "dm", selectorFallback: "off", panelOrderTablet: "text,image,title,bullets,badge,link", panelOrderMobile: "link,text,image,title,bullets,badge" });
    const [again] = normalizeBlocks([JSON.parse(JSON.stringify(saved))]);
    expect(again.data).toEqual(saved.data);
    expect(html(saved.data as Record<string, unknown>)).toContain("(min-width:1024px)");
    const [def] = normalizeBlocks([{ id: "t2", type: "tabs", data: { ...base, selectorHidden: "none", selectorFallback: "on", panelOrderTablet: "image,title,text,bullets,badge,link" } }]);
    for (const k of ["selectorHidden", "selectorFallback", "panelOrderTablet", "panelOrderMobile"]) expect(Object.keys(def.data)).not.toContain(k);
    expect(createBlock("tabs") as PageBlock).toBeTruthy();
  });
  it("la pestaña elegida no se reinicia al cruzar el punto de ruptura: un solo componente y sin consultas de tamaño en el runtime", () => {
    const src = readFileSync(new URL("../client/src/components/site/ExtraBlocks.tsx", import.meta.url), "utf8");
    const tabs = src.slice(src.indexOf("export function Tabs"), src.indexOf("function tabStatesCssFor"));
    expect(tabs).not.toMatch(/matchMedia|useMediaQuery|innerWidth|resize/);
    const h = html({ selectorHidden: "m" });
    expect((h.match(/role="tablist"/g) ?? []).length).toBe(1);
    expect((h.match(/<select/g) ?? []).length).toBe(1);
  });
  it("hay una pestaña marcada y con estado (aria-selected) y los paneles ocultos", () => {
    const h = html({ selectorHidden: "d" });
    expect((h.match(/aria-selected="true"/g) ?? []).length).toBe(1);
    expect((h.match(/aria-selected="false"/g) ?? []).length).toBe(6);
  });
});
