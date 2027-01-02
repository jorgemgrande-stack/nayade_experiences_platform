import { describe, expect, it } from "vitest";
import { pasteRichHtml } from "../shared/studio/pasteHtml";
import { sanitizeRichHtml } from "./_core/htmlSanitize";

describe("Pegar conservando el formato seguro", () => {
  it("conserva negrita, cursiva, enlaces, listas y párrafos, sin estilos ni clases", () => {
    const out = pasteRichHtml('<html><head><style>p{color:red}</style></head><body><!--StartFragment--><p class="x" style="margin:0">Hola <b>fuerte</b> <i>suave</i> <a href="https://ejemplo.es/?a=1&amp;b=2" onclick="x()">enlace</a></p>\n<ul><li><p>uno</p></li><li>dos</li></ul><!--EndFragment--></body></html>');
    expect(out).toBe('<p>Hola <strong>fuerte</strong> <em>suave</em> <a href="https://ejemplo.es/?a=1&amp;b=2">enlace</a></p><ul><li>uno</li><li>dos</li></ul>');
    expect(sanitizeRichHtml(out)).toBe(out);
  });

  it("no deja pasar código ni destinos peligrosos", () => {
    const out = pasteRichHtml('<div onmouseover="x()"><img src=x onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">no</a> <a href="//otro.es">tampoco</a> 1 < 2</div><div>b</div>');
    expect(out).not.toMatch(/onerror|onmouseover|script|javascript|otro\.es|<img/);
    expect(out).toBe("<p>no tampoco 1 &lt; 2</p><p>b</p>");
  });

  it("entiende la negrita por estilo (Google Docs) y un solo párrafo entra en la línea", () => {
    expect(pasteRichHtml('<b style="font-weight:normal"><p><span style="font-weight:700">Negrita</span> normal</p></b>')).toBe("<strong>Negrita</strong> normal");
  });
});
