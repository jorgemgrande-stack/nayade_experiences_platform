/**
 * Bloque «Código HTML» de Elephant Studio: lo estático se conserva, el código activo se retira con informe, la misma
 * representación en servidor y lienzo, y el bloque entra en el registro, el guardado y la publicación como los demás.
 */
import { describe, expect, it } from "vitest";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { createBlock, BLOCK_TYPES, type PageBlock } from "../shared/pageBlocks";
import { sanitizeHtmlBlock, HTML_BLOCK_MAX } from "../shared/studio/htmlBlock";
import { MODULES, moduleDef } from "../shared/studio/modules";
import { prePublishIssues } from "../shared/studio/prePublish";

const TABLE = '<table><thead><tr><th scope="col">Plan</th><th>Precio</th></tr></thead><tbody><tr><td colspan="2">Básico</td></tr></tbody></table>';
const html = (data: unknown): PageBlock => ({ id: "h1", type: "html", data } as PageBlock);
const saved = (raw: string) => normalizeBlocks([html({ html: raw, removed: [] })])[0].data as { html: string; removed: string[] };

describe("saneado del bloque Código HTML", () => {
  it("conserva títulos, párrafos, listas, tablas, enlaces e imágenes", () => {
    const raw = `<h2>Tarifas</h2><p>Texto con <strong>negrita</strong> y <a href="https://example.com/x" target="_blank">enlace</a>.</p><ul><li>Uno</li></ul>${TABLE}<img src="/files/a.jpg" alt="Placas" width="300">`;
    const { html: out, removed } = sanitizeHtmlBlock(raw);
    expect(removed).toEqual([]);
    expect(out).toContain("<h2>Tarifas</h2>");
    expect(out).toContain('<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">enlace</a>');
    expect(out).toContain('<th scope="col">Plan</th>');
    expect(out).toContain('<td colspan="2">Básico</td>');
    expect(out).toContain('<img src="/files/a.jpg" alt="Placas" width="300">');
  });

  it("bloquea el código activo y dice qué retiró", () => {
    const raw = '<p onclick="x()" style="position:fixed">Hola</p><script>alert(1)</script><style>body{display:none}</style><style>@import url(https://evil.test/x.css);.a{background:url(https://evil.test/p.png);color:red}</style><iframe src="https://evil.test"></iframe><form action="/x"><input name="a"></form><a href="javascript:alert(1)">malo</a><img src="data:image/png;base64,AAAA" onerror="x()"><svg onload="x()"></svg><object data="x"></object>';
    const { html: out, removed } = sanitizeHtmlBlock(raw);
    for (const bad of ["<script", "<iframe", "<form", "<input", "<svg", "<object", "onclick", "onerror", "onload", "position:fixed", "evil.test", "url(", "@import", "javascript:", "data:image"]) expect(out.toLowerCase()).not.toContain(bad);
    expect(out).toContain("Hola");
    const text = removed.join(" | ");
    for (const expected of ["JavaScript", "posición fija", "recursos externos en CSS", "iframes", "formularios HTML", "manejadores de eventos", "direcciones no permitidas", "SVG", "objetos incrustados"]) expect(text).toContain(expected);
  });

  it("no deja pasar variantes con mayúsculas, comillas raras o etiquetas sin cerrar", () => {
    for (const raw of [
      '<SCRIPT>alert(1)</SCRIPT>', '<ScRiPt src=//evil.test></ScRiPt>', '<a href="  JaVaScRiPt:alert(1)">x</a>', '<a href="java&#10;script:alert(1)">x</a>',
      '<img src=x onerror=alert(1)>', '<div onmouseover="x()">a</div>', '<a href=\'vbscript:x\'>x</a>', '<script', '<p><script>alert(1)',
      '<img src="//evil.test/a.png">', '<a href="//evil.test">x</a>', '<math><mi xlink:href="javascript:alert(1)">x</mi></math>', '<link rel="stylesheet" href="https://evil.test/a.css">',
    ]) {
      const { html: out } = sanitizeHtmlBlock(raw);
      expect(out, raw).not.toMatch(/<\s*(script|iframe|style|svg|math|link)|\son\w+\s*=|javascript:|vbscript:|\/\/evil/i);
    }
  });

  it("es idempotente: lo ya saneado no cambia ni retira nada", () => {
    const first = sanitizeHtmlBlock(`<p>Hola</p>${TABLE}<a href="https://example.com" target="_blank">e</a><script>x</script>`).html;
    const second = sanitizeHtmlBlock(first);
    expect(second.html).toBe(first);
    expect(second.removed).toEqual([]);
  });

  it("respeta el límite de tamaño y lo anota", () => {
    const { html: out, removed } = sanitizeHtmlBlock("<p>" + "a".repeat(HTML_BLOCK_MAX + 500) + "</p>");
    expect(out.length).toBeLessThanOrEqual(HTML_BLOCK_MAX + 20);
    expect(removed.join(" ")).toContain("límite");
  });
});

