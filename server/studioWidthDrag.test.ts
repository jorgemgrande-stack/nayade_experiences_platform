import { describe, expect, it } from "vitest";
import { widthFromDrag } from "../shared/studio/previewWidth";

describe("ES-020 arrastre del ancho", () => {
  it("centrado: el borde se mueve la mitad de lo que crece el lienzo", () => { expect(widthFromDrag(800, 50, 1, true)).toBe(900); });
  it("pegado a la izquierda: crece lo que se arrastra", () => { expect(widthFromDrag(800, 50, 1, false)).toBe(850); });
  it("con zoom, los píxeles de pantalla se convierten a píxeles del lienzo", () => { expect(widthFromDrag(800, 50, 0.5, false)).toBe(900); });
  it("respeta los límites", () => {
    expect(widthFromDrag(300, -500, 1, false)).toBe(280);
    expect(widthFromDrag(2500, 900, 1, false)).toBe(2560);
  });
  it("entradas raras no rompen", () => { expect(widthFromDrag(800, NaN, 0, true)).toBe(800); });
});
