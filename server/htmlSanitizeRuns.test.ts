import { describe, expect, it } from "vitest";
import { cleanRunStyle, sanitizeRichHtml } from "./_core/htmlSanitize";

describe("ES-003 color y tamaño dentro del texto", () => {
  it("conserva color y tamaño válidos en span", () => {
    expect(sanitizeRichHtml('<p>a <span style="color: #F00; font-size: 1.5em">b</span></p>')).toBe('<p>a <span style="color:#ff0000;font-size:1.5em">b</span></p>');
    expect(sanitizeRichHtml('<span style="color: rgb(0, 128, 255)">x</span>')).toBe('<span style="color:#0080ff">x</span>');
  });
  it("descarta todo lo demás", () => {
    expect(cleanRunStyle("background:url(javascript:alert(1));position:fixed;color:red")).toBe("");
    expect(cleanRunStyle("color:#12345;font-size:9em;font-size:10%")).toBe("");
    expect(cleanRunStyle("color: expression(alert(1))")).toBe("");
    expect(sanitizeRichHtml('<p style="color:#f00">a</p>')).toBe("<p>a</p>");
    expect(sanitizeRichHtml('<a href="/x" style="color:#f00">a</a>')).toBe('<a href="/x">a</a>');
  });
  it("es idempotente", () => {
    const once = sanitizeRichHtml('<span style="color:#abc;font-size:120%">t</span>');
    expect(sanitizeRichHtml(once)).toBe(once);
  });
});
