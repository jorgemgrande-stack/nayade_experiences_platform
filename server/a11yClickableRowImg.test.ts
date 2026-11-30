import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  clickableRow,
  hasTextSelection,
  INTERACTIVE_SELECTOR,
  isFromInteractiveChild,
  isRowActivation,
  isRowClick,
  ROW_FOCUS_CLASS,
} from "../client/src/lib/clickableRow";

// Árbol mínimo con closest/contains para simular eventos sin DOM (el repo no trae jsdom/happy-dom;
// añadirlo tocaría package.json y el lockfile, que van aislados por las reglas operativas).
type FakeNode = {
  tag: string;
  attrs: Record<string, string>;
  parent: FakeNode | null;
  closest(sel: string): FakeNode | null;
  contains(n: unknown): boolean;
};
// Soporta los patrones del selector: tag, [attr], [attr=val], tag[attr], [attr]:not([a=b]).
function matches(n: FakeNode, sel: string): boolean {
  return sel.split(",").some((raw) => {
    const s = raw.trim();
    const m = s.match(/^([a-z]*)(?:\[([a-z-]+)(?:=([^\]]+))?\])?(?::not\(\[([a-z]+)=([a-z]+)\]\))?$/);
    if (!m) return false;
    const [, tag, attr, val, nAttr, nVal] = m;
    if (!tag && !attr) return false;
    if (tag && n.tag !== tag) return false;
    if (attr) {
      if (!(attr in n.attrs)) return false;
      if (val !== undefined && n.attrs[attr] !== val) return false;
      if (attr === "href" && !n.attrs.href) return false;
    }
    if (nAttr && n.attrs[nAttr] === nVal) return false;
    return true;
  });
}
function node(tag: string, attrs: Record<string, string> = {}, parent: FakeNode | null = null): FakeNode {
  const n: FakeNode = {
    tag,
    attrs,
    parent,
    closest(sel) {
      let c: FakeNode | null = n;
      while (c) {
        if (matches(c, sel)) return c;
        c = c.parent;
      }
      return null;
    },
    contains(o) {
      let c = o as FakeNode | null;
      while (c) {
        if (c === n) return true;
        c = c.parent;
      }
      return false;
    },
  };
  return n;
}
const row = node("tr");
const cell = node("td", {}, row);
const inRow = (tag: string, attrs: Record<string, string> = {}) => node(tag, attrs, cell);
const key = (k: string, over: Record<string, unknown> = {}) =>
  ({ key: k, target: row, currentTarget: row, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault: vi.fn(), ...over }) as any;
const click = (target: unknown, over: Record<string, unknown> = {}) =>
  ({ target, currentTarget: row, defaultPrevented: false, ...over }) as any;

afterEach(() => vi.unstubAllGlobals());

