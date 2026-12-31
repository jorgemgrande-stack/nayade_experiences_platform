// @vitest-environment node
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));
vi.mock("../client/src/components/admin/studio/useStudioText", () => ({ useStudioText: () => (s: string) => s }));

import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { iconSvgToShapes, shapesToIconSvg } from "../shared/studio/iconVector";
import { blockParts, partCss, partKind, partLinkKey, partPath, partSvgKey, reindexListParts, setPartColor, setPartDevice, setPartExtra, setPartHidden, setPartType } from "../shared/studio/parts";
import { importSvg } from "../shared/studio/svgImport";
import { sanitizeSvg } from "../shared/studio/svgSafe";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView, StudioEditContext, type StudioEdit } from "../client/src/components/site/PageBlocksView";
import { IconVectorEditor } from "../client/src/components/admin/studio/IconVectorEditor";

const LUCIDE = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
const DRAWN = shapesToIconSvg([{ id: "a", kind: "ellipse", x: 10, y: 10, w: 80, h: 80, style: { stroke: "currentColor", width: 8 } }]);

const render = (blocks: PageBlock[], ed?: Partial<StudioEdit>) => {
  const view = createElement(PageBlocksView, { blocks, preview: true });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, ed ? createElement(StudioEditContext.Provider, { value: ed as StudioEdit }, view) : view)));
};
const block = (type: "features" | "tabs" | "cards", items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): PageBlock =>
  ({ ...createBlock(type, { items, ...extra } as never), id: "b1" }) as PageBlock;
const saved = (b: PageBlock) => normalizeBlocks([b]);

/** Deja la parte editada (con la marca) sin cambiar nada más que el grosor */
const touch = (b: PageBlock, ...keys: string[]) => keys.reduce((x, k) => setPartExtra(x, k, "weight", "bold"), b);

const feature = { icon: "check", title: "Uno", text: "Texto", linkLabel: "Ver más", linkUrl: "/uno" };
const tab = { label: "Ficha", title: "Título", text: "Texto", bullets: "a\nb", badge: "Nuevo", imageUrl: "/uploads/a.jpg", imageAlt: "Foto", linkLabel: "Abrir", linkUrl: "/abrir" };

