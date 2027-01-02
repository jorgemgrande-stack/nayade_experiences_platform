// @vitest-environment node
/**
 * «Convertir en composición» sin sorpresas (auditoría L1: 007, 008, 001/009, 010, 013, 014, 018), guardado sin cambios fantasma (145,
 * 146), versiones de idioma sin sobrescritura silenciosa (148) y «Pegar estilo» con botón de precisión (151). Datos sintéticos.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { losslessPlan, type CompositionPlan } from "../shared/studio/compositionLossless";
import { flatBlocks } from "../shared/studio/components";
import { copyLook, pasteLook, readLook } from "../shared/studio/lookClipboard";
import { mapBlock } from "../shared/studio/tree";
import { canonical, sameContent } from "../shared/studio/sameContent";
import { docReducer, initialDoc } from "../client/src/components/admin/studio/history";
import { StudioDeviceContext } from "../client/src/components/admin/studio/DeviceDesign";
import { TypographyEditor } from "../client/src/components/admin/studio/TypographyEditor";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import { addLocale, createPageVersion, saveTranslationBlocks, translationToken, validatePageTranslation } from "./i18nService";
import { normalizeBlocks } from "./_core/pageBlocks";

const block = (type: Parameters<typeof createBlock>[0], data: Record<string, unknown>, extra: Record<string, unknown> = {}): PageBlock =>
  ({ ...(createBlock(type, data as never) as PageBlock), id: "m1", ...extra }) as PageBlock;
const plan = (b: PageBlock, opts: { nested?: boolean } = {}) => losslessPlan(b, opts) as CompositionPlan;
const all = (b: PageBlock, opts: { nested?: boolean } = {}) => flatBlocks(normalizeBlocks(JSON.parse(JSON.stringify(plan(b, opts).blocks))));
const json = (b: PageBlock) => JSON.stringify(plan(b).blocks);
const codes = (b: PageBlock) => plan(b).losses.map((l) => l.code);
const card = { imageUrl: "/files/a.jpg", imageAlt: "Foto", title: "Curso", text: "Descripción", eyebrow: "Nuevo", badge: "Oferta", meta: "3 días", priceLabel: "Desde", price: "120 €", priceNote: "por persona", buttonLabel: "Reservar", buttonUrl: "/r" };
const cards = (items: Record<string, unknown>[] = [card], data: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  block("cards", { title: "Salidas", intro: "", columns: "3", items, ...data }, extra);

describe("008 partes quitadas", () => {
  it("convertir no vuelve a publicar lo que se quitó, y lo avisa", () => {
    const b = cards([card], {}, { parts: { "items.0.price": { hidden: true }, "items.0.buttonLabel": { hidden: true, v: 2 }, title: { hidden: true } } });
    const out = json(b);
    for (const gone of ["120 €", "Reservar", "Salidas"]) expect(out).not.toContain(gone);
    for (const kept of ["Curso", "Desde", "por persona"]) expect(out).toContain(kept);
    expect(codes(b)).toContain("hiddenParts");
    expect(codes(b)).not.toContain("parts");
    expect(JSON.stringify(b)).toContain("120 €");
  });
  it("foto quitada: tampoco la etiqueta que va sobre ella, y sin aviso de hueco", () => {
    const b = cards([card], {}, { parts: { "items.0.imageUrl": { hidden: true } } });
    expect(json(b)).not.toContain("/files/a.jpg");
    expect(json(b)).not.toContain("Oferta");
    expect(plan(b).losses.some((l) => l.field === "imageUrl")).toBe(false);
  });
  it("Apartados y Ventajas", () => {
    const a = block("accordion", { title: "", items: [{ title: "P1", text: "Respuesta retirada" }] }, { parts: { "items.0.text": { hidden: true } } });
    expect(json(a)).not.toContain("Respuesta retirada");
    const f = block("features", { title: "", items: [{ icon: "heart", title: "A", text: "Texto retirado" }] }, { parts: { "items.0.text": { hidden: true }, "items.0.icon": { hidden: true, v: 2 } } });
    expect(json(f)).not.toContain("Texto retirado");
    expect(all(f).some((x) => x.type === "icon")).toBe(false);
  });
});

describe("007 tarjetas: ni datos que no se veían ni precio degradado", () => {
  it("«Texto sobre la foto» no publica etiqueta, datos ni precio", () => {
    const b = cards([card], { variant: "overlay" });
    for (const hidden of ["Oferta", "3 días", "120 €", "Desde", "por persona"]) expect(json(b)).not.toContain(hidden);
    expect(codes(b)).toContain("overlayUnseen");
  });
  it("el precio conserva su tamaño", () => {
    const price = all(cards()).find((x) => x.type === "text" && (x.data as { html: string }).html.includes("120 €"))!;
    expect(price.typo?.body).toMatchObject({ fontSize: { v: 24, u: "px" }, weight: 600 });
  });
});

describe("001/009 botones y enlaces sin agrandar", () => {
  it("tarjetas: el botón pequeño del módulo", () => {
    const button = all(cards()).find((x) => x.type === "button")!;
    expect((button.data as { bx?: unknown }).bx).toMatchObject({ devices: { desktop: { fontSize: { v: 14, u: "px" }, minH: { kind: "len", len: { v: 32, u: "px" } } } } });
  });
  it("ventajas: el enlace sigue siendo un enlace de texto", () => {
    const f = block("features", { title: "", items: [{ icon: "star", title: "A", text: "t", linkLabel: "Más", linkUrl: "/a" }] });
    const link = all(f).find((x) => x.type === "button")!;
    expect(link.data).toMatchObject({ variant: "link", bx: { devices: { desktop: { fontSize: { v: 14, u: "px" } } } } });
  });
});

describe("010, 013 y 014 columnas, tipografía propia y medidas interiores", () => {
  it("las columnas de tableta y móvil pasan a cada fila", () => {
    const row = all(cards([card, card, card], { columnsTablet: "2", columnsMobile: "2" })).find((x) => x.type === "section")!;
    expect((row.data as { devices?: unknown }).devices).toMatchObject({ tablet: { layout: "1-1" }, mobile: { layout: "1-1" } });
  });
  it("la tipografía propia manda sobre la de serie en los textos generados", () => {
    const b = cards([card], {}, { typo: { title: { weight: 800 } } });
    const title = all(b).find((x) => x.type === "heading" && (x.data as { title: string }).title === "Curso")!;
    expect(title.typo?.title).toMatchObject({ weight: 800, fontSize: { v: 18, u: "px" } });
  });
  it("lo que no tiene destino se avisa y el ancho del contenido se conserva", () => {
    const L = { v: 500, u: "px" };
    const a = block("accordion", { title: "", items: [{ title: "P", text: "R" }] }, { box: { desktop: { geo: { content: { maxW: { kind: "len", len: L } }, rows: { minH: { kind: "len", len: L } } } } } });
    expect(plan(a).losses).toContainEqual({ code: "innerMeasure", field: "rows.minH" });
    expect((plan(a).blocks[0] as unknown as { box: { desktop: { contentMax: unknown } } }).box.desktop.contentMax).toEqual({ kind: "len", len: L });
  });
});

describe("018 fondo y caja del módulo", () => {
  const acc = (extra: Record<string, unknown>) => block("accordion", { title: "Preguntas", items: [{ title: "P1", text: "R1" }, { title: "P2", text: "R2" }] }, extra);
  const style = { background: "color", bgColor: "#112233" };
  it("apartados: una sección envuelve cabecera y apartados; cada apartado conserva su caja", () => {
    const out = plan(acc({ style })).blocks;
    expect(out).toHaveLength(1);
    expect(out[0].style).toMatchObject(style);
    const inner = (out[0] as unknown as { data: { columns: Array<{ blocks: PageBlock[] }> } }).data.columns[0].blocks;
    expect(inner.map((x) => x.type)).toEqual(["heading", "section", "section"]);
    expect(inner[1].look).toMatchObject({ base: { radius: { tl: 16, tr: 16 }, border: { top: { w: 1 } } } });
    expect(() => normalizeBlocks(JSON.parse(JSON.stringify(out)))).not.toThrow();
  });
  it("apartados dentro de una columna: también se envuelven, sin perder el fondo", () => {
    const p = plan(acc({ style }), { nested: true });
    expect(p.losses.map((l) => l.code)).not.toContain("rowsLook");
    expect(p.blocks).toHaveLength(1);
    expect(p.blocks[0].style).toMatchObject(style);
  });
  it("Tarjetas con fondo: la cabecera queda dentro; si ya van en una columna, se avisa", () => {
    const out = plan(cards([card], {}, { style })).blocks;
    expect(out).toHaveLength(1);
    expect(out[0].style).toMatchObject(style);
    expect(codes(cards([card], {}, { style }))).not.toContain("headerLook");
    expect(plan(cards([card], {}, { style }), { nested: true }).losses.map((l) => l.code)).toContain("headerLook");
  });
  it("012/015: apartados y pestañas convertidos siguen siendo desplegables y pestañas", () => {
    expect((plan(acc({})).blocks[0] as unknown as { data: { composition: string } }).data.composition).toBe("disclosure");
    expect(codes(acc({}))).toEqual([]);
    const tabs = block("tabs", { items: [{ label: "A", title: "A", text: "x" }] });
    expect((plan(tabs).blocks[0] as unknown as { data: { composition: string } }).data.composition).toBe("tabs");
    expect(codes(tabs)).toEqual([]);
  });
});

describe("145/146 cambios sin efecto", () => {
  const doc = [createBlock("text", { html: "<p>a</p>" } as never) as PageBlock];
  it("no marcan cambio ni paso de deshacer", () => {
    expect(mapBlock(doc, doc[0].id, (b) => b)).toBe(doc);
    const s = docReducer(initialDoc, { type: "load", blocks: doc });
    expect(docReducer(s, { type: "change", blocks: JSON.parse(JSON.stringify(doc)) })).toBe(s);
  });
  it("comparan sin importar el orden de las claves ni las vacías", () => {
    expect(sameContent({ a: 1, b: [2], c: undefined }, { b: [2], a: 1 })).toBe(true);
    expect(sameContent({ a: 1 }, { a: 2 })).toBe(false);
    expect(JSON.stringify(canonical({ b: 1, a: { d: 1, c: 2 } }))).toBe('{"a":{"c":2,"d":1},"b":1}');
  });
});

describe("148 versiones de idioma", () => {
  const text = (t: string) => [{ id: "b1", type: "text", data: { title: t, html: "<p>x</p>", align: "left" } }] as unknown as PageBlock[];
  const setup = async () => {
    const repo = memoryI18nRepo({ pages: [{ id: 2, slug: "sobre", title: "Sobre", isPublished: true }] });
    await addLocale(repo, "de", "t");
    await createPageVersion(repo, 2, "de", "copy", text("Uno"));
    return { repo, token: translationToken((await repo.pageTranslation(2, "de"))!) };
  };
  it("la segunda sesión con versión antigua no pisa en silencio", async () => {
    const { repo, token } = await setup();
    const a = await saveTranslationBlocks(repo, 2, "de", text("De A"), { baseToken: token });
    await expect(saveTranslationBlocks(repo, 2, "de", text("De B"), { baseToken: token })).rejects.toMatchObject({ name: "PageConflictError" });
    expect((await repo.pageTranslation(2, "de"))!.draftBlocks?.[0]).toMatchObject({ data: { title: "De A" } });
    await expect(saveTranslationBlocks(repo, 2, "de", text("A2"), { baseToken: a.token })).resolves.toMatchObject({ success: true });
    await expect(saveTranslationBlocks(repo, 2, "de", text("Mía"), { baseToken: token, force: true })).resolves.toMatchObject({ success: true });
  });
  it("deshacer todo no deja cambios sin publicar", async () => {
    const { repo } = await setup();
    await validatePageTranslation(repo, 2, "de", "t");
    expect(await saveTranslationBlocks(repo, 2, "de", text("Otro"))).toMatchObject({ hasDraft: true });
    expect(await saveTranslationBlocks(repo, 2, "de", text("Uno"))).toMatchObject({ hasDraft: false });
  });
});

describe("151 pegar estilo", () => {
  const bx = { devices: { desktop: { fontSize: { v: 20, u: "px" } } } };
  const button = (data: Record<string, unknown>) => block("button", data);
  it("el botón de precisión viaja; texto, enlace, icono y «deshabilitado» del destino se quedan", () => {
    const source = button({ label: "A", url: "/a", bx: { ...bx, disabled: true, icon: "star" } });
    const look = readLook(JSON.parse(JSON.stringify(copyLook(source))))!;
    const out = pasteLook(button({ label: "B", url: "/b", bx: { icon: "heart" } }), look);
    expect(out.data).toMatchObject({ label: "B", url: "/b", bx: { ...bx, icon: "heart" } });
    expect((out.data as { bx: { disabled?: true } }).bx.disabled).toBeUndefined();
  });
  it("la precisión aplicada al bloque entero también se copia", () => {
    expect((pasteLook(cards(), copyLook({ ...button({ label: "A" }), bx } as PageBlock)) as { bx?: unknown }).bx).toEqual(bx);
  });
});

describe("150 la tipografía sigue el dispositivo de arriba", () => {
  it("arranca en el dispositivo seleccionado", () => {
    const html = renderToStaticMarkup(createElement(StudioDeviceContext.Provider, { value: "mobile" }, createElement(TypographyEditor, { block: button(), update: () => undefined })));
    expect(html).toMatch(/aria-pressed="true"[^>]*>Móvil</);
  });
});
function button(): PageBlock {
  return block("button", { label: "A" });
}
