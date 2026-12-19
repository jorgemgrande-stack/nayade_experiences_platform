import { describe, expect, it } from "vitest";
import { normalizeEditorialHtml as n } from "../shared/studio/editorialHtml";
import { sanitizeRichHtml } from "./_core/htmlSanitize";

describe("Normalización editorial del texto enriquecido (ST-26)", () => {
  it("quita párrafos vacíos, con salto o con espacio duro", () => {
    expect(n("<p>Hola</p><p></p><p><br></p><p>&nbsp;</p><p>Fin</p>")).toBe("<p>Hola</p><p>Fin</p>");
  });
  it("conserva negritas, cursivas, enlaces, listas e imágenes", () => {
    const h = '<p><strong>Hola</strong> <em>mundo</em> <a href="/x">enlace</a></p><ul><li>uno</li></ul><p><img src="/a.png" alt="a"></p>';
    expect(n(h)).toBe(h);
  });
  it("une negritas anidadas o partidas y quita el formato vacío", () => {
    expect(n("<p><strong><strong>doble</strong></strong> <em></em>fin</p>")).toBe("<p><strong>doble</strong> fin</p>");
    expect(n("<p><strong>a</strong><strong>b</strong></p>")).toBe("<p><strong>ab</strong></p>");
  });
  it("respeta el espacio duro con sentido y reduce las tiras", () => {
    expect(n("<p>10&nbsp;km y 5&nbsp;€</p>")).toBe("<p>10&nbsp;km y 5&nbsp;€</p>");
    expect(n("<p>Texto&nbsp;&nbsp;&nbsp;con&nbsp; espacios</p>")).toBe("<p>Texto con espacios</p>");
    expect(n("<p>&nbsp;Hola&nbsp;</p>")).toBe("<p>Hola</p>");
  });
  it("ordena los saltos de línea: ninguno colgando, máximo dos seguidos", () => {
    expect(n("<p>Linea 1<br><br><br><br>Linea 2<br></p>")).toBe("<p>Linea 1<br><br>Linea 2</p>");
    expect(n("<p><br>Dentro</p>")).toBe("<p>Dentro</p>");
    expect(n("<p>Uno<br>Dos</p>")).toBe("<p>Uno<br>Dos</p>");
  });
  it("limpia lo que deja pegar desde Word", () => {
    const w = '<p class="MsoNormal"><span><o:p></o:p>Texto <strong>Word</strong><o:p>&nbsp;</o:p></span></p><p class="MsoNormal"><o:p>&nbsp;</o:p></p>';
    expect(n(w)).toBe("<p>Texto <strong>Word</strong></p>");
  });
  it("es idempotente y no toca lo ya limpio", () => {
    const h = "<p>Texto <strong>negrita</strong><br>y salto</p><p>Otro</p>";
    expect(n(n(h))).toBe(n(h));
    expect(n(h)).toBe(h);
  });
  it("no es un saneador: lo que no es seguro lo sigue decidiendo sanitizeRichHtml", () => {
    const dirty = '<p>ok</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>';
    expect(sanitizeRichHtml(n(dirty))).toBe(sanitizeRichHtml(dirty));
    expect(sanitizeRichHtml(n(dirty))).not.toMatch(/script|javascript/i);
  });
});

import { readFileSync } from "node:fs";
describe("«Limpiar formato» en el editor (P0: lo hace una persona desde la interfaz)", () => {
  const src = readFileSync("client/src/components/admin/pageBuilder/RichTextEditor.tsx", "utf8");
  it("es una acción explícita, deshacible y limitada al editor abierto", () => {
    expect(src).toContain("normalizeEditorialHtml(current)");
    expect(src).toContain('document.execCommand("selectAll", false)');
    expect(src).toContain('document.execCommand("insertHTML"');
    expect(src).toContain('aria-label={tx("Limpiar formato")}');
  });
  it("el pegado sigue entrando como texto sin formato y no hay normalización automática", () => {
    expect(src).toContain('e.clipboardData.getData("text/plain")');
    expect((src.match(/normalizeEditorialHtml\(/g) ?? []).length).toBe(1);
  });
});
