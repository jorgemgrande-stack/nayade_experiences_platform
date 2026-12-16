import { describe, expect, it } from "vitest";
import { sanitizeCss, sanitizeDeclarations } from "../shared/studio/htmlCss";
import { sanitizeHtmlBlock } from "../shared/studio/htmlBlock";
import { normalizeBlocks } from "./_core/pageBlocks";

const SCOPE = '[data-html-scope="b1"]';

describe("CSS acotada del bloque Código HTML", () => {
  it("antepone el ámbito a cada selector (también en listas y dentro de @media)", () => {
    const r = sanitizeCss(".a,.b span{color:red}@media (max-width:600px){.a{display:none}}", SCOPE);
    expect(r.css).toBe(`${SCOPE} .a,${SCOPE} .b span{color:red}@media (max-width:600px){${SCOPE} .a{display:none}}`);
  });
  it("html, body y :root pasan a ser el propio bloque (no la página)", () => {
    const r = sanitizeCss("body{background:#fff}html .x{margin:0}:root{--c:red}", SCOPE);
    expect(r.css).toBe(`${SCOPE}{background:#fff}${SCOPE} .x{margin:0}${SCOPE}{--c:red}`);
    expect(r.css).not.toMatch(/(^|\})\s*(body|html|:root)/);
  });
  it("sin ámbito devuelve el CSS limpio con los selectores tal cual (lo que se guarda)", () => {
    expect(sanitizeCss(".a{color:red}", null).css).toBe(".a{color:red}");
  });
  it("retira recursos, @import, @font-face, @keyframes, posición fija, z-index, escapes y expression()", () => {
    const css = '@import url(https://evil.test/a.css);@font-face{font-family:x;src:url(x.woff)}@keyframes k{from{opacity:0}}.a{background:url(https://evil.test/p.png);color:red;position:fixed;z-index:9999;width:expression(alert(1));content:"\\75rl"}.b{position:relative;margin:0}';
    const r = sanitizeCss(css, SCOPE);
    expect(r.css).toBe(`${SCOPE} .a{color:red}${SCOPE} .b{position:relative;margin:0}`);
    const t = r.removed.join(" | ");
    for (const k of ["@import", "tipografías", "animaciones", "recursos externos", "posición fija", "z-index"]) expect(t).toContain(k);
  });
  it("no deja escapar del ámbito: llaves, </style> y selectores con barra o <", () => {
    const r = sanitizeCss(".a{color:red}} body{display:none} .b</style><script>{x:y}", SCOPE);
    expect(r.css).not.toContain("<");
    expect(r.css.split(SCOPE).length - 1).toBe(r.css.split("{").length - 1);
    expect(sanitizeCss(".a\\:b{color:red}", SCOPE).css).toBe("");
  });
  it("atributos style: solo declaraciones seguras", () => {
    expect(sanitizeDeclarations("color:red; position:fixed; background:url(x); margin:0 auto")).toBe("color:red;margin:0 auto");
  });
  it("el bloque conserva su <style> y class, retira lo inseguro y es idempotente", () => {
    const raw = '<style>.t{color:red}.u{background:url(https://x.test/a.png)}</style><p class="t" style="color:blue;position:fixed" id="x" onclick="x()">Hola</p>';
    const a = sanitizeHtmlBlock(raw);
    expect(a.html).toBe('<style>.t{color:red}</style><p class="t" style="color:blue">Hola</p>');
    expect(a.removed.join("|")).toMatch(/recursos externos/);
    expect(sanitizeHtmlBlock(a.html).html).toBe(a.html);
  });
  it("pasa por la validación de guardado del servidor", () => {
    const out = normalizeBlocks([{ id: "b1", type: "html", data: { html: '<style>.t{color:red}</style><p class="t">Hola</p>', removed: [] } }]);
    expect(out[0].type === "html" && out[0].data.html).toContain("<style>.t{color:red}</style>");
  });
});
