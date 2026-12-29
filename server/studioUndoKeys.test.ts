import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { undoKeyAction } from "../client/src/lib/studio/undoKeys";

const ev = (key: string, o: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  key, ctrlKey: o.ctrl ?? false, metaKey: o.meta ?? false, shiftKey: o.shift ?? false, altKey: o.alt ?? false,
});
const yes = { undo: true, redo: true };
const no = { undo: false, redo: false };

describe("undoKeyAction", () => {
  it("Ctrl+Z: nativo si hay pila, global si no", () => {
    expect(undoKeyAction(ev("z", { ctrl: true }), yes)).toBe("native-undo");
    expect(undoKeyAction(ev("z", { ctrl: true }), no)).toBe("global-undo");
    expect(undoKeyAction(ev("Z", { meta: true }), no)).toBe("global-undo");
  });
  it("Ctrl+Shift+Z y Ctrl+Y: rehacer", () => {
    expect(undoKeyAction(ev("z", { ctrl: true, shift: true }), yes)).toBe("native-redo");
    expect(undoKeyAction(ev("Z", { ctrl: true, shift: true }), no)).toBe("global-redo");
    expect(undoKeyAction(ev("y", { ctrl: true }), yes)).toBe("native-redo");
    expect(undoKeyAction(ev("y", { ctrl: true }), no)).toBe("global-redo");
  });
  it("deshacer y rehacer se deciden por separado", () => {
    expect(undoKeyAction(ev("z", { ctrl: true }), { undo: false, redo: true })).toBe("global-undo");
    expect(undoKeyAction(ev("y", { ctrl: true }), { undo: true, redo: false })).toBe("global-redo");
  });
  it("otras teclas no se tocan", () => {
    expect(undoKeyAction(ev("z"), no)).toBeNull();
    expect(undoKeyAction(ev("a", { ctrl: true }), no)).toBeNull();
    expect(undoKeyAction(ev("z", { ctrl: true, alt: true }), no)).toBeNull();
    expect(undoKeyAction(ev("y", { ctrl: true, shift: true }), no)).toBeNull();
    expect(undoKeyAction(ev("Escape"), no)).toBeNull();
    expect(undoKeyAction(ev("Enter", { ctrl: true }), no)).toBeNull();
  });
});

describe("guardas de código: los tres editores en línea", () => {
  const root = path.resolve(__dirname, "..");
  const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
  const view = read("client/src/components/site/PageBlocksView.tsx");
  const canvas = read("client/src/pages/admin/studio/StudioCanvas.tsx");
  const helper = read("client/src/lib/studio/undoKeys.ts");
  const body = (name: string) => {
    const i = view.indexOf(`function ${name}(`);
    expect(i).toBeGreaterThan(-1);
    const rest = view.slice(i + 10);
    const next = rest.search(/\n(?:export )?function [A-Z]/);
    return next < 0 ? rest : rest.slice(0, next);
  };
  for (const name of ["EditableText", "EditableRich", "EditableRichTitle"]) {
    it(`${name} usa handleUndoKey en su onKeyDown`, () => {
      expect(body(name)).toMatch(/handleUndoKey\(e, ed\.onUndoKey\)/);
    });
  }
  it("el helper cancela siempre la tecla antes de actuar", () => {
    expect(helper).toMatch(/e\.preventDefault\(\);\s*\n\s*if \(action === "native-undo"\)/);
  });
  it("el lienzo conecta onUndoKey con el mismo mensaje de tecla que usa fuera de los textos", () => {
    expect(canvas).toMatch(/onUndoKey: \(redo\) => post\(\{ kind: "key", key: "z", ctrl: true, shift: redo \}\)/);
  });
});
