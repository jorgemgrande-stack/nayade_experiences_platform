/**
 * Elephant Studio, páginas con muchos bloques (punto 156): en el lienzo solo se vuelve a pintar el bloque que cambia, y cada
 * cosa que afecta a un bloque sí lo repinta. Se monta el envoltorio memorizado real con React (react-dom) sobre un DOM
 * mínimo: los bloques no pintan elementos, solo se cuenta cuántas veces se les pide pintar. Datos sintéticos.
 */
import { createContext, createElement, useContext } from "react";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasItem, shareStructure, subtreeIds, type CanvasItemProps } from "../client/src/components/site/canvasMemo";
import type { StudioEdit } from "../client/src/components/site/PageBlocksView";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { walk } from "../shared/studio/tree";

const text = (id: string, title = id): PageBlock => ({ ...createBlock("text", { title, html: `<p>${id}</p>` }), id });
const section = (id: string, blocks: PageBlock[]): PageBlock => {
  const s = createBlock("section");
  return { ...s, id, data: { ...s.data, layout: "1", columns: [{ blocks }] } } as unknown as PageBlock;
};

describe("shareStructure", () => {
  const doc = () => [text("a"), section("s", [text("h")]), text("z")];

  it("lo que llega igual conserva la identidad", () => {
    const prev = doc();
    // `createBlock` da valores nuevos en cada llamada: la copia es la del mensaje del editor
    expect(shareStructure(prev, structuredClone(prev))).toBe(prev);
  });
  it("cambiar un bloque solo cambia ese (y lo que lo contiene)", () => {
    const prev = doc();
    const next = structuredClone(prev);
    (next[1] as any).data.columns[0].blocks[0].data.title = "otro";
    const out = shareStructure<PageBlock[]>(prev, next);
    expect(out).toEqual(next);
    expect(out[0]).toBe(prev[0]);
    expect(out[2]).toBe(prev[2]);
    expect(out[1]).not.toBe(prev[1]);
    expect((out[1] as any).data.columns[0].blocks[0]).not.toBe((prev[1] as any).data.columns[0].blocks[0]);
  });
  it("insertar o mover no cambia a los demás (se emparejan por id)", () => {
    const prev = doc();
    const out = shareStructure<PageBlock[]>(prev, structuredClone([prev[2], text("n"), prev[0]]));
    expect(out[0]).toBe(prev[2]);
    expect(out[2]).toBe(prev[0]);
  });
  it("una clave que desaparece o pasa a indefinida es un cambio", () => {
    const prev = { a: 1, b: undefined as number | undefined };
    expect(shareStructure(prev, { a: 1 })).not.toBe(prev);
    expect(shareStructure<object>({ a: 1 }, { b: undefined })).toEqual({ b: undefined });
  });
});