describe("el bloque Código HTML en el servidor y el registro", () => {
  it("está en el registro de bloques, en el menú Añadir y con valores de serie estáticos", () => {
    expect(BLOCK_TYPES).toContain("html");
    expect(moduleDef("html")?.label).toBe("Código HTML");
    expect(MODULES.some((m) => m.type === "html")).toBe(true);
    const created = createBlock("html");
    expect(created.data).toMatchObject({ removed: [] });
    expect(sanitizeHtmlBlock((created.data as { html: string }).html).removed).toEqual([]);
  });

  it("guarda el HTML saneado y anota lo retirado; la misma salida que ve el lienzo", () => {
    const raw = `<h3>Tabla</h3>${TABLE}<script>alert(1)</script><a href="https://example.com">Enlace</a>`;
    const out = saved(raw);
    expect(out.html).toBe(sanitizeHtmlBlock(raw).html);
    expect(out.removed).toEqual(sanitizeHtmlBlock(raw).removed);
    expect(out.html).not.toContain("script");
    // Reabrir el borrador: lo guardado vuelve a pasar igual
    expect(normalizeBlocks([html(out)])[0].data).toEqual(out);
  });

  it("conserva el contenido y la posición entre bloques nativos al guardar y reabrir", () => {
    const blocks = [
      createBlock("text", { title: "Antes", html: "<p>Primero</p>" }),
      html({ html: `${TABLE}<p><a href="/contacto">Escríbenos</a></p>`, removed: [] }),
      createBlock("text", { title: "Después", html: "<p>Último</p>" }),
    ];
    const once = normalizeBlocks(blocks);
    expect(once.map((b) => b.type)).toEqual(["text", "html", "text"]);
    expect(normalizeBlocks(once)).toEqual(once);
    expect((once[1].data as { html: string }).html).toContain("Escríbenos");
  });

  it("descartar el aviso y pegar después otro HTML que también necesita saneado vuelve a avisar", () => {
    const first = saved("<p>a</p><script>x()</script>");
    expect(first.removed.length).toBeGreaterThan(0);
    // El editor da el aviso por visto: se guarda con la lista vacía y el HTML ya limpio
    const dismissed = normalizeBlocks([html({ html: first.html, removed: [] })])[0].data as { html: string; removed: string[] };
    expect(dismissed.removed).toEqual([]);
    // Pega otro HTML distinto con código no admitido: el aviso vuelve
    const next = normalizeBlocks([html({ html: `${dismissed.html}<iframe src="https://evil.test"></iframe><p onclick="y()">b</p>`, removed: dismissed.removed })])[0].data as { removed: string[] };
    expect(next.removed.join(" ")).toMatch(/iframes/);
    expect(next.removed.join(" ")).toMatch(/manejadores/);
    // Y sin cambios posteriores el aviso se mantiene al reabrir
    expect(normalizeBlocks([html({ html: "<p>a</p><p>b</p>", removed: next.removed })])[0].data).toMatchObject({ removed: next.removed });
  });

  it("se puede duplicar y mover: los datos son planos y no dependen del identificador", () => {
    const [a] = normalizeBlocks([html({ html: TABLE, removed: [] })]);
    const copy = normalizeBlocks([{ ...a, id: "copia" }])[0];
    expect(copy.data).toEqual(a.data);
  });

  it("el texto alternativo para buscadores incluye solo HTML saneado", () => {
    const text = blocksToHtml(normalizeBlocks([html({ html: `<p>Hola</p><script>x()</script>`, removed: [] })]));
    expect(text).toContain("Hola");
    expect(text).not.toContain("script");
  });

  it("el aviso previo a publicar nombra lo retirado y no avisa si no hubo nada", () => {
    const withRemoved = normalizeBlocks([html({ html: "<p>a</p><script>x()</script>", removed: [] })]);
    const issues = prePublishIssues(withRemoved);
    expect(issues.some((i) => /retiró contenido no admitido/.test(i.message) && String(i.params?.items).includes("JavaScript"))).toBe(true);
    expect(prePublishIssues(normalizeBlocks([html({ html: "<p>a</p>", removed: [] })])).some((i) => /código HTML/.test(i.message))).toBe(false);
  });
});
