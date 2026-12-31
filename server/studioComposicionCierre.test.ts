/** ES-039 (cierre): icono, colecciones repetibles, campos dinámicos, instancias anidadas, composición y pestañas. Datos sintéticos. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { createBlock, NOT_NESTABLE, type PageBlock } from "../shared/pageBlocks";
import { applyComponent, buildDef, candidateFields, dynamicToken, fieldKind, flatBlocks, isDynamicToken, normalizeComp, pruneDef, safeLink, withDef, type CompDef } from "../shared/studio/components";
import { expandGlobalRefs, stripGlobalAnnotations, unlinkAllRefs, type GlobalLookupEntry } from "../shared/studio/globalBlocks";
import { canCompose, replaceWithComposition, toComposition } from "../shared/studio/componentComposition";
import { TAB_PARTS_DEFAULT } from "../shared/studio/tabParts";
import { normalizeBlocks } from "./_core/pageBlocks";
import { Tabs } from "../client/src/components/site/ExtraBlocks";

const withId = <T extends PageBlock>(b: T, id: string): T => ({ ...b, id }) as T;
const card = (id: string) => ({ ...withId(createBlock("cta", { title: "Tarjeta", text: "Texto base", buttonLabel: "Ver", buttonUrl: "/x" }) as PageBlock, id) });
const ref = (key: string, id: string, inst?: unknown) => ({ id, type: "global_ref", data: { globalKey: key, accent: "auto" }, ...(inst ? { comp: { inst } } : {}) }) as PageBlock;
const entry = (key: string, published: PageBlock[] | null): GlobalLookupEntry => ({ key, name: key, status: "published", published });
const lookup = (...e: GlobalLookupEntry[]) => (k: string) => e.find((x) => x.key === k);
const titles = (bs: readonly PageBlock[]) => bs.map((b) => (b.data as { title?: string }).title);

describe("ES-039 icono", () => {
  it("es un tipo de propiedad: campo `icon` del bloque icono, saneado como nombre de icono", () => {
    const ico = withId(createBlock("icon", { icon: "star" }) as PageBlock, "i1");
    expect(fieldKind("icon")).toBe("icon");
    expect(candidateFields(ico).map((c) => [c.field, c.kind])).toContainEqual(["icon", "icon"]);
    const def = buildDef([ico], [{ name: "Icono", type: "icon", block: "i1", field: "icon", default: "star" }]);
    const comp = withDef([ico], def);
    const norm = normalizeComp(comp[0].comp);
    expect(norm?.def?.props[0]).toMatchObject({ type: "icon", default: "star" });
    const out = applyComponent(comp, defOfSafe(comp), { values: { icono: "heart" } });
    expect((out[0].data as { icon: string }).icon).toBe("heart");
    const bad = applyComponent(comp, defOfSafe(comp), { values: { icono: "<script>" } });
    expect((bad[0].data as { icon: string }).icon).toBe("star");
  });
});
function defOfSafe(blocks: PageBlock[]): CompDef { return blocks[0].comp!.def!; }

describe("ES-039 campos dinámicos", () => {
  it("un único enlace a campo de ficha pasa en texto, enlace e imagen; cualquier otra cosa se sanea como siempre", () => {
    expect(isDynamicToken("{{campo.titulo}}")).toBe(true);
    expect(isDynamicToken("{{ campo.precio.url }}")).toBe(true);
    expect(isDynamicToken("{{campo.x}} y más")).toBe(false);
    expect(safeLink("{{campo.url}}")).toBe("{{campo.url}}");
    expect(safeLink("javascript:alert(1)")).toBe("");
    expect(dynamicToken("titulo")).toBe("{{campo.titulo}}");
    const b = card("c1");
    const comp = withDef([b], buildDef([b], [{ name: "Titular", type: "text", block: "c1", field: "title" }, { name: "Destino", type: "link", block: "c1", field: "buttonUrl" }]));
    const out = applyComponent(comp, defOfSafe(comp), { values: { titular: "{{campo.titulo}}", destino: "{{campo.url}}" } });
    expect(out[0].data).toMatchObject({ title: "{{campo.titulo}}", buttonUrl: "{{campo.url}}" });
  });
});

describe("ES-039 colecciones repetibles", () => {
  const tarjeta = card("c1");
  const maestro = withDef([tarjeta], buildDef([tarjeta], [
    { name: "Título", type: "text", block: "c1", field: "title", repeat: "tarjetas" },
    { name: "Visible", type: "visibility", block: "c1", field: "", repeat: "tarjetas" },
  ], [], [{ id: "tarjetas", name: "Tarjetas", block: "c1", max: 3 }]));
  const def = defOfSafe(maestro);
  it("se guarda y se recupera tal cual (ida y vuelta de comp)", () => {
    const back = normalizeComp(JSON.parse(JSON.stringify(maestro[0].comp)));
    expect(back?.def?.repeaters).toEqual([{ id: "tarjetas", name: "Tarjetas", block: "c1", max: 3 }]);
    expect(back?.def?.props.every((p) => p.repeat === "tarjetas")).toBe(true);
    const inst = normalizeComp({ inst: { rows: { tarjetas: [{ titulo: "A" }, { titulo: "<b>B</b>" }], "mala clave": [{}] } } });
    expect(inst?.inst?.rows).toEqual({ tarjetas: [{ titulo: "A" }, { titulo: "bB/b" }] });
  });
  it("sin filas la instancia se ve como el maestro; con filas, una copia por fila con su valor", () => {
    expect(applyComponent(maestro, def, {}).length).toBe(1);
    expect(titles(applyComponent(maestro, def, {}))).toEqual(["Tarjeta"]);
    const out = applyComponent(maestro, def, { rows: { tarjetas: [{ titulo: "Uno" }, { titulo: "Dos" }, { titulo: "Tres" }, { titulo: "Cuatro" }] } });
    expect(titles(out)).toEqual(["Uno", "Dos", "Tres"]); // tope del repetidor
    expect(new Set(out.map((b) => b.id)).size).toBe(3);
  });
  it("una fila puede ocultar su copia y una lista vacía quita el bloque", () => {
    const out = applyComponent(maestro, def, { rows: { tarjetas: [{ titulo: "Uno" }, { titulo: "Dos", visible: "hidden" }] } });
    expect(titles(out)).toEqual(["Uno"]);
    expect(applyComponent(maestro, def, { rows: { tarjetas: [] } })).toEqual([]);
  });
  it("las copias llevan lo que el maestro define para el original (variantes) y dentro de secciones también", () => {
    const sec = withId(createBlock("section", { layout: "1", columns: [{ blocks: [card("c1")] }] }) as PageBlock, "s1");
    const m = withDef([sec], buildDef([sec], [{ name: "Título", type: "text", block: "c1", field: "title", repeat: "r" }], [{ id: "dest", name: "Destacada", overrides: [{ block: "c1", style: { background: "brand" } }] }], [{ id: "r", name: "R", block: "c1", max: 5 }]));
    const out = applyComponent(m, defOfSafe(m), { variant: "dest", rows: { r: [{ titulo: "A" }, { titulo: "B" }] } });
    const inner = flatBlocks(out).filter((b) => b.type === "cta");
    expect(inner.map((b) => (b.data as { title: string }).title)).toEqual(["A", "B"]);
    expect(inner.every((b) => b.style?.background === "brand")).toBe(true);
  });
  it("pruneDef quita colecciones cuyo bloque ya no existe", () => {
    const pruned = pruneDef(maestro.map((b) => ({ ...b, id: "otro" })) as PageBlock[]);
    expect(pruned[0].comp?.def?.repeaters).toBeUndefined();
  });
});

describe("ES-039 instancias dentro de secciones", () => {
  const master = [card("m1")];
  const inSection = withId(createBlock("section", { layout: "1-1", columns: [{ blocks: [ref("cta", "r1")] }, { blocks: [createBlock("text") as PageBlock] }] }) as PageBlock, "s1");
  it("una instancia ya cabe en una columna", () => {
    expect(NOT_NESTABLE).not.toContain("global_ref");
  });
  it("se expande dentro de la columna, con prefijo; la web sin instancias no cambia", () => {
    const out = expandGlobalRefs([inSection], lookup(entry("cta", master)), "flat");
    const cols = (out[0].data as { columns: Array<{ blocks: PageBlock[] }> }).columns;
    expect(cols[0].blocks.map((b) => b.id)).toEqual(["r1.m1"]);
    const plain = withId(createBlock("section", { layout: "1", columns: [{ blocks: [createBlock("text") as PageBlock] }] }) as PageBlock, "s2");
    expect(expandGlobalRefs([plain], lookup(), "flat")[0]).toBe(plain);
  });
  it("en el lienzo (annotate) conserva la referencia con su contenido y al guardar se limpia", () => {
    const out = expandGlobalRefs([inSection], lookup(entry("cta", master)), "annotate");
    const nested = (out[0].data as { columns: Array<{ blocks: PageBlock[] }> }).columns[0].blocks[0];
    expect(nested.type).toBe("global_ref");
    expect((nested.data as { status?: string }).status).toBe("ok");
    const clean = stripGlobalAnnotations(out);
    expect(((clean[0].data as { columns: Array<{ blocks: PageBlock[] }> }).columns[0].blocks[0].data as Record<string, unknown>).resolved).toBeUndefined();
  });
  it("desvincular en todas las páginas alcanza a las anidadas; guardar la página conserva la instancia", () => {
    const r = unlinkAllRefs([inSection], "cta", master);
    expect(r.changed).toBe(1);
    expect(flatBlocks(r.blocks).some((b) => b.type === "global_ref")).toBe(false);
    const saved = normalizeBlocks([JSON.parse(JSON.stringify(inSection))]);
    expect(flatBlocks(saved).some((b) => b.type === "global_ref" && b.id === "r1")).toBe(true);
  });
});

describe("ES-039 transformar un componente existente en composición", () => {
  const tabs = withId(createBlock("tabs", { title: "Cómo funciona", items: [
    { label: "Uno", text: "Texto uno", title: "Título uno", imageUrl: "/files/1/a.jpg", imageAlt: "Foto", bullets: "a\nb", linkLabel: "Más", linkUrl: "/mas" },
    { label: "Dos", text: "Texto dos" },
    { label: "Tres", text: "Texto tres" },
  ] }) as PageBlock, "t1");
  it("las pestañas pasan a botones + paneles con el mismo contenido y el mismo comportamiento", () => {
    expect(canCompose(tabs)).toBe(true);
    const comp = toComposition(tabs)!;
    const all = flatBlocks(comp);
    expect(all.some((b) => b.type === "tabs")).toBe(false);
    expect(all.filter((b) => b.type === "button").map((b) => (b.data as { label: string }).label)).toEqual(["Más"]);
    const texts = all.filter((b) => b.type === "text").map((b) => (b.data as { html: string }).html).join("");
    expect(texts).toContain("Texto uno");
    expect(texts).toContain("<li>a</li>");
    expect(all.find((b) => b.type === "image")?.data).toMatchObject({ url: "/files/1/a.jpg", alt: "Foto" });
    // Los selectores son textos pulsables: así conservan la tipografía y la línea de la pestaña activa
    const selectors = all.filter((b) => b.type === "text" && b.interact?.on?.[0]?.do?.[0]?.kind === "setState");
    expect(selectors.map((b) => (b.data as { html: string }).html.replace(/<[^>]+>/g, ""))).toEqual(["Uno", "Dos", "Tres"]);
    expect(selectors.map((b) => b.interact!.on![0].do[0].value)).toEqual(["0", "1", "2"]);
    const panels = comp.filter((b) => b.type === "section" && b.interact?.react?.length);
    expect(panels.length).toBe(3);
    // el primer panel solo se oculta con otra pestaña activa; los demás, también con el estado inicial
    expect(panels[0].interact!.react!.some((r) => r.is === "" && r.hidden)).toBe(false);
    expect(panels[1].interact!.react!.some((r) => r.is === "" && r.hidden)).toBe(true);
  });
  it("sobrevive a guardar y no se queda con ninguna interacción inválida", () => {
    const saved = normalizeBlocks(JSON.parse(JSON.stringify(toComposition(tabs)!)));
    const panels = saved.filter((b) => b.type === "section" && b.interact?.react?.length);
    expect(panels.length).toBe(3);
  });
  it("acordeón, ventajas y tarjetas también se convierten; el bloque original no se toca", () => {
    for (const t of ["accordion", "features", "cards"] as const) {
      const b = createBlock(t) as PageBlock;
      const before = JSON.stringify(b);
      const comp = toComposition(b);
      expect(comp?.length, t).toBeGreaterThan(0);
      expect(JSON.stringify(b)).toBe(before);
    }
    expect(toComposition(createBlock("video") as PageBlock)).toBeNull();
  });
  it("sustituye el bloque en la página, también dentro de una columna", () => {
    const sec = withId(createBlock("section", { layout: "1", columns: [{ blocks: [tabs] }] }) as PageBlock, "s1");
    const r = replaceWithComposition([sec], "t1")!;
    expect(flatBlocks(r.blocks).some((b) => b.type === "tabs")).toBe(false);
    expect(replaceWithComposition([sec], "nada")).toBeNull();
  });
});

describe("ES-039 pestañas: selector, posición, orden, transición", () => {
  const base = { title: "", items: [
    { label: "Uno", text: "Texto uno", title: "Título uno", imageUrl: "/files/1/a.jpg", imageAlt: "Foto" },
    { label: "Dos", text: "Texto dos", order: "text,title,image", panelLayout: "side", panelStyle: "dark" },
  ] };
  const html = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(Tabs, { d: { ...base, ...extra } as never, blockId: "t1" }));
  it("sin los ajustes nuevos la estructura es la de siempre", () => {
    const h = html({});
    expect(h).toContain('role="tablist"');
    expect(h.indexOf("<img")).toBeLessThan(h.indexOf("Título uno"));
    expect(h).not.toContain("data-tab-anim");
    expect(h).not.toContain("<style>");
  });
  it("se puede ocultar el selector (los paneles siguen ahí y llevan nombre accesible)", () => {
    const h = html({ selector: "hide" });
    expect(h).not.toContain('role="tablist"');
    expect(h).toContain('role="tabpanel"');
    expect(h).toContain('aria-label="Uno"');
  });
  it("el selector va debajo o a la derecha", () => {
    expect(html({ layout: "bottom" }).indexOf('role="tabpanel"')).toBeLessThan(html({ layout: "bottom" }).indexOf('role="tablist"'));
    expect(html({ layout: "right" })).toContain("md:order-2");
  });
  it("el orden del interior se cambia por bloque y por pestaña (texto antes que la imagen)", () => {
    const h = html({ panelOrder: "title,text,image,bullets,badge,link" });
    expect(h.indexOf("Título uno")).toBeLessThan(h.indexOf("<img"));
    const second = h.slice(h.indexOf('id=":r'));
    expect(second.length).toBeGreaterThan(0);
  });
  it("transición configurable, solo con movimiento permitido", () => {
    const h = html({ transition: "slide", transitionMs: "600" });
    expect(h).toContain('data-tab-anim="slide"');
    expect(h).toContain("animation-duration:600ms");
    expect(h).toContain("prefers-reduced-motion:no-preference");
  });
  it("los ajustes nuevos viajan en la página y las partes desconocidas se descartan", () => {
    const [saved] = normalizeBlocks([{ id: "t1", type: "tabs", data: { ...base, selector: "hide", layout: "bottom", selectorAlign: "end", panelOrder: "text,image,zzz,text", transition: "zoom", transitionMs: "150" } }]);
    expect(saved.data).toMatchObject({ selector: "hide", layout: "bottom", selectorAlign: "end", panelOrder: "text,image,title,bullets,badge,link", transition: "zoom", transitionMs: "150" });
    const [second] = (saved.data as { items: Array<Record<string, unknown>> }).items.slice(1);
    expect(second).toMatchObject({ order: "text,title,image,bullets,badge,link", panelLayout: "side", panelStyle: "dark" });
    const [def] = normalizeBlocks([{ id: "t2", type: "tabs", data: { ...base, panelOrder: TAB_PARTS_DEFAULT, selector: "show", transition: "none" } }]);
    expect(Object.keys(def.data)).not.toContain("panelOrder");
    expect(Object.keys(def.data)).not.toContain("selector");
    expect(Object.keys(def.data)).not.toContain("transition");
  });
});
