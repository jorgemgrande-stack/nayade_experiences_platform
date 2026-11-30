/**
 * Elephant Studio: teclado del lienzo (fila 63). Navegación y reordenación como lógica pura (shared/studio/canvasNav.ts),
 * el camino de la mutación (el mismo del arrastre y del menú del bloque, con su historial de deshacer) y que los atributos
 * de accesibilidad solo existen en el editor: la web pública pinta exactamente lo mismo que antes.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

(globalThis as { React?: unknown }).React = React;
vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));

import { PageBlocksView, StudioEditContext, type StudioEdit } from "../client/src/components/site/PageBlocksView";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { fallbackFocus, firstBlockId, moveStep, movedTo, navTarget, positionOf, siblingsOf } from "../shared/studio/canvasNav";
import { findBlock, moveBlock } from "../shared/studio/tree";
import { docReducer, initialDoc } from "../client/src/components/admin/studio/history";

const text = (id: string): PageBlock => ({ ...createBlock("text", { title: id, html: `<p>${id}</p>` }), id });
const section = (id: string, columns: PageBlock[][]): PageBlock => {
  const s = createBlock("section");
  return { ...s, id, data: { ...s.data, layout: (columns.length === 1 ? "1" : "1-1") as never, columns: columns.map((blocks) => ({ blocks })) } } as PageBlock;
};
const ids = (l: PageBlock[]) => l.map((b) => b.id);
/** a, s[ col0: c1,c2 | col1: d ], z */
const page = () => [text("a"), section("s", [[text("c1"), text("c2")], [text("d")]]), text("z")];

describe("navegación con flechas", () => {
  const p = page();
  it("abajo y arriba recorren los hermanos y se quedan en los extremos", () => {
    expect(navTarget(p, "a", "ArrowDown")).toBe("s");
    expect(navTarget(p, "s", "ArrowDown")).toBe("z");
    expect(navTarget(p, "z", "ArrowDown")).toBeNull();
    expect(navTarget(p, "z", "ArrowUp")).toBe("s");
    expect(navTarget(p, "a", "ArrowUp")).toBeNull();
  });
  it("Inicio y Fin van al primero y al último de su lista (en una columna, de esa columna)", () => {
    expect(navTarget(p, "s", "Home")).toBe("a");
    expect(navTarget(p, "a", "End")).toBe("z");
    expect(navTarget(p, "a", "Home")).toBeNull();
    expect(navTarget(p, "c2", "Home")).toBe("c1");
    expect(navTarget(p, "c1", "End")).toBe("c2");
  });
  it("derecha entra en la primera columna con bloques; izquierda sale al contenedor", () => {
    expect(navTarget(p, "s", "ArrowRight")).toBe("c1");
    expect(navTarget(p, "c1", "ArrowLeft")).toBe("s");
    expect(navTarget(p, "d", "ArrowLeft")).toBe("s");
    expect(navTarget(p, "a", "ArrowRight")).toBeNull();
    expect(navTarget(p, "a", "ArrowLeft")).toBeNull();
    expect(navTarget([section("e", [[], [text("x")]])], "e", "ArrowRight")).toBe("x");
    expect(navTarget([section("v", [[], []])], "v", "ArrowRight")).toBeNull();
  });
  it("las flechas no cruzan de columna ni de contenedor", () => {
    expect(navTarget(p, "c2", "ArrowDown")).toBeNull();
    expect(navTarget(p, "d", "ArrowUp")).toBeNull();
  });
  it("un solo bloque, lista vacía y bloque inexistente", () => {
    const one = [text("solo")];
    for (const k of ["ArrowUp", "ArrowDown", "Home", "End", "ArrowLeft", "ArrowRight"] as const) expect(navTarget(one, "solo", k)).toBeNull();
    expect(navTarget([], "x", "ArrowDown")).toBeNull();
    expect(navTarget(p, "nope", "ArrowDown")).toBeNull();
    expect(firstBlockId([])).toBeNull();
    expect(firstBlockId(p)).toBe("a");
  });
  it("anidamiento de dos niveles", () => {
    const deep = [section("o", [[section("i", [[text("k")]])]])];
    expect(navTarget(deep, "o", "ArrowRight")).toBe("i");
    expect(navTarget(deep, "i", "ArrowRight")).toBe("k");
    expect(navTarget(deep, "k", "ArrowLeft")).toBe("i");
    expect(positionOf(deep, "k")).toEqual({ pos: 1, count: 1, parent: "i", col: 0, level: 3 });
  });
});

