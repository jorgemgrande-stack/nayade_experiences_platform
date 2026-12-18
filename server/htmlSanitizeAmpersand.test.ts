/** Saneado idempotente: el & de los enlaces no se escapa de nuevo en cada guardado. */
import { describe, expect, it } from "vitest";
import { sanitizeRichHtml } from "./_core/htmlSanitize";
import { normalizeBlocks } from "./_core/pageBlocks";

const A = (href: string, t = "Solicitar una propuesta") => `<p><a href="${href}">${t}</a></p>`;

describe("saneado de enlaces: & y entidades", () => {
  it("?a=1&b=2 sin codificar se guarda codificado una vez", () => {
    expect(sanitizeRichHtml(A("/contacto?a=1&b=2"))).toBe(A("/contacto?a=1&amp;b=2"));
  });
  it("es idempotente: guardar dos o más veces no duplica el escape (tipo, ext y motivo)", () => {
    const once = sanitizeRichHtml(A("/contacto?tipo=a&ext=1&motivo=x"));
    expect(once).toBe(A("/contacto?tipo=a&amp;ext=1&amp;motivo=x"));
    let s = once;
    for (let i = 0; i < 4; i++) s = sanitizeRichHtml(s);
    expect(s).toBe(once);
    expect(s).not.toContain("amp;amp;");
  });
  it("un enlace ya codificado y válido se conserva igual", () => {
    const h = A("https://ejemplo.es/p?x=1&amp;y=2#z");
    expect(sanitizeRichHtml(h)).toBe(h);
  });
  it("sin descodificación recursiva: lo que ya venía doblemente escapado se descodifica una vez y no más", () => {
    expect(sanitizeRichHtml(A("/c?a=1&amp;amp;b=2"))).toBe(A("/c?a=1&amp;amp;b=2"));
  });
  it("el destino efectivo tras descodificar el HTML son los parámetros originales", () => {
    const html = normalizeBlocks([{ id: "t1", type: "text", data: { title: "", html: sanitizeRichHtml(A("/contacto?tipo=a&ext=1&motivo=x")), align: "left" } }]);
    const href = /href="([^"]*)"/.exec((html[0].data as { html: string }).html)![1].replace(/&amp;/g, "&");
    const q = new URL(href, "https://x.es").searchParams;
    expect([q.get("tipo"), q.get("ext"), q.get("motivo")]).toEqual(["a", "1", "x"]);
  });
  it("la sanitización sigue: protocolos peligrosos, también ofuscados con entidades, y comillas", () => {
    expect(sanitizeRichHtml(A("javascript:alert(1)"))).toBe("<p><a>Solicitar una propuesta</a></p>");
    expect(sanitizeRichHtml(A("java&#115;cript&colon;alert(1)")).replace(/&amp;/g, "&")).not.toMatch(/href="javascript:/i); // «&colon;» no es un «:» al descodificarse: queda una ruta relativa inofensiva
    expect(sanitizeRichHtml(A("jav&#x61;script:alert(1)"))).toBe("<p><a>Solicitar una propuesta</a></p>");
    expect(sanitizeRichHtml(A("//malo.es"))).toBe("<p><a>Solicitar una propuesta</a></p>");
    expect(sanitizeRichHtml(`<p><a href="/x" title="di &quot;hola&quot; &amp; adiós">t</a></p>`)).toBe(`<p><a href="/x" title="di &quot;hola&quot; &amp; adiós">t</a></p>`);
    expect(sanitizeRichHtml('<p><a href="/x&quot; onclick=&quot;alert(1)">t</a></p>')).not.toMatch(/onclick="/);
  });
  it("las imágenes (src y alt) también son estables", () => {
    const h = '<p><img src="/f/a.png?w=1&amp;h=2" alt="a &amp; b"></p>';
    expect(sanitizeRichHtml(sanitizeRichHtml(h))).toBe(h);
  });
  it("un enlace ya dañado se mantiene estable (sin empeorar) y, al repararlo a mano, el valor correcto persiste sin tocar los válidos", () => {
    const damaged = A("/contacto?tipo=extension&amp;amp;amp;amp;ext=x&amp;amp;amp;amp;motivo=proposal");
    const valid = A("/contacto?a=1&amp;b=2", "Válido");
    const doc = damaged + valid;
    let s = sanitizeRichHtml(doc);
    for (let i = 0; i < 3; i++) s = sanitizeRichHtml(s);
    expect(s).toBe(doc); // ni mejora sola ni empeora: no hay descodificación recursiva
    const repaired = s.replace(damaged, A("/contacto?tipo=extension&ext=x&motivo=proposal")); // lo que escribe la persona en «Editar enlace»
    let r = sanitizeRichHtml(repaired);
    for (let i = 0; i < 3; i++) r = sanitizeRichHtml(r);
    expect(r).toBe(A("/contacto?tipo=extension&amp;ext=x&amp;motivo=proposal") + valid);
  });
});
