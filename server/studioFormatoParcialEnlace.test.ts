/**
 * BE-15: el formato parcial (Marcas de texto) cambia solo propiedades visuales: el enlace que envuelve el texto, sus atributos,
 * los saltos de línea y los formatos anteriores se conservan. Caso de Dirección: título de la 1.ª línea con 125 % y peso 750.
 */
import { describe, expect, it } from "vitest";
import { sanitizeRichHtml } from "./_core/htmlSanitize";
import { normalizeBlocks } from "./_core/pageBlocks";
import { applyRichMarks } from "../shared/studio/richRuns";
import { applyTitleMarks, inlineTitleHtml } from "../shared/studio/titleRuns";
import { runClass, runStyle } from "../shared/studio/runMarks";

const A = `<a href="/connect" target="_blank" rel="noopener noreferrer" aria-label="Ir a Connect" data-track="cx">`;
const M = (o: Parameters<typeof runStyle>[0]) => ({ style: runStyle(o), mobile: runClass(o) });
const BIG = M({ size: 125, weight: 750 });
const BIG_STYLE = "font-size:125%;font-weight:750";
/** Texto visible sin etiquetas (los <br> no cuentan). */
const plain = (h: string) => h.replace(/<[^>]*>/g, "");
const TITLE = "Elephant Connect";
const DESC = "Todo tu contacto en un lugar";