describe("partes interiores: ventajas", () => {
  it("icono, título, texto y enlace llevan su clave y se listan en Estructura", () => {
    const b = touch(block("features", [feature, { ...feature, imageUrl: "/uploads/f.jpg" }]), "items.0.icon", "items.0.linkLabel", "items.1.imageUrl");
    const out = render(saved(b));
    for (const k of ["items.0.icon", "items.0.title", "items.0.text", "items.0.linkLabel", "items.1.imageUrl"]) {
      expect(out).toContain(`data-part="${k}"`);
      expect(blockParts(b)).toContain(k);
    }
    expect(out).not.toContain('data-part="items.1.icon"');
    expect(blockParts(b)).not.toContain("items.1.icon");
  });
  it("la tipografía del enlace interior va al propio enlace (la flecha acompaña) y sobrevive al guardado", () => {
    let b = block("features", [feature]);
    b = setPartType(b, "items.0.linkLabel", "desktop", "fontWeight", 700);
    b = setPartType(b, "items.0.linkLabel", "mobile", "fontSize", { v: 18, u: "px" });
    b = setPartExtra(b, "items.0.linkLabel", "upper", true);
    b = setPartExtra(b, "items.0.linkLabel", "bg", "accent");
    const [again] = saved(saved(b)[0]);
    expect(again.parts).toEqual(b.parts);
    const css = partCss(again);
    const a = 'a:has(>[data-part="items.0.linkLabel"])';
    expect(css).toContain(`${a}{text-transform:uppercase!important;}`);
    expect(css).toMatch(/a:has\(>\[data-part="items\.0\.linkLabel"\]\)\{font-weight:700!important/);
    expect(css).toMatch(/font-size:18px!important/);
    expect(css).toContain(`${a}{background-color:var(--accent)!important`);
    expect(render(saved(b))).toMatch(/<a [^>]*><span data-part="items\.0\.linkLabel">Ver más<\/span>/);
  });
  it("icono de serie: color, fondo y tamaño propios; el dibujo crece con su marco", () => {
    let b = block("features", [feature]);
    b = setPartColor(b, "items.0.icon", "#112233");
    b = setPartExtra(b, "items.0.icon", "bg", "secondary");
    b = setPartDevice(b, "items.0.icon", "desktop", "size", "l");
    const css = partCss(saved(b)[0]);
    expect(css).toContain('[data-part="items.0.icon"]{color:#112233!important}');
    expect(css).toContain('[data-part="items.0.icon"]{background-color:var(--secondary)!important}');
    expect(css).toContain('[data-part="items.0.icon"]>*{width:55%!important;height:55%!important}');
  });
  it("quitar el enlace o la foto no deja huecos ni recupera el icono", () => {
    let b = block("features", [{ ...feature, imageUrl: "/uploads/f.jpg" }]);
    b = setPartHidden(setPartHidden(b, "items.0.linkLabel", true), "items.0.imageUrl", true);
    const out = render(saved(b));
    expect(out).not.toContain("Ver más");
    expect(out).not.toContain("/uploads/f.jpg");
    expect(out).not.toContain('data-part="items.0.icon"');
    expect(partCss(b)).toContain('a:has(>[data-part-gone="items.0.linkLabel"]){display:none!important}');
  });
  it("los ajustes siguen al elemento al reordenar", () => {
    const [x, y] = [{ ...feature }, { ...feature, title: "Dos" }];
    expect(reindexListParts({ "items.0.linkLabel": { upper: true, v: 2 }, "items.0.icon": { color: "primary" } }, "items", [x, y], [y, x])).toEqual({ "items.1.linkLabel": { upper: true, v: 2 }, "items.1.icon": { color: "primary" } });
  });
});

describe("partes interiores: pestañas", () => {
  const KEYS = ["label", "title", "text", "bullets", "badge", "imageUrl", "linkLabel"].map((f) => `items.0.${f}`);
  it("todas las partes llevan clave en la web y en el lienzo, y se listan", () => {
    const b = touch(block("tabs", [tab]), ...KEYS);
    const web = render(saved(b));
    const ed = { selectedId: "b1", device: "desktop", readOnly: false, raw: new Map([["b1", b]]), selectedPart: { blockId: "b1", key: "items.0.bullets" }, onSelect: () => undefined, onText: () => undefined, onAction: () => undefined, onPickImage: () => undefined, dragTypes: () => false } as unknown as Partial<StudioEdit>;
    const canvas = render([b], ed);
    for (const k of KEYS) {
      expect(web).toContain(`data-part="${k}"`);
      expect(canvas).toContain(`data-part="${k}"`);
      expect(blockParts(b)).toContain(k);
    }
    expect(canvas).toMatch(/data-part="items\.0\.bullets" data-part-selected=""/);
    expect(web).not.toContain("data-part-selected");
    expect(partPath("tabs", "items.0.label")).toEqual({ item: "Pestaña 1", itemIndex: 0, part: "Nombre de la pestaña" });
  });
  it("el orden por dispositivo va en la caja y los ajustes de la parte editada, en su elemento", () => {
    let b = block("tabs", [tab], { panelOrderMobile: "text,image" });
    b = setPartColor(b, "items.0.title", "#ff0000");
    const out = render(saved(b));
    expect(out).toMatch(/<div data-part="title"><h3 [^>]*data-part="items\.0\.title"/);
    expect(out).toMatch(/<p data-part="text" class/);
  });
  it("quitar partes: el nombre de la pestaña sigue para lectores de pantalla", () => {
    let b = block("tabs", [tab]);
    for (const k of KEYS) b = setPartHidden(b, k, true);
    const out = render(saved(b));
    expect(out).not.toContain("/uploads/a.jpg");
    expect(out).not.toContain("Nuevo");
    expect(out).toMatch(/sr-only[^>]*>Ficha</);
  });
});

describe("botones interiores", () => {
  it("un botón quitado en una tarjeta no deja su marco vacío", () => {
    const b = setPartHidden(block("cards", [{ title: "T", text: "", buttonLabel: "Ir", buttonUrl: "/ir" }]), "items.0.buttonLabel", true);
    expect(render(saved(b))).toContain('data-part-gone="items.0.buttonLabel"');
    expect(partCss(b)).toContain('a:has(>[data-part-gone="items.0.buttonLabel"]){display:none!important}');
  });
  it("con color propio, el color al pasar el ratón también se ve", () => {
    let b = block("cards", [{ title: "T", text: "", buttonLabel: "Ir", buttonUrl: "/ir" }]);
    b = setPartExtra(setPartColor(b, "items.0.buttonLabel", "#111111"), "items.0.buttonLabel", "hoverColor", "#222222");
    expect(partCss(b)).toContain(':is(:hover,:focus-visible)>[data-part="items.0.buttonLabel"]{color:#222222!important}');
  });
  it("clase de parte, destino y dibujo de cada campo; el nombre accesible de la tarjeta no es una parte", () => {
    expect(partKind("items.0.linkLabel")).toBe("button");
    expect(partKind("items.0.icon")).toBe("icon");
    expect(partLinkKey("items.2.button2Label")).toBe("items.2.button2Url");
    expect(partLinkKey("buttonLabel")).toBe("buttonUrl");
    expect(partLinkKey("items.0.title")).toBeNull();
    expect(partSvgKey("items.0.icon")).toBe("items.0.svg");
    expect(partSvgKey("items.0.backIconUrl")).toBe("items.0.backIconSvg");
    expect(blockParts(block("cards", [{ title: "T", text: "", linkLabel: "Abrir", linkUrl: "/x" }]))).not.toContain("items.0.linkLabel");
  });
});

describe("iconos interiores con el editor vectorial", () => {
  it("un icono de serie se convierte en formas y vuelve sin perder color, extremos ni esquinas", () => {
    const { shapes, notes } = iconSvgToShapes(LUCIDE);
    expect(notes).toEqual([]);
    expect(shapes).toHaveLength(2);
    expect(shapes[0]).toMatchObject({ kind: "path", style: { stroke: "currentColor", fill: "none", cap: "round", width: 8.33 } });
    // Un icono apaisado no se deforma: se centra en su caja cuadrada
    expect(iconSvgToShapes('<svg viewBox="0 0 48 24"><circle cx="24" cy="12" r="12"/></svg>').shapes[0]).toMatchObject({ x: 25, y: 25, w: 50, h: 50 });
    const svg = shapesToIconSvg(shapes);
    expect(shapesToIconSvg(iconSvgToShapes(svg).shapes)).toBe(svg);
    const clean = sanitizeSvg(svg);
    expect(clean).toMatchObject({ ok: true, removed: [] });
    expect(clean.ok && shapesToIconSvg(iconSvgToShapes(clean.svg).shapes)).toBe(svg);
  });
  it("todas las formas y estilos hacen la ida y vuelta; un color del tema pasa a ser el del icono", () => {
    const style = { stroke: "#112233", width: 4, dash: "dashed" as const, fill: "#445566", opacity: 50 };
    const svg = shapesToIconSvg([
      { id: "a", kind: "rect", x: 1, y: 2, w: 30, h: 40, style },
      { id: "b", kind: "polygon", points: [50, 10, 90, 90, 10, 90], style },
      { id: "c", kind: "line", points: [10, 50, 90, 50], style: { stroke: "primary", width: 8 } },
      { id: "d", kind: "path", d: "M10 80 C 30 10, 70 10, 90 80", style },
    ]);
    const back = iconSvgToShapes(svg).shapes;
    expect(back.map((s) => s.kind)).toEqual(["rect", "polygon", "line", "path"]);
    expect(back[0].style).toEqual(style);
    expect(back[2].style?.stroke).toBe("currentColor");
    expect(shapesToIconSvg([])).toBe("");
  });
  it("no cambia la importación de SVG en las secciones", () => {
    const s = importSvg(LUCIDE).shapes;
    expect(s[0].kind).toBe("rect");
    expect(JSON.stringify(s)).not.toContain("currentColor");
  });
  it("se guarda saneado y se pinta igual en tarjetas (anverso y reverso) y ventajas", () => {
    const [flip] = saved(block("cards", [{ title: "T", text: "", iconSvg: DRAWN, backIconSvg: DRAWN }], { variant: "flip" }));
    expect((flip.data as { items: Array<Record<string, string>> }).items[0].iconSvg).toContain("<ellipse");
    const out = render([flip]);
    expect(out).toContain('data-part="items.0.iconUrl"');
    expect(out).toContain('data-part="items.0.backIconUrl"');
    expect(blockParts(flip)).toEqual(expect.arrayContaining(["items.0.iconUrl", "items.0.backIconUrl"]));
    const [evil] = saved(block("cards", [{ title: "T", text: "", iconSvg: "<svg><script>alert(1)</script></svg>" }]));
    expect((evil.data as { items: Array<Record<string, string>> }).items[0].iconSvg ?? "").toBe("");
    expect(render(saved(block("features", [{ ...feature, svg: DRAWN }])))).toContain("data:image/svg+xml");
  });
  it("el editor de iconos es el mismo VectorEditor, sin conectores, estados ni máscaras", () => {
    const out = renderToStaticMarkup(createElement(IconVectorEditor, { svg: DRAWN, onChange: () => undefined }));
    expect(out).toContain('data-studio-vector="icon"');
    expect(out).toContain('data-vec-shape="0"');
    expect(out).toContain('value="currentColor"');
    for (const t of ["Conectores entre módulos", "Usar como máscara de un módulo", "Origina un evento", "Capa"]) expect(out).not.toContain(t);
  });
  it("el inspector de la parte ofrece enlace, icono y dibujo (estructura)", () => {
    const src = readFileSync("client/src/components/admin/studio/PartInspector.tsx", "utf8");
    for (const s of ["<LinkPicker", "<IconPicker", "<IconVectorEditor"]) expect(src).toContain(s);
    expect(readFileSync("client/src/pages/admin/studio/StudioPage.tsx", "utf8")).toMatch(/partKey=\{selectedPart\.key\}\s+targets=\{targets\}/);
  });
});
