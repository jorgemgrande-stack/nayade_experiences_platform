// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { fieldTab, moduleDef } from "../shared/studio/modules";
import { effectiveOrders, fallbackDevices, hiddenDevices, tabAltMechanismDevices, tabResponsiveCss } from "../shared/studio/tabResponsive";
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
    expect(h).not.toContain("data-tab-part");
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
    const css = tabResponsiveCss({ id: "x", selectorHidden: "tm", items: [] });
    expect(css).toContain("(min-width:768px) and (max-width:1023px)");
    expect(css).toContain("(max-width:767px)");
    expect(css).not.toContain("min-width:1024px");
    expect(css).toContain('[data-tabs-fb]{display:none}');
    expect(css).toContain('[data-tabs-fb]{display:block}');
  });
  it("respaldo desactivado: no hay desplegable", () => {
    const h = html({ selectorHidden: "d", selectorFallback: "never" });
    expect(h).not.toContain("<select");
    expect(h).toContain("[data-tabs-list]{display:none}");
  });
  it("lo anterior (selector hide) sigue sin selector ni respaldo", () => {
    const h = html({ selector: "hide" });
    expect(h).not.toContain('role="tablist"');
    expect(h).not.toContain("<select");
  });
  it("orden por dispositivo: texto antes que imagen en tableta y móvil, el de escritorio intacto", () => {
    const css = tabResponsiveCss({ id: "x", panelOrder: "image,title,text,bullets,badge,link", panelOrderTablet: "text,image", panelOrderMobile: "title,text", items: [{}, { order: "link,text" }] });
    expect(css).toContain('[id="x-p0"] [data-tab-part="image"]{order:0}');
    expect(css).toMatch(/@media \(max-width:1023px\)\{[^}]*\[id="x-p0"\] \[data-tab-part="text"\]\{order:0\}/);
    expect(css).toMatch(/@media \(max-width:767px\)\{[^}]*\[id="x-p0"\] \[data-tab-part="title"\]\{order:0\}/);
    // la pestaña con orden propio hereda: su orden en escritorio y también en tableta y móvil
    expect(css).toContain('[id="x-p1"] [data-tab-part="link"]{order:0}');
    expect(css.split('[id="x-p1"]').length - 1).toBe(6);
    const h = html({ panelOrderMobile: "text,image" });
    expect(h).toContain('data-tab-part="image"');
    expect(h).toContain("flex flex-col");
  });
  it("persiste: ida y vuelta por el guardado, y lo de serie no se guarda", () => {
    const sent = { ...base, selectorHidden: "dm", selectorFallback: "never", panelOrderTablet: "text,image,zzz", panelOrderMobile: "link,text" };
    const [saved] = normalizeBlocks([{ id: "t1", type: "tabs", data: sent }]);
    expect(saved.data).toMatchObject({ selectorHidden: "dm", selectorFallback: "never", panelOrderTablet: "text,image,title,bullets,badge,link", panelOrderMobile: "link,text,image,title,bullets,badge" });
    const [again] = normalizeBlocks([JSON.parse(JSON.stringify(saved))]);
    expect(again.data).toEqual(saved.data);
    expect(html(saved.data as Record<string, unknown>)).toContain("(min-width:1024px)");
    const [def] = normalizeBlocks([{ id: "t2", type: "tabs", data: { ...base, selectorHidden: "none", selectorFallback: "auto", panelOrderTablet: "image,title,text,bullets,badge,link" } }]);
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

describe("BE-03 cierre: orden por pestaña y dispositivo, side y respaldo automático", () => {
  it("orden propio de cada pestaña por dispositivo con herencia móvil → tableta → escritorio", () => {
    const g = { panelOrder: "image,title,text", panelOrderTablet: "text,image" };
    expect(effectiveOrders(g, {}).m.slice(0, 2)).toEqual(["text", "image"]);
    expect(effectiveOrders(g, { order: "link" }).t[0]).toBe("link");
    expect(effectiveOrders(g, { order: "link", orderMobile: "badge" }).m[0]).toBe("badge");
    expect(effectiveOrders(g, { orderTablet: "title" }).m[0]).toBe("title");
    expect(effectiveOrders(g, { orderTablet: "title" }).d[0]).toBe("image");
    const css = tabResponsiveCss({ id: "x", items: [{ orderTablet: "text,image" }, {}] });
    expect(css).toMatch(/@media \(max-width:1023px\)\{[^}]*\[id="x-p0"\] \[data-tab-part="text"\]\{order:0\}/);
    expect(css).not.toContain("max-width:767px");
    const h = html({ items: [{ ...items[0], orderMobile: "text,image" }, ...items.slice(1)] });
    expect(h).toContain("data-tab-part");
  });
  it("panelLayout side: el orden por dispositivo coloca la imagen a un lado u otro", () => {
    const css = tabResponsiveCss({ id: "x", panelOrder: "image,text", panelOrderMobile: "text,image", items: [{ side: true }] });
    expect(css).toContain('[data-side="image"]{order:0}');
    const mob = css.slice(css.indexOf("@media (max-width:767px)"));
    expect(mob).toContain('[data-side="image"]{order:1}');
    expect(mob).toContain('[data-side="rest"]{order:0}');
    const h = html({ panelOrderMobile: "text,image", items: [{ ...items[0], panelLayout: "side" }, ...items.slice(1)] });
    expect(h).toContain('data-side="image"');
    expect(h).not.toContain("md:order-2");
    expect(html({ items: [{ ...items[0], panelLayout: "side", order: "text,image" }] })).toContain("md:order-2");
  });
  it("detección de otro mecanismo: selectTab o estado tab: sobre este bloque, por dispositivo", () => {
    const sel = { devices: ["desktop"], do: [{ kind: "selectTab", target: "t1", index: 0 }] };
    expect(tabAltMechanismDevices([sel], "t1")).toEqual(["d"]);
    expect(tabAltMechanismDevices([{ do: [{ kind: "setState", key: "tab:t1" }] }], "t1")).toEqual(["d", "t", "m"]);
    expect(tabAltMechanismDevices([sel, { do: [{ kind: "selectTab", target: "otro" }, { kind: "show", target: "t1" }] }], "t1")).toEqual(["d"]);
    expect(tabAltMechanismDevices([], "t1")).toEqual([]);
  });
  it("respaldo: automático lo evita donde hay mecanismo, siempre lo fuerza, nunca lo quita", () => {
    expect(fallbackDevices(undefined, "dtm", undefined, ["d", "t", "m"])).toEqual([]);
    expect(fallbackDevices(undefined, "dtm", "auto", ["d"])).toEqual(["t", "m"]);
    expect(fallbackDevices(undefined, "dtm", "always", ["d", "t", "m"])).toEqual(["d", "t", "m"]);
    expect(fallbackDevices(undefined, "dtm", "never", [])).toEqual([]);
    expect(fallbackDevices("hide", undefined, "always", [])).toEqual([]);
    const css = tabResponsiveCss({ id: "x", selectorHidden: "dm", covered: ["m"], items: [] });
    expect(css).toContain("[data-tabs-list]{display:none}");
    expect(css.split("[data-tabs-fb]{display:block}").length - 1).toBe(1);
    expect(tabResponsiveCss({ id: "x", selectorHidden: "m", covered: ["m"], items: [] })).not.toContain("[data-tabs-fb]");
  });
  it("persisten orden de pestaña por dispositivo y el modo de respaldo; lo de serie no se guarda", () => {
    const [s] = normalizeBlocks([{ id: "t1", type: "tabs", data: { ...base, selectorFallback: "always", items: [{ ...items[0], orderTablet: "text,image", orderMobile: "link" }, items[1]] } }]);
    const d = s.data as { selectorFallback: string; items: Array<Record<string, string>> };
    expect(d.selectorFallback).toBe("always");
    expect(d.items[0].orderTablet).toBe("text,image,title,bullets,badge,link");
    expect(d.items[0].orderMobile).toBe("link,image,title,text,bullets,badge");
    expect(d.items[1].orderTablet).toBeUndefined();
    const [again] = normalizeBlocks([JSON.parse(JSON.stringify(s))]);
    expect(again.data).toEqual(s.data);
    const [def] = normalizeBlocks([{ id: "t2", type: "tabs", data: { ...base, selectorFallback: "auto" } }]);
    expect(Object.keys(def.data)).not.toContain("selectorFallback");
  });
});