describe("BE-15 formato parcial conserva el enlace", () => {
  it("caso de Dirección: un solo <a> con dos líneas; el título queda a > span y el enlace íntegro", () => {
    const html = `<p>${A}${TITLE}<br>${DESC}</a></p>`;
    const out = applyRichMarks(html, 0, TITLE.length, BIG);
    expect(out).toBe(`<p>${A}<span style="${BIG_STYLE}">${TITLE}</span><br>${DESC}</a></p>`);
    expect(plain(out)).toBe(plain(html));
  });
  it("un <a> por línea: cada enlace conserva sus atributos y el span va dentro", () => {
    const B = `<a href="/connect" target="_blank" rel="noopener noreferrer" data-x="2">`;
    const html = `${A}${TITLE}</a><br>${B}${DESC}</a>`;
    const out = applyRichMarks(html, 0, TITLE.length, BIG);
    expect(out).toBe(`${A}<span style="${BIG_STYLE}">${TITLE}</span></a><br>${B}${DESC}</a>`);
  });
  it("selección al principio, centro y final del texto enlazado", () => {
    const html = `${A}abcdefgh</a>`;
    expect(applyRichMarks(html, 0, 3, BIG)).toBe(`${A}<span style="${BIG_STYLE}">abc</span>defgh</a>`);
    expect(applyRichMarks(html, 3, 5, BIG)).toBe(`${A}abc<span style="${BIG_STYLE}">de</span>fgh</a>`);
    expect(applyRichMarks(html, 5, 8, BIG)).toBe(`${A}abcde<span style="${BIG_STYLE}">fgh</span></a>`);
  });
  it("la selección que cruza el borde del enlace no saca texto del enlace ni parte el <a>", () => {
    const html = `Hola ${A}mundo</a> fin`;
    const out = applyRichMarks(html, 3, 9, BIG);
    expect(out).toBe(`Hol<span style="${BIG_STYLE}">a </span>${A}<span style="${BIG_STYLE}">mund</span>o</a> fin`);
    const out2 = applyRichMarks(html, 7, 14, BIG);
    expect(out2).toBe(`Hola ${A}mu<span style="${BIG_STYLE}">ndo</span></a><span style="${BIG_STYLE}"> fin</span>`);
    expect(out2.split("<a ").length).toBe(2);
  });
  it("atraviesa strong, em y otro span con estilo sin perder el anidamiento", () => {
    const html = `${A}<strong>uno</strong> <em>dos</em> <span style="color:#ff0000">tres</span></a>`;
    const out = applyRichMarks(html, 1, 10, BIG);
    expect(plain(out)).toBe("uno dos tres");
    expect(out.startsWith(A)).toBe(true);
    expect(out.endsWith("</a>")).toBe(true);
    expect(out).toContain("<strong>u<span");
    expect(out).toContain("<em><span");
    // el span rojo parcialmente cubierto se parte en dos con el mismo estilo, y el cubierto recibe el formato
    expect(out).toContain(`<span style="color:#ff0000;${BIG_STYLE}">tr</span>`);
    expect(out).toContain(`<span style="color:#ff0000">es</span>`);
    expect(out.split("<a ").length).toBe(2);
  });
  it("un span ya existente que cubre la selección entera se actualiza sin anidar (sin tamaños compuestos)", () => {
    const html = `${A}<span style="font-size:150%">Título</span></a>`;
    expect(applyRichMarks(html, 0, 6, M({ size: 125 }))).toBe(`${A}<span style="font-size:125%">Título</span></a>`);
  });
  it("idempotencia y quitar formato devuelve la estructura previa", () => {
    const html = `<p>${A}${TITLE}<br>${DESC}</a></p>`;
    const once = applyRichMarks(html, 0, TITLE.length, BIG);
    expect(applyRichMarks(once, 0, TITLE.length, BIG)).toBe(once);
    expect(applyRichMarks(once, 0, TITLE.length, null)).toBe(html);
    // y quitar sobre texto sin formato no cambia nada
    expect(applyRichMarks(html, 0, 5, null)).toBe(html);
  });
  it("deshacer/rehacer a nivel de función: el estado anterior se restaura exactamente", () => {
    const states = [`<p>${A}${TITLE}<br>${DESC}</a></p>`];
    states.push(applyRichMarks(states[0], 0, 8, BIG));
    states.push(applyRichMarks(states[1], 4, 12, M({ color: "#ff0000" })));
    expect(states[2]).not.toBe(states[1]);
    // deshacer = volver a la cadena guardada; rehacer = la siguiente: son valores puros, sin estado compartido
    expect(applyRichMarks(states[0], 0, 8, BIG)).toBe(states[1]);
    expect(applyRichMarks(states[1], 4, 12, M({ color: "#ff0000" }))).toBe(states[2]);
  });
  it("conserva entidades, comillas y saltos de línea fuera de la selección", () => {
    const html = `${A}Tom &amp; Jerry<br/>&quot;fin&quot;</a>`;
    const out = applyRichMarks(html, 0, 3, BIG);
    expect(out).toBe(`${A}<span style="${BIG_STYLE}">Tom</span> &amp; Jerry<br/>&quot;fin&quot;</a>`);
    // un `&amp;` cuenta como un solo carácter
    expect(applyRichMarks(html, 4, 5, BIG)).toBe(`${A}Tom <span style="${BIG_STYLE}">&amp;</span> Jerry<br/>&quot;fin&quot;</a>`);
  });
  it("los distintivos de datos de empresa no se tocan", () => {
    const html = `Llama al <span data-token="telefono" contenteditable="false" class="x">Teléfono</span> ya`;
    const out = applyRichMarks(html, 0, 21, BIG);
    expect(out).toContain(`<span data-token="telefono" contenteditable="false" class="x">Teléfono</span>`);
  });
  it("persistencia: el saneado del servidor conserva el <a> con todos sus atributos y el span con estilo", () => {
    const html = `<p>${A}${TITLE}<br>${DESC}</a></p>`;
    const out = applyRichMarks(html, 0, TITLE.length, M({ size: 125, weight: 750, color: "#7c3aed" }));
    const clean = sanitizeRichHtml(out);
    expect(clean).toContain(`<span style="color:#7c3aed;font-size:125%;font-weight:750">${TITLE}</span>`);
    const anchor = /<a ([^>]*)>/.exec(clean)![1];
    for (const part of ['href="/connect"', 'target="_blank"', 'rel="noopener noreferrer"']) expect(anchor).toContain(part);
    expect(clean.indexOf("<a ")).toBeLessThan(clean.indexOf("<span"));
    expect(clean.indexOf("</a>")).toBeGreaterThan(clean.indexOf("</span>"));
    expect(clean.split("<a ").length).toBe(2);
    expect(clean).toContain("<br>");
    // ida y vuelta por un bloque de texto: dos guardados seguidos dan lo mismo
    const [b] = normalizeBlocks([{ id: "t1", type: "text", data: { title: "x", body: clean } }]);
    const again = sanitizeRichHtml(JSON.stringify(b.data));
    expect(again).toBeTruthy();
    expect(sanitizeRichHtml(clean)).toBe(clean);
  });
  it("el titular (BE-05) no admite enlaces por diseño: el formato por tramo sigue sin duplicar ni mover texto", () => {
    expect(inlineTitleHtml(`<a href="/x">Hola</a> mundo`)).toBe("Hola mundo");
    expect(applyTitleMarks("Hola mundo", 0, 4, { style: BIG_STYLE })).toBe(`<span style="${BIG_STYLE}">Hola</span> mundo`);
  });
});