describe("límites de subir y bajar", () => {
  const p = page();
  it("solo entre hermanos: el primero no sube y el último no baja, tampoco dentro de una columna", () => {
    expect(moveStep(p, "a", -1)).toEqual({ ok: false, reason: "start" });
    expect(moveStep(p, "z", 1)).toEqual({ ok: false, reason: "end" });
    expect(moveStep(p, "c1", -1)).toEqual({ ok: false, reason: "start" });
    expect(moveStep(p, "c2", 1)).toEqual({ ok: false, reason: "end" });
    expect(moveStep(p, "d", 1)).toEqual({ ok: false, reason: "end" });
    expect(moveStep(p, "s", -1)).toEqual({ ok: true, index: 0, count: 3 });
    expect(moveStep(p, "c1", 1)).toEqual({ ok: true, index: 1, count: 2 });
    expect(moveStep(p, "x", 1)).toEqual({ ok: false, reason: "missing" });
  });
  it("un solo bloque no se mueve", () => {
    expect(moveStep([text("solo")], "solo", -1).ok).toBe(false);
    expect(moveStep([text("solo")], "solo", 1).ok).toBe(false);
    expect(moveStep([], "x", 1)).toEqual({ ok: false, reason: "missing" });
  });
});

/** Lo que hace el editor con la acción «up» o «down» del lienzo (StudioPage.moveTo): moveBlock y doc.change */
const editorMove = (blocks: PageBlock[], id: string, dir: -1 | 1) => {
  const f = findBlock(blocks, id)!;
  return moveBlock(blocks, id, { parent: f.parent, col: f.col, index: dir < 0 ? f.index - 1 : f.index + 2 });
};

describe("reordenar con teclado usa el mismo camino que arrastrar y entra en el historial", () => {
  it("Alt+abajo y Alt+arriba dan el mismo resultado que soltar en ese sitio", () => {
    const p = page();
    expect(ids(editorMove(p, "a", 1))).toEqual(["s", "a", "z"]);
    expect(ids(editorMove(p, "z", -1))).toEqual(["a", "z", "s"]);
    expect(ids(moveBlock(p, "a", { parent: null, col: 0, index: 2 }))).toEqual(["s", "a", "z"]);
  });
  it("dentro de una columna no sale de ella y no toca el resto del árbol", () => {
    const next = editorMove(page(), "c1", 1);
    const s = next[1] as Extract<PageBlock, { type: "section" }>;
    expect(s.data.columns.map((c) => ids(c.blocks))).toEqual([["c2", "c1"], ["d"]]);
    expect(ids(next)).toEqual(["a", "s", "z"]);
  });
  it("cada movimiento es un paso del historial y Ctrl+Z lo deshace (y Ctrl+Mayús+Z lo rehace)", () => {
    let d = docReducer(initialDoc, { type: "load", blocks: page() });
    d = docReducer(d, { type: "change", blocks: editorMove(d.blocks, "a", 1) });
    d = docReducer(d, { type: "change", blocks: editorMove(d.blocks, "a", 1) });
    expect(ids(d.blocks)).toEqual(["s", "z", "a"]);
    d = docReducer(d, { type: "undo" });
    expect(ids(d.blocks)).toEqual(["s", "a", "z"]);
    d = docReducer(d, { type: "undo" });
    expect(ids(d.blocks)).toEqual(["a", "s", "z"]);
    d = docReducer(d, { type: "redo" });
    expect(ids(d.blocks)).toEqual(["s", "a", "z"]);
  });
});

