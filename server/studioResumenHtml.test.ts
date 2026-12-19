/** ST-27: el panel Estructura describe un bloque HTML por lo que se ve, no por su código. */
import { describe, expect, it } from "vitest";
import { htmlSummary } from "../shared/studio/htmlSummary";

describe("resumen de bloques HTML", () => {
  it("texto visible, sin etiquetas ni entidades", () => {
    expect(htmlSummary("<div><h2>Hola&nbsp;mundo &amp; más</h2></div>")).toEqual({ text: "Hola mundo & más", kind: "text" });
  });
  it("el código de <style> y <script> y los comentarios no aparecen como texto", () => {
    const r = htmlSummary("<style>.a{color:red}</style><!-- nota --><script>alert(1)</script><p>Visible</p>");
    expect(r.text).toBe("Visible");
  });
  it("solo estilos, solo script, multimedia o marcas vacías se describen", () => {
    expect(htmlSummary("<style>.a{color:red}</style>").kind).toBe("style");
    expect(htmlSummary("<script>x()</script>").kind).toBe("script");
    expect(htmlSummary('<div><img src="/a.png"></div>').kind).toBe("media");
    expect(htmlSummary("<div></div>").kind).toBe("markup");
    expect(htmlSummary("  ").kind).toBe("empty");
  });
  it("recorta los textos largos", () => {
    expect(htmlSummary("x".repeat(100)).text).toHaveLength(60);
  });
});
