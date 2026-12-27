import { describe, expect, it } from "vitest";
import { sanitizeRichHtml } from "./_core/htmlSanitize";

describe("ES-003 (parte): superíndice, subíndice y resaltado en textos", () => {
  it("se conservan sup, sub y mark sin atributos", () => {
    expect(sanitizeRichHtml("<p>H<sub>2</sub>O y m<sup>2</sup> <mark>clave</mark></p>")).toBe("<p>H<sub>2</sub>O y m<sup>2</sup> <mark>clave</mark></p>");
  });
  it("sus atributos peligrosos se eliminan y el saneado es idempotente", () => {
    const once = sanitizeRichHtml('<p><sup onclick="x()" style="color:red">1</sup><mark class="a" onmouseover="y()">z</mark></p>');
    expect(once).not.toMatch(/onclick|onmouseover|style=/);
    expect(sanitizeRichHtml(once)).toBe(once);
  });
  it("sigue descartando lo no permitido", () => {
    expect(sanitizeRichHtml("<p>a<script>alert(1)</script><sup>2</sup></p>")).not.toMatch(/<script/);
  });
});