describe("clickableRow: teclado", () => {
  it("Enter y Espacio activan la fila una vez y Espacio no hace scroll (preventDefault)", () => {
    for (const k of ["Enter", " "]) {
      const fn = vi.fn();
      const e = key(k);
      clickableRow(fn).onKeyDown(e);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(e.preventDefault).toHaveBeenCalledTimes(1);
    }
  });
  it("otras teclas, modificadores y eventos ya gestionados no activan ni bloquean lo nativo", () => {
    const fn = vi.fn();
    const p = clickableRow(fn);
    for (const e of [key("a"), key("Tab"), key("Escape"), key("Enter", { ctrlKey: true }), key("Enter", { shiftKey: true }), key("Enter", { defaultPrevented: true })]) {
      p.onKeyDown(e);
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
    expect(fn).not.toHaveBeenCalled();
  });
  it("Enter/Espacio con el foco en un control interior no activa la fila (sin doble acción)", () => {
    for (const child of [inRow("button"), inRow("a", { href: "/x" }), inRow("input", { type: "checkbox" }), inRow("textarea")]) {
      const fn = vi.fn();
      const e = key(" ", { target: child });
      clickableRow(fn).onKeyDown(e);
      expect(fn).not.toHaveBeenCalled();
      expect(e.preventDefault).not.toHaveBeenCalled();
    }
  });
  it("isRowActivation exige foco en la propia fila", () => {
    expect(isRowActivation(key("Enter"))).toBe(true);
    expect(isRowActivation(key("Enter", { target: inRow("span") }))).toBe(false);
  });
});

describe("clickableRow: ratón", () => {
  it("el clic en la fila o en una celda de texto sigue activándola", () => {
    const fn = vi.fn();
    const p = clickableRow(fn);
    p.onClick(click(row));
    p.onClick(click(cell));
    p.onClick(click(inRow("span")));
    expect(fn).toHaveBeenCalledTimes(3);
  });
  it("el clic en cualquier control interior (o en un icono dentro de él) no activa la fila", () => {
    const controles: [string, Record<string, string>][] = [
      ["button", {}],
      ["a", { href: "/ficha" }],
      ["input", { type: "checkbox" }],
      ["input", { type: "text" }],
      ["select", {}],
      ["textarea", {}],
      ["label", {}],
      ["summary", {}],
      ["div", { contenteditable: "true" }],
      ["div", { role: "menu" }],
      ["div", { role: "menuitem" }],
      ["div", { role: "checkbox" }],
      ["div", { role: "combobox" }],
      ["div", { role: "button" }],
      ["div", { "data-row-ignore": "" }],
    ];
    for (const [tag, attrs] of controles) {
      const fn = vi.fn();
      const c = inRow(tag, attrs);
      const icon = node("svg", {}, c);
      clickableRow(fn).onClick(click(c));
      clickableRow(fn).onClick(click(icon));
      expect(fn, tag + JSON.stringify(attrs)).not.toHaveBeenCalled();
    }
  });
  it("contenteditable=false no cuenta como control", () => {
    expect(isFromInteractiveChild(inRow("div", { contenteditable: "false" }), row)).toBe(false);
  });
  it("un clic ya gestionado (defaultPrevented) no activa", () => {
    const fn = vi.fn();
    clickableRow(fn).onClick(click(row, { defaultPrevented: true }));
    expect(fn).not.toHaveBeenCalled();
  });
  it("sin navegación duplicada: el clic en el enlace de la fila no ejecuta además la acción de la fila", () => {
    const fn = vi.fn();
    const link = inRow("a", { href: "/ficha" });
    expect(isRowClick(click(link))).toBe(false);
    clickableRow(fn).onClick(click(link));
    expect(fn).not.toHaveBeenCalled();
  });
  it("no interfiere con la selección de texto", () => {
    vi.stubGlobal("window", { getSelection: () => ({ isCollapsed: false, toString: () => "Juan Pérez" }) });
    expect(hasTextSelection()).toBe(true);
    const fn = vi.fn();
    clickableRow(fn).onClick(click(cell));
    expect(fn).not.toHaveBeenCalled();
    vi.stubGlobal("window", { getSelection: () => ({ isCollapsed: true, toString: () => "" }) });
    expect(hasTextSelection()).toBe(false);
    clickableRow(fn).onClick(click(cell));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("clickableRow: semántica y foco (render real con react-dom/server)", () => {
  const render = (props: object, cls = "") =>
    renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement("tr", { ...props, className: cls }, createElement("td", null, "x")))));
  it("con acción: tabindex=0, sin role (semántica de tabla intacta) y anillo de foco visible", () => {
    const html = render(clickableRow(() => {}), ROW_FOCUS_CLASS);
    expect(html).toContain('tabindex="0"');
    expect(html).not.toContain("role=");
    expect(html).toContain("focus-visible:ring-2");
  });
  it("sin acción (patrón onRowClick ? clickableRow(..) : {}) la fila no es enfocable", () => {
    const onRowClick = undefined as undefined | (() => void);
    const html = render(onRowClick ? clickableRow(onRowClick) : {});
    expect(html).not.toContain("tabindex");
    expect(html).not.toContain("role=");
  });
  it("el selector cubre los controles exigidos", () => {
    for (const s of ["button", "a[href]", "input", "select", "textarea", "contenteditable", "role=menuitem", "role=checkbox", "role=combobox", "role=menu"]) {
      expect(INTERACTIVE_SELECTOR).toContain(s);
    }
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name === "node_modules") continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(d.name)) out.push(p);
  }
  return out;
}
function tags(src: string, re: RegExp): { tag: string; line: number }[] {
  const res: { tag: string; line: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 0,
      j = m.index;
    for (; j < src.length; j++) {
      const c = src[j];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[j - 1] !== "=") break;
    }
    res.push({ tag: src.slice(m.index, j + 1), line: src.slice(0, m.index).split("\n").length });
  }
  return res;
}
const root = path.resolve(import.meta.dirname, "..");
const files = [...walk(path.join(root, "client")), ...walk(path.join(root, "shared"))];

describe("guardas de accesibilidad en el código", () => {
  it("toda <img> declara alt (vacío si es decorativa)", () => {
    const sinAlt: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const { tag, line } of tags(src, /<img(?=\s)/g)) {
        if (!/\balt\s*=/.test(tag) && !/\{\.\.\./.test(tag)) sinAlt.push(`${path.relative(root, f)}:${line}`);
      }
    }
    expect(sinAlt).toEqual([]);
  });
  it("las <img> con alt vacío llevan aria-hidden (salvo lista cerrada, hoy vacía)", () => {
    const permitidas: string[] = [];
    const malas: string[] = [];
    for (const f of files) {
      const rel = f.split(path.sep).join("/");
      const src = fs.readFileSync(f, "utf8");
      for (const { tag, line } of tags(src, /<img(?=\s)/g)) {
        if (/\balt=""/.test(tag) && !/aria-hidden/.test(tag) && !permitidas.some((p) => rel.endsWith(p))) malas.push(`${rel}:${line}`);
      }
    }
    expect(malas).toEqual([]);
  });
  it("las filas de tabla con onClick usan clickableRow (o ya traen un enlace, lista cerrada)", () => {
    const permitidas = ["admin/crm/ClientsManager.tsx"]; // la fila ya contiene un <Link> a la ficha
    const malas: string[] = [];
    for (const f of files) {
      const rel = f.split(path.sep).join("/");
      if (permitidas.some((p) => rel.endsWith(p))) continue;
      const src = fs.readFileSync(f, "utf8");
      for (const { tag, line } of tags(src, /<(tr|TableRow)\b(?=[\s>])/g)) {
        if (/\bonClick\s*=/.test(tag) && !/clickableRow\(/.test(tag)) malas.push(`${path.relative(root, f)}:${line}`);
      }
    }
    expect(malas).toEqual([]);
  });
});
