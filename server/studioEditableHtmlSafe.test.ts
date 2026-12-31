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
