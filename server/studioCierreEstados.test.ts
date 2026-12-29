/** ES-039/044 (cierre 2): colores por estado de las pestañas, campo dinámico en componentes de plantilla y megamenú móvil. Datos sintéticos. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { applyComponent, buildDef, withDef } from "../shared/studio/components";
import { expandGlobalRefs, type GlobalLookupEntry } from "../shared/studio/globalBlocks";
import { bindEntryToBlocks } from "../shared/studio/collections";
import { normalizeTabStates, parseTabStates, tabStatesCss } from "../shared/studio/tabStates";
import { normalizeBlocks } from "./_core/pageBlocks";
import { Tabs } from "../client/src/components/site/ExtraBlocks";

describe("ES-039 colores por estado: modelo", () => {
  it("normaliza: descarta lo desconocido, pone en minúsculas y ordena", () => {
    expect(normalizeTabStates("m.s.h.b:#AABBCC;d.s.n.c:#112233;x.y.z.w:#000000;d.s.n.b:rojo")).toBe("d.s.n.c:#112233;m.s.h.b:#aabbcc");
    expect(normalizeTabStates(5)).toBe("");
    expect(parseTabStates("d.p.f.r:#ffffff")).toEqual({ "d.p.f.r": "#ffffff" });
  });
  it("genera CSS por estado y dispositivo; vacío si no hay nada", () => {
    expect(tabStatesCss("", () => ".x")).toBe("");
    const css = tabStatesCss("d.s.n.b:#111111;d.s.h.c:#222222;d.s.a.r:#333333;d.s.f.b:#444444;m.p.n.b:#555555;d.p.a.b:#666666", (p) => (p === "s" ? ".t" : ".p"));
    expect(css).toContain(".t{background-color:#111111}");
    expect(css).toContain(".t:hover{color:#222222}");
    expect(css).toContain(".t[aria-selected=true]{border-color:#333333}");
    expect(css).toContain(".t:focus-visible{background-color:#444444}");
    expect(css).toContain("@media (max-width:767px){.p{background-color:#555555}}");
    expect(css).toContain(".p:active{background-color:#666666}");
  });
  it("persiste al normalizar bloques (global y por pestaña) y un valor inválido se descarta", () => {
    const b = createBlock("tabs", { title: "", stateColors: "d.s.h.b:#ABCDEF;d.s.n.b:no", items: [{ label: "A", text: "a", stateColors: "t.p.n.b:#010203" }, { label: "B", text: "b" }] }) as PageBlock;
    const [n] = normalizeBlocks([{ ...b, id: "t" }]);
    const d = n.data as { stateColors?: string; items: Array<{ stateColors?: string }> };
    expect(d.stateColors).toBe("d.s.h.b:#abcdef");
    expect(d.items[0].stateColors).toBe("t.p.n.b:#010203");
    expect(d.items[1].stateColors).toBeUndefined();
  });
  it("sin el ajuste, el HTML no cambia (ni estilos ni atributos nuevos de color)", () => {
    const d = { title: "", items: [{ label: "A", text: "a" }, { label: "B", text: "b" }] };
    const h = renderToStaticMarkup(createElement(Tabs, { d: d as never, blockId: "t1" }));
    expect(h).not.toContain("<style>");
    const c = renderToStaticMarkup(createElement(Tabs, { d: { ...d, stateColors: "d.s.h.b:#abcdef", items: [{ ...d.items[0], stateColors: "d.p.n.b:#123456" }, d.items[1]] } as never, blockId: "t1" }));
    expect(c).toContain("<style>");
    expect(c).toContain("background-color:#abcdef");
    expect(c).toContain("background-color:#123456");
    expect(c).toContain("[role=tab]:hover");
  });
});

describe("ES-039 campo dinámico en una plantilla de colección", () => {
  it("el componente de la plantilla (borrador y publicada) recibe los datos de la ficha tras expandir", () => {
    const card = { ...(createBlock("cta", { title: "T", text: "x", buttonLabel: "Ver", buttonUrl: "/x" }) as PageBlock), id: "c1" } as PageBlock;
    const master = withDef([card], buildDef([card], [{ name: "Titular", type: "text", block: "c1", field: "title" }, { name: "Destino", type: "link", block: "c1", field: "buttonUrl" }]));
    const entry: GlobalLookupEntry = { key: "tarjeta", name: "tarjeta", status: "published", published: master };
    const ref = { id: "r1", type: "global_ref", data: { globalKey: "tarjeta", accent: "auto" }, comp: { inst: { values: { titular: "{{campo.titulo}}", destino: "{{campo.url}}" } } } } as PageBlock;
    // Sin expandir, el enlace no se resuelve (los valores viven en comp.inst); expandiendo antes, sí
    const expanded = expandGlobalRefs([ref], (k) => (k === "tarjeta" ? entry : undefined), "flat");
    const out = bindEntryToBlocks(expanded, { def: { fields: [] }, title: "Ficha de prueba", category: "", slug: "ficha", url: "/equipo/ficha", data: {}, prices: {}, relations: {} } as never);
    const d = out.find((b) => b.type === "cta")!.data as { title: string; buttonUrl: string };
    expect(d.title).toBe("Ficha de prueba");
    expect(d.buttonUrl).toBe("/equipo/ficha");
    void applyComponent;
  });
  it("el servicio expande los componentes antes de enlazar los campos", () => {
    const src = readFileSync("server/studioCollectionsService.ts", "utf8");
    expect(src.indexOf("resolveGlobals(tplRaw)")).toBeGreaterThan(0);
    expect(src.indexOf("resolveGlobals(tplRaw)")).toBeLessThan(src.indexOf("bindEntryToBlocks(tpl,"));
  });
});

describe("ES-044 megamenú en el menú móvil", () => {
  const src = readFileSync("client/src/components/PublicNav.tsx", "utf8");
  it("el panel móvil despliega el bloque global como acordeón accesible", () => {
    expect(src).toContain('data-hdr="mega-mobile"');
    expect(src).toContain("aria-controls");
    expect(src).toMatch(/e\.key === "Escape"[\s\S]{0,200}setExpandedMobile\(null\)/);
    expect(src).toMatch(/isToggleOnly\(link\.href, !!link\.children \|\| isMegaItem\(link\.href\)\)/);
  });
});