describe("el lienzo solo repinta lo que cambia", () => {
  const noop = () => {};
  const doc = {
    nodeType: 9,
    activeElement: null,
    body: null,
    defaultView: null,
    addEventListener: noop,
    removeEventListener: noop,
  };
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc, textContent: "", addEventListener: noop, removeEventListener: noop };
  let flushSync: (fn: () => void) => void;
  let root: { render: (node: unknown) => void; unmount: () => void };

  const Lang = createContext("es");
  const painted: string[] = [];
  let langSeen: string[] = [];
  function Inside() {
    langSeen.push(useContext(Lang));
    return null;
  }
  const renderSpy = (p: CanvasItemProps) => {
    painted.push(p.block.id);
    return createElement(Inside);
  };

  const a11y = { rovingId: "a", treeLabel: "Bloques", itemLabel: () => "", columnLabel: () => "", level: () => 1, onFocusItem: noop, onKeyDown: noop };
  const callbacks = { onSelect: noop, onText: noop, onPickImage: noop, onAction: noop, onAddAt: noop, onDrop: noop, dragTypes: () => false, readDrop: () => "" };

  interface Scene {
    blocks: PageBlock[];
    ed: Partial<StudioEdit>;
    raw?: PageBlock[];
    props: Partial<CanvasItemProps>;
    lang: string;
  }
  const first = (): Scene => ({ blocks: [text("a"), text("b"), section("s", [text("h")])], ed: { selectedId: null, device: "desktop", readOnly: false, a11y }, props: {}, lang: "es" });

  let shown: PageBlock[] = [];
  let saved: PageBlock[] = [];
  let scene: Scene;
  /** Simula un mensaje del editor (todo llega copiado) y devuelve qué bloques se han pintado. */
  function message(change: (s: Scene) => void = noop): string[] {
    change(scene);
    shown = shareStructure<PageBlock[]>(shown, structuredClone(scene.blocks));
    saved = shareStructure<PageBlock[]>(saved, structuredClone(scene.raw ?? scene.blocks));
    const raw = new Map<string, PageBlock>();
    walk(saved, (f) => raw.set(f.block.id, f.block));
    const ed = { ...callbacks, ...scene.ed, raw } as unknown as StudioEdit;
    painted.length = 0;
    langSeen = [];
    flushSync(() =>
      root.render(
        createElement(
          Lang.Provider,
          { value: scene.lang },
          shown.map((b, i) =>
            createElement(CanvasItem, {
              key: b.id, render: renderSpy, ed, block: b, index: i, count: shown.length, parent: null, col: 0, first: i === 0, sharedBg: false,
              breakpoints: "serie", group: null, groupStart: false, groupEnd: false, ...scene.props,
            } as CanvasItemProps),
          ),
        ),
      ),
    );
    return [...painted];
  }

  beforeAll(async () => {
    vi.stubGlobal("window", { document: doc, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop });
    vi.stubGlobal("document", doc);
    const dom = await import("react-dom");
    const client = await import("react-dom/client");
    flushSync = dom.flushSync;
    root = client.createRoot(container as unknown as Element) as unknown as typeof root;
  });
  // El DOM mínimo no se retira: React aún tiene tareas pendientes que leen `window`, y el fichero corre aislado
  afterAll(async () => {
    flushSync(() => root.unmount());
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  beforeEach(() => {
    scene = first();
    message();
    // Segundo mensaje: parte siempre de lo ya pintado en esta escena
    message();
  });

  const all = ["a", "b", "s"];

  it("un mensaje sin cambios no repinta ningún bloque", () => {
    expect(message()).toEqual([]);
  });
  it("escribir en un bloque repinta solo ese; dentro de una sección, la sección", () => {
    expect(message((s) => ((s.blocks[1] as any).data.title = "nuevo"))).toEqual(["b"]);
    expect(message((s) => ((s.blocks[2] as any).data.columns[0].blocks[0].data.title = "nuevo"))).toEqual(["s"]);
  });
  it("seleccionar repinta el que deja de estarlo y el que pasa a estarlo", () => {
    expect(message((s) => (s.ed = { ...s.ed, selectedId: "a" }))).toEqual(["a"]);
    expect(message((s) => (s.ed = { ...s.ed, selectedId: "h" }))).toEqual(["a", "s"]);
    // El seleccionado también va memorizado: sin cambios suyos no se repinta
    expect(message()).toEqual([]);
  });
  it("el bloque seleccionado se repinta con lo suyo, no al escribir en otro", () => {
    message((s) => (s.ed = { ...s.ed, selectedId: "a" }));
    expect(message((s) => ((s.blocks[1] as any).data.title = "otro bloque"))).toEqual(["b"]);
    expect(message((s) => ((s.blocks[0] as any).data.title = "el seleccionado"))).toEqual(["a"]);
    expect(message((s) => (s.ed = { ...s.ed, selectedPart: { blockId: "a", key: "title" } }))).toEqual(["a"]);
    // Cambiar de selección entre una sección y su contenido repinta la sección
    message((s) => (s.ed = { ...s.ed, selectedId: "s", selectedPart: null }));
    expect(message((s) => (s.ed = { ...s.ed, selectedId: "h" }))).toEqual(["s"]);
  });
  it("parte, elemento de trabajo y punto de tabulación repintan solo a los afectados", () => {
    expect(message((s) => (s.ed = { ...s.ed, selectedPart: { blockId: "b", key: "title" } }))).toEqual(["b"]);
    expect(message((s) => (s.ed = { ...s.ed, itemFocus: { blockId: "h", index: 1 } }))).toEqual(["s"]);
    expect(message((s) => (s.ed = { ...s.ed, itemFocus: { blockId: "h", index: 2 } }))).toEqual(["s"]);
    expect(message((s) => (s.ed = { ...s.ed, a11y: { ...a11y, rovingId: "b" } }))).toEqual(["a", "b"]);
  });
  it("el texto guardado con datos de la empresa repinta aunque lo que se ve sea igual", () => {
    expect(message((s) => (s.raw = [text("a", "{{nombre}}"), s.blocks[1], s.blocks[2]]))).toEqual(["a"]);
  });
  it("lo que afecta a toda la página repinta todos", () => {
    const changes: ((s: Scene) => void)[] = [
      (s) => (s.ed = { ...s.ed, device: "mobile" }),
      (s) => (s.ed = { ...s.ed, readOnly: true }),
      (s) => (s.ed = { ...s.ed, productionView: true }),
      (s) => (s.ed = { ...s.ed, fx: { live: true, play: null } }),
      (s) => (s.ed = { ...s.ed, onText: () => {} }),
      (s) => (s.ed = { ...s.ed, a11y: { ...a11y, treeLabel: "Blöcke" } }),
      (s) => (s.ed = { ...s.ed, campoFuturo: 1 } as Partial<StudioEdit>),
      (s) => (s.props = { ...s.props, preview: true }),
      (s) => (s.props = { ...s.props, pageTitle: "Otra" }),
      (s) => (s.props = { ...s.props, breakpoints: "propios" }),
      (s) => (s.props = { ...s.props, sharedBg: true }),
    ];
    for (const change of changes) expect(message(change)).toEqual(all);
  });
  it("posición, conjunto y bloques nuevos llegan a quien cambia", () => {
    expect(message((s) => s.blocks.push(text("n")))).toEqual(["a", "b", "s", "n"]);
    expect(message((s) => (s.blocks = [s.blocks[1], s.blocks[0], s.blocks[2], s.blocks[3] ?? text("n")]))).toContain("a");
    expect(message((s) => (s.props = { group: "Cabecera" }))).toHaveLength(4);
  });
  it("un contexto (idioma, datos de la página…) llega a lo de dentro sin repintar el bloque", () => {
    expect(message((s) => (s.lang = "de"))).toEqual([]);
    expect(langSeen).toEqual(["de", "de", "de"]);
  });
});

describe("conexión con el lienzo", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  it("los ids de un bloque incluyen columnas y contenido global", () => {
    const ref = { id: "g", type: "global_ref", data: { resolved: [text("dentro")] } } as unknown as PageBlock;
    expect(Array.from(subtreeIds(section("s", [ref]))).sort()).toEqual(["dentro", "g", "s"]);
  });
  it("el lienzo comparte estructura y pinta cada bloque con el envoltorio memorizado", () => {
    const canvas = read("client/src/pages/admin/studio/StudioCanvas.tsx");
    expect(canvas).toContain("shareStructure<ToCanvas>(prev, data)");
    expect(canvas).toContain("shareStructure<PageBlock[]>(shownRef.current");
    expect(read("client/src/components/site/PageBlocksView.tsx")).toContain("<CanvasItem key={b.id} render={renderCanvasItem} ed={ed}");
  });
});
