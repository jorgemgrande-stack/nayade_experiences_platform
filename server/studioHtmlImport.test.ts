import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importHtml } from "../shared/studio/htmlImport";
import { hiddenEverywhere } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

const SAMPLE = readFileSync(new URL("fixtures/importar-html-servicios.html", import.meta.url), "utf8");
const types = (r: ReturnType<typeof importHtml>) => r.blocks.map((b) => b.type);

describe("importar HTML a bloques de Studio", () => {
  it("documento completo: elige <main>, descarta cabecera y pie y resume qué hizo", () => {
    const r = importHtml(SAMPLE, { baseUrl: "https://ejemplo.test/" });
    expect(r.fullDocument).toBe(true);
    expect(r.main.source).toBe("<main>");
    expect(r.main.discarded).toEqual(expect.arrayContaining(["header", "nav", "footer"]));
    expect(r.title).toBe("Servicios | Empresa Ejemplo");
    expect(types(r)).toEqual(expect.arrayContaining(["heading", "text", "section", "html", "form", "video"]));
  });
  it("titular, subtítulo y ancla compatible renombrada con aviso", () => {
    const r = importHtml(SAMPLE);
    const h = r.blocks.find((b) => b.type === "heading")!;
    expect(h.type === "heading" && h.data.title).toBe("Energía solar para tu hogar");
    expect(h.type === "heading" && h.data.subtitle).toContain("llave en mano");
    expect(h.style?.anchor).toBe("servicios-home");
    expect(r.items.some((i) => i.message.includes("Ancla renombrada"))).toBe(true);
  });
  it("dos columnas con texto, imagen y botón; la imagen externa y la relativa quedan señaladas", () => {
    const r = importHtml(SAMPLE);
    const s = r.blocks.find((b) => b.type === "section")!;
    expect(s.type === "section" && s.data.layout).toBe("1-1");
    const inner = s.type === "section" ? s.data.columns.flatMap((c) => c.blocks.map((b) => b.type)) : [];
    expect(inner).toEqual(expect.arrayContaining(["heading", "text", "image", "button"]));
    expect(r.items.some((i) => i.level === "review" && /fuera de Studio/.test(i.message))).toBe(true);
    expect(r.items.some((i) => i.level === "review" && /relativo/.test(i.message))).toBe(true);
  });
  it("tabla → Código HTML con aviso explícito; formulario → bloque Formulario marcado como NO operativo", () => {
    const r = importHtml(SAMPLE);
    expect(r.items.some((i) => /bloque de tabla/.test(i.message))).toBe(true);
    const f = r.blocks.find((b) => b.type === "form")!;
    expect(f.type === "form" && f.data.fields.map((x) => x.kind)).toEqual(["text", "email", "textarea"]);
    expect(f.type === "form" && f.data.submitLabel).toBe("Enviar solicitud");
    expect(r.items.some((i) => i.level === "replace" && /NO está operativo/.test(i.message))).toBe(true);
  });
  it("iframes desconocidos, carruseles y data: se señalan sin romper nada; scripts y estilos se ignoran", () => {
    const r = importHtml(SAMPLE);
    expect(r.items.filter((i) => i.level === "replace").map((i) => i.message).join("|")).toMatch(/Incrustación externa.*\|.*Carrusel.*\|?.*data:/s);
    expect(r.items.some((i) => i.at === null && /script/.test(i.message))).toBe(true);
    expect(JSON.stringify(r.blocks)).not.toContain("alert(1)");
  });
  it("con URL base, los enlaces relativos se completan", () => {
    const r = importHtml(SAMPLE, { baseUrl: "https://ejemplo.test/" });
    expect(JSON.stringify(r.blocks)).toContain("https://ejemplo.test/contacto");
    expect(r.items.some((i) => /relativo/.test(i.message))).toBe(false);
  });
  it("los bloques resultantes pasan la validación del servidor", () => {
    expect(() => normalizeBlocks(importHtml(SAMPLE, { baseUrl: "https://ejemplo.test/" }).blocks)).not.toThrow();
  });
  it("fragmento: no descarta nada; vacío no revienta; javascript: se retira", () => {
    const r = importHtml('<h2>Hola</h2><p><a href="javascript:alert(1)">x</a></p>', { mode: "section" });
    expect(r.fullDocument).toBe(false);
    expect(JSON.stringify(r.blocks)).not.toContain("javascript");
    expect(importHtml("").blocks).toEqual([]);
  });
  it("lo que no se importa lleva su posición («antes del bloque N») para añadirlo a mano", () => {
    const r = importHtml("<h2>Uno</h2><iframe src=\"https://widgets.ejemplo.test/x\"></iframe><h2>Dos</h2>", { mode: "section" });
    const it = r.items.find((i) => i.level === "replace")!;
    expect(it.before).toBe(true);
    expect(it.at).toBe(1);
  });
  it("composición ambigua (5 elementos en rejilla): contenido en orden y aviso de composición pendiente", () => {
    const html = "<div class=\"grid\">" + [1, 2, 3, 4, 5].map((n) => "<div><h3>Item " + n + "</h3></div>").join("") + "</div>";
    const r = importHtml(html, { mode: "section" });
    expect(r.blocks.map((b) => b.type)).toEqual(["heading", "heading", "heading", "heading", "heading"]);
    expect(r.items.some((i) => /Composición ambigua/.test(i.message))).toBe(true);
  });
  it("documento sin <main>: usa el body sin cabecera, navegación ni pie", () => {
    const r = importHtml("<html><body><header>H</header><nav>N</nav><h1>Hola</h1><footer>F</footer></body></html>");
    expect(r.main.source).toMatch(/body/);
    expect(r.blocks.map((b) => b.type)).toEqual(["heading"]);
  });
  it("no ejecuta ni carga nada: los manejadores y los scripts no llegan a los bloques", () => {
    const r = importHtml("<p onclick=\"x()\">Hola <img src=\"x\" onerror=\"y()\"></p><script>fetch(\"https://evil.test\")</script>", { mode: "section" });
    expect(JSON.stringify(r.blocks)).not.toMatch(/onclick|onerror|evil\.test|fetch/);
  });
  it("un formulario importado queda oculto en todos los dispositivos (no admite envíos) y sobrevive a la validación", () => {
    const r = importHtml(SAMPLE, { baseUrl: "https://ejemplo.test/" });
    const f = r.blocks.find((b) => b.type === "form")!;
    expect(hiddenEverywhere(f.style)).toBe(true);
    const back = normalizeBlocks([f])[0];
    expect(hiddenEverywhere(back.style)).toBe(true);
    expect(hiddenEverywhere({ hideOn: ["mobile"] })).toBe(false);
    expect(hiddenEverywhere(undefined)).toBe(false);
  });
});

describe("título propuesto para la página importada", () => {
  const doc = (head: string, body = "<main><section><h1>Tu negocio, <span>organizado</span></h1><p>x</p></section></main>") => `<html><head>${head}</head><body>${body}</body></html>`;
  it("un <title> con forma de nombre de fichero no se usa: gana el primer <h1>", () => {
    expect(importHtml(doc("<title>prueba-gratuita</title>"), {}).title).toBe("Tu negocio, organizado");
  });
  it("un <title> real se respeta", () => {
    expect(importHtml(doc("<title>Prueba gratuita | Big Elephant</title>"), {}).title).toBe("Prueba gratuita | Big Elephant");
  });
  it("el campo explícito <meta name=\"page-title\"> manda sobre todo lo demás", () => {
    expect(importHtml(doc('<title>prueba-gratuita</title><meta name="page-title" content="Empieza gratis">'), {}).title).toBe("Empieza gratis");
  });
  it("sin <title> ni <h1> usa el primer titular", () => {
    expect(importHtml(doc("", "<main><h2>Solo un titular</h2></main>"), {}).title).toBe("Solo un titular");
  });
});
