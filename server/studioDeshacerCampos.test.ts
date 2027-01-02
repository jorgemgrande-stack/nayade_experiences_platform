/**
 * Elephant Studio (punto 149): Ctrl+Z y rehacer en los campos de texto del panel pasan al historial de la página
 * cuando se agota lo tecleado, sin escribir una «z». Con un campo y un historial simulados; datos sintéticos.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createFieldUndo, isRewinding } from "../client/src/lib/studio/fieldUndo";
import { docReducer, initialDoc } from "../client/src/components/admin/studio/history";
import type { PageBlock } from "../shared/pageBlocks";

function setup(over: { type?: string; tagName?: string; inside?: boolean } = {}) {
  const page = vi.fn();
  const undo = createFieldUndo(page);
  const done: string[] = [];
  const undone: string[] = [];
  const rewinding: boolean[] = [];
  const el = {
    tagName: over.tagName ?? "INPUT",
    type: over.type ?? "text",
    value: "uno",
    readOnly: false,
    disabled: false,
    blur: vi.fn(),
    closest: () => (over.inside === false ? null : {}),
    ownerDocument: {
      execCommand: vi.fn((command: string) => {
        rewinding.push(isRewinding());
        const from = command === "undo" ? done : undone;
        if (!from.length) return false;
        (command === "undo" ? undone : done).push(el.value);
        el.value = from.pop() as string;
        return true;
      }),
    },
  };
  const type = (value: string) => {
    done.push(el.value);
    el.value = value;
    undo.input(el, "insertText");
  };
  const press = (key: string, shiftKey = false) => {
    const e = { key, ctrlKey: true, metaKey: false, shiftKey, target: el, defaultPrevented: false, preventDefault: vi.fn() };
    const handled = undo.keydown(e);
    return { handled, cancelled: e.preventDefault.mock.calls.length === 1 };
  };
  return { page, undo, el, type, press, rewinding, done };
}

describe("campos de una línea del inspector", () => {
  it("primero deshace lo tecleado y, agotado, pasa al historial de la página", () => {
    const f = setup();
    f.undo.focus(f.el);
    f.type("dos");
    expect(f.press("z")).toEqual({ handled: true, cancelled: true });
    expect(f.el.value).toBe("uno");
    expect(f.page).not.toHaveBeenCalled();
    expect(f.press("z")).toEqual({ handled: true, cancelled: true });
    expect(f.page).toHaveBeenCalledWith(false);
    expect(f.el.blur).toHaveBeenCalledTimes(1);
    expect(f.rewinding).toEqual([true]);
    expect(isRewinding()).toBe(false);
  });
  it("sin haber tecleado no toca la pila del navegador (sería la de otro campo)", () => {
    const f = setup();
    f.done.push("de otro campo");
    f.undo.focus(f.el);
    f.press("z");
    expect(f.el.ownerDocument.execCommand).not.toHaveBeenCalled();
    expect(f.page).toHaveBeenCalledWith(false);
  });
  it("rehacer: lo tecleado y, agotado, el de la página", () => {
    const f = setup();
    f.undo.focus(f.el);
    f.type("dos");
    f.press("z");
    f.press("y");
    expect(f.el.value).toBe("dos");
    expect(f.page).not.toHaveBeenCalled();
    f.press("z", true);
    expect(f.page).toHaveBeenCalledWith(true);
    expect(f.rewinding).toEqual([true, false, false]);
  });
  it("si el navegador no puede deshacer, sigue la página sin escribir nada", () => {
    const f = setup();
    f.undo.focus(f.el);
    f.type("dos");
    f.done.length = 0;
    expect(f.press("z").cancelled).toBe(true);
    expect(f.el.value).toBe("dos");
    expect(f.page).toHaveBeenCalledWith(false);
  });
  it("no toca otros campos ni otras teclas", () => {
    for (const over of [{ inside: false }, { tagName: "SELECT" }, { type: "checkbox" }, { type: "range" }, { type: "search" }]) {
      expect(setup(over).press("z")).toEqual({ handled: false, cancelled: false });
    }
    expect(setup().press("a")).toEqual({ handled: false, cancelled: false });
  });
  it("las áreas de varias líneas siguen la misma regla: lo tecleado y, agotado, la página", () => {
    const f = setup({ tagName: "TEXTAREA", type: "textarea" });
    f.undo.focus(f.el);
    f.type("uno\ndos");
    expect(f.press("z")).toEqual({ handled: true, cancelled: true });
    expect(f.el.value).toBe("uno");
    expect(f.page).not.toHaveBeenCalled();
    expect(f.press("z")).toEqual({ handled: true, cancelled: true });
    expect(f.page).toHaveBeenCalledWith(false);
  });
  it("manda el antepasado más cercano: en un diálogo no se toca; en el resto del editor sí", () => {
    const within = (role: string | null) => {
      const f = setup();
      f.el.closest = () => ({ getAttribute: () => role });
      return f.press("z").handled;
    };
    expect(within("dialog")).toBe(false);
    expect(within("alertdialog")).toBe(false);
    expect(within(null)).toBe(true);
  });
  it("el editor lo conecta y marca el panel del inspector", () => {
    const page = readFileSync(new URL("../client/src/pages/admin/studio/StudioPage.tsx", import.meta.url), "utf8");
    expect(page).toContain("if (fieldUndo.keydown(e)) return;");
    expect(page).toContain('data-studio-inspector={selected ? "" : undefined}');
    // Los campos sin bloque seleccionado (ajustes de página y de web, barra superior) cuelgan de la raíz del editor
    expect(page).toContain('text-foreground" data-studio-fields="">');
  });
});

describe("historial de la página al deshacer lo tecleado", () => {
  const doc = (t: string) => [{ id: "a", type: "text", data: { title: t } }] as unknown as PageBlock[];
  const typed = () => {
    let s = docReducer(initialDoc, { type: "load", blocks: doc("") });
    s = docReducer(s, { type: "change", blocks: doc("u"), coalesceKey: "t", now: 1 });
    // Una pausa larga: segundo paso
    return docReducer(s, { type: "change", blocks: doc("uno"), coalesceKey: "t", now: 10_000 });
  };

  it("volver a un estado anterior retira los pasos en vez de apilar otro", () => {
    let s = docReducer(typed(), { type: "change", blocks: doc("u"), rewind: true });
    expect(s.past).toEqual([doc("")]);
    s = docReducer(s, { type: "apply", fn: () => doc(""), rewind: true });
    expect(s.blocks).toEqual(doc(""));
    expect(s.past).toEqual([]);
  });
  it("un valor intermedio no crea paso: deshacer en la página no devuelve lo tecleado", () => {
    const s = docReducer(typed(), { type: "change", blocks: doc("un"), rewind: true });
    expect(s.past).toHaveLength(2);
    expect(docReducer(s, { type: "undo" }).blocks).toEqual(doc("u"));
  });
});