describe("anuncios: dónde ha quedado el bloque", () => {
  it("movedTo da el nuevo puesto solo si cambió de sitio", () => {
    const p = page();
    expect(movedTo(p, editorMove(p, "a", 1), "a")).toEqual({ pos: 2, count: 3, parent: null, col: 0, level: 1 });
    expect(movedTo(p, editorMove(p, "c1", 1), "c1")).toMatchObject({ pos: 2, count: 2, parent: "s", col: 0 });
    expect(movedTo(p, p, "a")).toBeNull();
    expect(movedTo(p, [], "a")).toBeNull();
  });
  it("si el bloque con el punto de tabulación desaparece, el foco pasa al siguiente, al anterior, al contenedor o al primero", () => {
    const p = page();
    const without = (id: string) => p.filter((b) => b.id !== id);
    expect(siblingsOf(p, "c1")?.found.parent).toBe("s");
    expect(fallbackFocus(p, p, "a")).toBe("a");
    expect(fallbackFocus(p, without("a"), "a")).toBe("s");
    expect(fallbackFocus(p, without("z"), "z")).toBe("s");
    expect(fallbackFocus([section("s", [[text("c1")]])], [section("s", [[]])], "c1")).toBe("s");
    expect(fallbackFocus([section("s", [[text("c1")]])], [], "s")).toBeNull();
  });
});

describe("atributos de accesibilidad: solo en el editor", () => {
  const ed = (withA11y: boolean): StudioEdit => ({
    selectedId: "s", device: "desktop", readOnly: false, raw: new Map(), onSelect: () => {}, onText: () => {}, onPickImage: () => {},
    onAction: () => {}, onAddAt: () => {}, onDrop: () => {}, dragTypes: () => false, readDrop: () => "",
    a11y: withA11y
      ? {
          rovingId: "s", treeLabel: "Bloques de la página", itemLabel: (b, parent, col) => (parent ? `${b.type}, columna ${col + 1}` : b.type),
          columnLabel: (n) => `Columna ${n}`, level: (parent) => (parent ? 2 : 1), onFocusItem: () => {}, onKeyDown: () => {},
        }
      : undefined,
  });
  const render = (value: StudioEdit | null) =>
    renderToStaticMarkup(React.createElement(Router, { ssrPath: "/" }, React.createElement(StudioEditContext.Provider, { value }, React.createElement(PageBlocksView, { blocks: page() }))));

  it("la web pública (sin contexto del editor) no lleva role de árbol, tabindex ni aria de posición", () => {
    const html = render(null);
    for (const attr of ['role="tree"', 'role="treeitem"', "aria-posinset", "aria-setsize", "aria-level", "data-studio-block", 'role="group"']) expect(html).not.toContain(attr);
    expect(html).not.toContain("tabindex");
  });
  it("el editor sin teclado (a11y ausente) tampoco cambia: marcos como antes", () => {
    const html = render(ed(false));
    expect(html).toContain("data-studio-block");
    for (const attr of ['role="tree"', 'role="treeitem"', "aria-posinset"]) expect(html).not.toContain(attr);
  });
  it("con teclado: árbol con nombre, un solo tabindex=0, posición, nivel y columnas con nombre", () => {
    const html = render(ed(true));
    expect(html).toContain('role="tree"');
    expect(html).toContain('aria-label="Bloques de la página"');
    expect((html.match(/role="treeitem"/g) ?? []).length).toBe(6);
    expect((html.match(/tabindex="0"/g) ?? []).length).toBe(1);
    expect(html).toContain('aria-posinset="2"');
    expect(html).toContain('aria-setsize="3"');
    expect(html).toContain('aria-level="2"');
    expect(html).toContain('aria-label="Columna 2"');
    expect(html).toContain('aria-label="text, columna 1"');
  });
});
