// @vitest-environment node
/** Conversión en composición: lo que seguía parcial (pestañas, marco de apartados, estilos por parte, iconos y globales). Datos sintéticos. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { losslessPlan, type CompositionPlan } from "../shared/studio/compositionLossless";
import { flatBlocks } from "../shared/studio/components";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { normalizeBlocks } from "./_core/pageBlocks";

// El renderizador pide los cortes del sitio por tRPC; aquí no hay servidor (mismo sustituto que en el resto de pruebas de pintado)
vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));

const block = (type: Parameters<typeof createBlock>[0], data: Record<string, unknown>, extra: Record<string, unknown> = {}): PageBlock =>
  ({ ...(createBlock(type, data as never) as PageBlock), id: "m1", ...extra }) as PageBlock;
const plan = (b: PageBlock, opts: { nested?: boolean } = {}) => losslessPlan(b, opts) as CompositionPlan;
const saved = (b: PageBlock) => normalizeBlocks(JSON.parse(JSON.stringify(plan(b).blocks)));
type Any = PageBlock & { data: any; pos?: any; box?: any; look?: any; space?: any; typo?: any; parts?: any };
const all = (b: PageBlock) => flatBlocks(saved(b)) as Any[];
const html = (blocks: PageBlock[]) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks, preview: true }))));
const svg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>';
const tabs = (data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  block("tabs", { title: "", items: [{ label: "Uno", text: "Texto uno" }, { label: "Dos", text: "Texto dos" }], ...data }, extra);

describe("011 y 012 pestañas convertidas", () => {
  it("en la web: lista de pestañas, paneles relacionados, uno visible y sin repetir el nombre dentro del panel", () => {
    const out = html(saved(tabs()));
    expect(out.match(/role="tab"/g)).toHaveLength(2);
    expect(out.match(/role="tabpanel"/g)).toHaveLength(2);
    expect(out).toContain('role="tablist"');
    expect(out).toContain('aria-orientation="horizontal"');
    expect(out.match(/aria-selected="true"/g)).toHaveLength(1);
    const controls = [...out.matchAll(/aria-controls="([^"]+)"/g)].map((m) => m[1]);
    for (const id of controls) expect(out).toContain(`id="${id}"`);
    expect(out.match(/role="tabpanel"[^>]*hidden=""/g)).toHaveLength(1);
    expect(out.match(/>Uno</g)).toHaveLength(1);
  });
  it("posición, alineación, estilo, fondo de la barra y enlace directo se conservan", () => {
    const b = tabs({ layout: "right", selectorAlign: "end", selectorStyle: "pills", selectorBarColor: "#112233", deepLink: "on" });
    expect(plan(b).losses).toEqual([]);
    expect(saved(b)[0].data).toMatchObject({ composition: "tabs", tabsPosition: "right", tabsAlign: "end", tabsStyle: "pills", tabsBarColor: "#112233", tabsDeepLink: "on" });
    expect(html(saved(b))).toContain('aria-orientation="vertical"');
  });
  it("la imagen al lado del texto y el orden propio de la pestaña", () => {
    const b = block("tabs", { title: "", items: [{ label: "A", text: "x", imageUrl: "/files/a.jpg", panelLayout: "side", order: "text,image" }] });
    expect(plan(b).losses).toEqual([]);
    const card = all(b).find((x) => x.type === "section" && x.data.layout === "1-1")!;
    expect(card.data.columns[0].blocks.map((x: PageBlock) => x.type)).toEqual(["text", "text"]);
    expect(card.data.columns[1].blocks.map((x: PageBlock) => x.type)).toEqual(["image"]);
  });
});

describe("011 selector lateral «side»", () => {
  it("queda a la izquierda, con la misma rejilla que el módulo", () => {
    const b = tabs({ layout: "side" });
    expect(plan(b).losses).toEqual([]);
    expect(saved(b)[0].data).toMatchObject({ tabsPosition: "left" });
    const grid = "md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]";
    expect(html(normalizeBlocks(JSON.parse(JSON.stringify([b]))))).toContain(grid);
    expect(html(saved(b))).toContain(grid);
  });
});

describe("089 marco de la lista, estilos por parte y lado del icono", () => {
  const items = [{ title: "P1", text: "R1" }, { title: "P2", text: "R2" }];
  it("solo separadores, con su color", () => {
    const b = block("accordion", { title: "", items, frame: "lines", lineColor: "#ff0000" });
    expect(plan(b).losses).toEqual([]);
    const rows = all(b).filter((x) => x.type === "section" && x.data.composition !== "disclosure");
    expect(rows[0].look).toBeUndefined();
    expect(rows[1].look.base.border.top).toMatchObject({ w: 1, color: "#ff0000" });
  });
  it("los estilos por parte pasan a la pieza que recibe el texto", () => {
    const b = block("accordion", { title: "", items }, { parts: { "items.0.title": { color: "#112233" }, "items.1.text": { italic: true, weight: "bold" } } });
    expect(plan(b).losses).toEqual([]);
    const title = all(b).find((x) => x.type === "heading" && x.data.title === "P1")!;
    expect(title.parts).toMatchObject({ title: { color: "#112233" } });
    const answer = all(b).find((x) => x.type === "text" && x.data.html === "<p>R2</p>")!;
    expect(answer.typo.body).toMatchObject({ fontStyle: "italic", weight: 700 });
  });
  it("lo que no cabe en la pieza se sigue avisando", () => {
    const b = block("accordion", { title: "", items }, { parts: { "items.0.text": { bg: "#112233" } } });
    expect(plan(b).losses).toContainEqual({ code: "parts" });
  });
  it("Ventajas: icono a la derecha del texto", () => {
    const b = block("features", { title: "", intro: "", columns: "2", iconPlace: "right", items: [{ icon: "star", title: "A", text: "t" }] });
    expect(plan(b).losses).toEqual([]);
    const icon = all(b).find((x) => x.type === "icon")!;
    expect(icon.pos.desktop).toMatchObject({ mode: "absolute", anchor: "tr" });
    const title = all(b).find((x) => x.type === "heading")!;
    expect(title.box.desktop.geo.page.pad.r.v).toBeGreaterThanOrEqual(64);
  });
});

describe("005 icono sobre la parte baja de la foto", () => {
  it("en «Foto arriba» sube sobre la foto sin mover el texto", () => {
    const b = block("cards", { title: "", intro: "", columns: "3", iconPos: "br", items: [{ imageUrl: "/files/a.jpg", iconSvg: svg, title: "Curso", text: "x" }] });
    expect(plan(b).losses).toEqual([]);
    const icon = all(b).find((x) => x.type === "icon")!;
    expect(icon.space.desktop.mt).toEqual({ v: -68, u: "px" });
    expect(icon.space.desktop.mb).toEqual({ v: 12, u: "px" });
    expect(icon.box.desktop).toMatchObject({ place: "end", w: { kind: "len", len: { v: 68, u: "px" } } });
  });
});

describe("005 icono en medio de la foto", () => {
  const cards = (data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    block("cards", { title: "", intro: "", columns: "3", iconPos: "cc", items: [{ imageUrl: "/files/a.jpg", iconSvg: svg, title: "Curso", text: "x" }], ...data }, extra);
  it("foto e icono comparten contenedor y el icono se ancla a la foto", () => {
    const b = cards();
    expect(plan(b).losses).toEqual([]);
    const wrap = all(b).find((x) => x.type === "section" && x.data.columns[0].blocks.map((k: PageBlock) => k.type).join() === "image,icon")!;
    expect(wrap).toBeDefined();
    const icon = all(b).find((x) => x.type === "icon")!;
    expect(icon.pos.desktop).toMatchObject({ mode: "absolute", anchor: "c", x: { v: 0, u: "px" }, y: { v: 0, u: "px" } });
    expect(html(saved(b))).toContain("/files/a.jpg");
  });
  it("sin niveles libres (dentro de una columna o con envoltorio propio) se avisa y sigue siendo guardable", () => {
    expect(plan(cards(), { nested: true }).losses).toContainEqual({ code: "overlayIcon", n: 1 });
    const boxed = cards({ title: "Cursos" }, { style: { background: "color", bgColor: "#112233" } });
    expect(plan(boxed).losses).toContainEqual({ code: "overlayIcon", n: 1 });
    expect(() => saved(boxed)).not.toThrow();
  });
});

describe("089 estilo propio de un icono de Ventajas", () => {
  const features = (part: Record<string, unknown>) =>
    block("features", { title: "", intro: "", columns: "2", iconColor: "#000000", items: [{ icon: "star", title: "A", text: "t" }] }, { parts: { "items.0.icon": part } });
  it("color, degradado, esquinas y tamaño pasan al bloque «Icono» y mandan sobre los del módulo", () => {
    const b = features({ v: 2, color: "#ff0000", bg: "#00ff00", bg2: "#0000ff", radius: "full", size: "l" });
    expect(plan(b).losses).toEqual([]);
    expect(all(b).find((x) => x.type === "icon")!.data).toMatchObject({ glyphColor: "#ff0000", boxColor: "#00ff00", boxColor2: "#0000ff", radiusPx: "999", boxPx: "80", glyphPx: "44" });
  });
  it("lo que el bloque no puede repetir se sigue avisando", () => {
    expect(plan(features({ v: 2, color: "primary" })).losses).toContainEqual({ code: "parts" });
    expect(plan(features({ v: 2, align: "center" })).losses).toContainEqual({ code: "parts" });
  });
});

describe("088 otro icono al pasar el cursor", () => {
  it("en Ventajas y en «Icono», y se conserva al convertir", () => {
    const b = block("features", { title: "", intro: "", columns: "2", items: [{ icon: "star", hoverIcon: "check", title: "A", text: "t" }] });
    const module = normalizeBlocks(JSON.parse(JSON.stringify([b])));
    expect(html(module)).toContain("data-icon-hover");
    expect(plan(b).losses).toEqual([]);
    expect(all(b).find((x) => x.type === "icon")!.data.hoverIcon).toBe("check");
    expect(html(saved(b))).toContain("data-icon-hover");
  });
  it("también en el diseño «Píldoras»", () => {
    const pills = (item: object) => html(normalizeBlocks(JSON.parse(JSON.stringify([block("features", { title: "", intro: "", columns: "2", variant: "pills", items: [{ icon: "star", title: "A", text: "t", ...item }] })]))));
    expect(pills({ hoverIcon: "check" })).toContain("data-icon-hover");
    expect(pills({})).not.toContain("data-icon-hover");
    expect(pills({})).not.toContain("group/ic");
  });
  it("sin elegirlo, no se guarda ni se pinta", () => {
    const out = normalizeBlocks([block("icon", { icon: "star", hoverIcon: "" })]);
    expect("hoverIcon" in out[0].data).toBe(false);
    expect(html(out)).not.toContain("data-icon-hover");
  });
});
