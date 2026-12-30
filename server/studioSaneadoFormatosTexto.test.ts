// @vitest-environment node
/**
 * Cierre de fidelidad, punto 8 (pérdida de formatos): el saneado del texto enriquecido conserva la alineación del párrafo, el tachado,
 * `code`, `small`, mayúsculas, interlineado y resaltado, y sigue descartando todo lo peligroso. Es idempotente.
 */
import { describe, expect, it } from "vitest";
import { sanitizeRichHtml as clean } from "./_core/htmlSanitize";

describe("formatos que se conservan", () => {
  it("alineación de párrafo (solo text-align con valores conocidos)", () => {
    expect(clean('<p style="text-align: center;">a</p>')).toBe('<p style="text-align:center">a</p>');
    expect(clean('<div style="text-align:right">a</div>')).toBe('<div style="text-align:right">a</div>');
    expect(clean('<h2 style="text-align:justify;color:red">a</h2>')).toBe('<h2 style="text-align:justify">a</h2>');
    expect(clean('<li style="text-align:center">a</li>')).toBe('<li style="text-align:center">a</li>');
  });
  it("tachado, código y texto pequeño", () => {
    expect(clean("<s>a</s><del>b</del><small>c</small><code>d</code>")).toBe("<s>a</s><del>b</del><small>c</small><code>d</code>");
  });
  it("mayúsculas, interlineado y resaltado en el fragmento", () => {
    expect(clean('<span style="text-transform: uppercase">a</span>')).toBe('<span style="text-transform:uppercase">a</span>');
    expect(clean('<span style="line-height:1.4">a</span>')).toBe('<span style="line-height:1.4">a</span>');
    expect(clean('<span style="background-color: rgb(255, 255, 0)">a</span>')).toBe('<span style="background-color:#ffff00">a</span>');
  });
  it("es idempotente", () => {
    const html = '<p style="text-align:center"><s>a</s> <span style="text-transform:uppercase;line-height:1.4;background-color:#ffff00">b</span></p>';
    expect(clean(clean(html))).toBe(clean(html));
  });
});

describe("lo peligroso o desconocido sigue fuera", () => {
  it("valores no admitidos se descartan", () => {
    expect(clean('<p style="text-align:expression(alert(1))">a</p>')).toBe("<p>a</p>");
    expect(clean('<p style="position:fixed;text-align:left">a</p>')).toBe('<p style="text-align:left">a</p>');
    expect(clean('<span style="line-height:99">a</span>')).toBe("<span>a</span>");
    expect(clean('<span style="background-color:url(x)">a</span>')).toBe("<span>a</span>");
    expect(clean('<span style="text-transform:full-width">a</span>')).toBe("<span>a</span>");
    expect(clean("<script>x</script><s onclick=\"x()\">a</s>")).toBe("<s>a</s>");
  });
  it("el degradado recortado al texto manda sobre el resaltado plano", () => {
    expect(clean('<span style="background-color:#ff0000;background-image:linear-gradient(90deg,#ff0000,#0000ff)">a</span>')).not.toContain("background-color");
  });
});
