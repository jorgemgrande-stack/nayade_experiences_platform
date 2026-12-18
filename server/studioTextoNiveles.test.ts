/** Texto enriquecido: niveles de título con enlaces, sin alterar lo no editado y con la validación de enlaces intacta. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { sanitizeRichHtml } from "./_core/htmlSanitize";

const src = fs.readFileSync(path.join(__dirname, "../client/src/components/admin/pageBuilder/RichTextEditor.tsx"), "utf8");

describe("texto enriquecido: niveles de título", () => {
  it("un título 3 enlazado, con formato dentro, sobrevive al guardado tal cual", () => {
    const h = '<h3><a href="/dos">Título <em>dos</em> enlazado</a></h3><h4><a href="https://ejemplo.es/tres">Tres</a></h4>';
    expect(sanitizeRichHtml(h)).toBe(h);
  });
  it("los documentos sin editar no se alteran: el saneado es idempotente", () => {
    const h = '<h4><a href="/uno">Uno</a></h4><p>Con <strong>negrita</strong> y <em>cursiva</em>.</p><h4><a>Sin destino</a></h4>';
    expect(sanitizeRichHtml(sanitizeRichHtml(h))).toBe(sanitizeRichHtml(h));
    expect(sanitizeRichHtml(h)).toBe(h);
  });
  it("sigue la validación de enlaces: protocolos peligrosos fuera", () => {
    expect(sanitizeRichHtml('<h3><a href="javascript:alert(1)">x</a></h3>')).toBe("<h3><a>x</a></h3>");
    expect(sanitizeRichHtml('<h3><a href="//malo.es">x</a></h3>')).toBe("<h3><a>x</a></h3>");
  });
  it("el editor ofrece párrafo y títulos 2, 3 y 4 con selector accesible y deshacer/rehacer", () => {
    for (const l of ["Párrafo", "Título 2", "Título 3", "Título 4"]) expect(src).toContain(`"${l}"`);
    expect(src).toMatch(/aria-label=\{tx\("Nivel del texto"\)\}/);
    expect(src).toContain('execCommand("formatBlock", false, tag)');
    expect(src).toContain('tx("Deshacer")');
    expect(src).toContain('tx("Rehacer")');
  });
  it("lo no tocado no se reescribe: solo se devuelve contenido tras una acción de la persona", () => {
    expect(src).toContain("onBlur={() => emit(false)}");
    expect(src).toMatch(/if \(ref\.current && dirty\.current\)/);
  });
  it("el enlace existente (con o sin destino) se edita en su sitio con el mismo control", () => {
    expect(src).toContain('anchor.current.setAttribute("href", hrefOf(url))');
    expect(src).toContain('tx("Editar enlace")');
  });
});
