/**
 * Elephant Studio: el lienzo del editor no desplaza el pie al pintar el documento.
 * Medido en laboratorio (21-22/12): CLS 0,16 en el lienzo; el único origen era el pie (`footer.bg-lago-dark`), que con el
 * marcador de carga estaba a la vista y salía de pantalla al llegar los bloques. Mientras no hay documento, el pie no se pinta.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("CLS del lienzo de Studio", () => {
  const src = read("client/src/pages/admin/studio/StudioCanvas.tsx");

  it("oculta el pie mientras no ha llegado el documento", () => {
    expect(src).toContain('{(!state || !edit) && <style data-canvas-loading>{"footer{display:none!important}"}</style>}');
  });

  it("el marcador de carga sigue existiendo (estado accesible) y la regla solo vive mientras carga", () => {
    expect(src).toContain('role="status" aria-label={tx("Cargando")}');
    expect(src.split("data-canvas-loading").length - 1).toBe(1);
  });
});
