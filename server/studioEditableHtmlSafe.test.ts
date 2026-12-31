import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Prueba estructural: no hay jsdom, así que se vigila por lectura de código que ningún campo editable escriba innerHTML sin la función segura. */
describe("campos editables del lienzo: escritura segura de HTML", () => {
  const src = readFileSync(resolve(__dirname, "../client/src/components/site/PageBlocksView.tsx"), "utf8").replace(/\r\n/g, "\n");
  it("solo la función segura asigna innerHTML", () => {
    const asignaciones = src.split("\n").filter((l) => /\.innerHTML = /.test(l));
    expect(asignaciones).toHaveLength(2); // la del try y la del reintento dentro de setEditableHtml
    expect(src).toContain("function setEditableHtml(");
  });
  it("el reintento ocurre fuera del evento y comprueba que el nodo sigue conectado", () => {
    expect(src).toMatch(/queueMicrotask\(\(\) => \{\s*try \{\s*if \(el\.isConnected/);
  });
});

describe("campos editables: atributos del lienzo y foco dentro del campo", () => {
  const view = readFileSync(resolve(__dirname, "../client/src/components/site/PageBlocksView.tsx"), "utf8").replace(/\r\n/g, "\n");
  const canvas = readFileSync(resolve(__dirname, "../client/src/pages/admin/studio/StudioCanvas.tsx"), "utf8").replace(/\r\n/g, "\n");
  it("los atributos que quita la comparación son los que añade el lienzo", () => {
    expect(canvas).toContain('setAttribute("data-studio-tab"');
    expect(canvas).toContain('setAttribute("tabindex", "-1")');
    expect(view).toContain('/ data-studio-tab="[^"]*"| tabindex="-1"/g');
  });
  it("nunca se reescribe un campo con el foco dentro (enlace con tabindex -1)", () => {
    expect(view).toContain("!el.contains(el.ownerDocument.activeElement)");
    expect(view).not.toMatch(/activeElement !== el && el\.innerHTML !== html/);
  });
  it("el HTML guardado no arrastra los atributos del lienzo", () => {
    expect(view).toContain("const next = cleanEditableHtml(el);");
    expect(view).toContain("focusBase.current = cleanEditableHtml(e.currentTarget);");
  });
  it("la expresión quita exactamente esos atributos y nada más", () => {
    const re = / data-studio-tab="[^"]*"| tabindex="-1"/g;
    const live = '<p>a <a href="/x" data-studio-tab="" tabindex="-1">b</a> <a href="/y" tabindex="2" title="t">c</a></p>';
    expect(live.replace(re, "")).toBe('<p>a <a href="/x">b</a> <a href="/y" tabindex="2" title="t">c</a></p>');
  });
});
