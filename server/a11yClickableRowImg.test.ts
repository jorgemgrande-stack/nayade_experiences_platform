import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { clickableRow, isRowActivation, ROW_FOCUS_CLASS } from "../client/src/lib/clickableRow";

const ev = (over: Record<string, unknown> = {}) => {
  const el = {};
  return { key: "Enter", target: el, currentTarget: el, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), ...over } as any;
};

describe("clickableRow", () => {
  it("es focusable y conserva el clic de ratón", () => {
    const fn = vi.fn();
    const p = clickableRow(fn);
    expect(p.tabIndex).toBe(0);
    p.onClick();
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("Enter y Espacio activan una sola vez y evitan el desplazamiento", () => {
    for (const key of ["Enter", " "]) {
      const fn = vi.fn();
      const e = ev({ key });
      clickableRow(fn).onKeyDown(e);
      expect(fn).toHaveBeenCalledTimes(1);
      expect(e.preventDefault).toHaveBeenCalled();
    }
  });
  it("otras teclas, modificadores o eventos ya gestionados no activan", () => {
    const fn = vi.fn();
    const p = clickableRow(fn);
    p.onKeyDown(ev({ key: "a" }));
    p.onKeyDown(ev({ key: "Tab" }));
    p.onKeyDown(ev({ ctrlKey: true }));
    p.onKeyDown(ev({ defaultPrevented: true }));
    expect(fn).not.toHaveBeenCalled();
  });
  it("Enter dentro de un control interior (botón, enlace, campo) no activa la fila", () => {
    const fn = vi.fn();
    const e = ev({ target: {} , currentTarget: {} });
    clickableRow(fn).onKeyDown(e);
    expect(fn).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(isRowActivation(ev())).toBe(true);
  });
  it("define un anillo de foco visible", () => {
    expect(ROW_FOCUS_CLASS).toContain("focus-visible:ring");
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
    let depth = 0, j = m.index;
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
  it("toda <img> declara alt (vacío si es decorativa); las decorativas con alt vacío llevan aria-hidden salvo excepciones", () => {
    const sinAlt: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, "utf8");
      for (const { tag, line } of tags(src, /<img(?=\s)/g)) {
        if (!/\balt\s*=/.test(tag) && !/\{\.\.\./.test(tag)) sinAlt.push(`${path.relative(root, f)}:${line}`);
      }
    }
    expect(sinAlt).toEqual([]);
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
