/**
 * BE-05: formato parcial dentro de titulares y textos. Caso de aceptación: «Tu negocio, más fácil. Todo en un mismo lugar.»
 * con el degradado violeta→rosa solo en «más fácil.», dentro de UN único H1, y que sobreviva a guardar / reabrir / publicar.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cleanRunStyle, sanitizeRichHtml } from "./_core/htmlSanitize";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { HeadingBlock, HeroTitle } from "../client/src/components/site/PageBlocksView";
import { patchBlock } from "../shared/studio/agentOps";
import { gradientCss, runClass, runStyle } from "../shared/studio/runMarks";
import { readFileSync } from "node:fs";
import { applyTitleMarks, inlineTitleHtml, setTitleField, titleRunsText } from "../shared/studio/titleRuns";
import { createBlock, readBlockText, writeBlockText, type PageBlock } from "../shared/pageBlocks";

const TITLE = "Tu negocio, más fácil. Todo en un mismo lugar.";
const marks = { gradient: { stops: ["#7C3AED", "#EC4899"], angle: 90 } };
const FRAG = `<span class="${runClass(marks)}" style="${runStyle(marks)}">más fácil.</span>`;
const RICH = `Tu negocio, ${FRAG} Todo en un mismo lugar.`;

const view = (b: PageBlock): string => renderToStaticMarkup(createElement(HeadingBlock, { b: b as never }));
const heading = (data: Record<string, unknown> = {}): PageBlock => normalizeBlocks([{ id: "h1", type: "heading", data: { title: "x", level: "h1", align: "left", titleRich: RICH, ...data } }])[0];

describe("BE-05 marcas del fragmento", () => {
  it("el degradado lleva color de respaldo y los límites del servidor", () => {
    expect(runStyle(marks)).toBe("color:#7c3aed;background-image:linear-gradient(90deg,#7c3aed,#ec4899)");
    expect(runClass(marks)).toBe("be-grad");
    expect(gradientCss({ stops: ["#fff"], angle: 0 })).toBe("");
    expect(runStyle({ weight: 450, italic: true, underline: true, strike: true, token: "primary" })).toBe("color:var(--primary);font-weight:450;font-style:italic;text-decoration:underline line-through");
    expect(runClass({ mobile: "nograd" })).toBe("be-m-nograd");
  });
  it("el servidor acepta lo del editor y descarta todo lo demás (url(), expresiones, funciones, colores no permitidos)", () => {
    expect(cleanRunStyle(runStyle(marks))).toBe(runStyle(marks));
    expect(cleanRunStyle("background-image:url(https://x.test/a.png)")).toBe("");
    expect(cleanRunStyle("background-image:linear-gradient(90deg,url(x),#fff)")).toBe("");
    expect(cleanRunStyle("background-image:linear-gradient(90deg,red,blue)")).toBe("");
    expect(cleanRunStyle("background-image:linear-gradient(90deg,#fff,#000,#111,#222)")).toBe("");
    expect(cleanRunStyle("color:var(--evil)")).toBe("");
    expect(cleanRunStyle("color:var(--primary);font-weight:550")).toBe("color:var(--primary);font-weight:550");
    expect(cleanRunStyle("background-image:linear-gradient(450deg,#abc,#def)")).toBe("color:#aabbcc;background-image:linear-gradient(90deg,#aabbcc,#ddeeff)");
  });
  it("la clase del degradado va si y solo si hay degradado; no se puede forzar", () => {
    expect(sanitizeRichHtml('<span class="be-grad" style="color:#f00">a</span>')).toBe('<span style="color:#ff0000">a</span>');
    expect(sanitizeRichHtml('<span style="background-image:linear-gradient(0deg,#000000,#ffffff)">a</span>')).toBe('<span class="be-grad" style="color:#000000;background-image:linear-gradient(0deg,#000000,#ffffff)">a</span>');
    expect(sanitizeRichHtml('<span class="x" onclick="a()" style="position:fixed">a</span>')).toBe('<span class="x">a</span>');
    const once = sanitizeRichHtml(FRAG);
    expect(sanitizeRichHtml(once)).toBe(once);
  });
});

describe("BE-05 caso de aceptación del titular", () => {
  it("guarda el fragmento, deja el resto sin estilo y title queda como texto plano", () => {
    const b = heading();
    const d = b.data as { title: string; titleRich: string };
    expect(d.title).toBe(TITLE);
    expect(d.titleRich).toContain('<span class="be-grad" style="color:#7c3aed;background-image:linear-gradient(90deg,#7c3aed,#ec4899)">más fácil.</span>');
    expect(d.titleRich.startsWith("Tu negocio, <span")).toBe(true);
    expect(d.titleRich.endsWith("</span> Todo en un mismo lugar.")).toBe(true);
    expect((d.titleRich.match(/<span/g) ?? []).length).toBe(1);
  });
  it("ida y vuelta por normalizeBlocks / blockToRowData / rowToBlock", () => {
    const b = heading();
    const back = rowToBlock({ ...blockToRowData(b), type: b.type }) as PageBlock;
    expect(normalizeBlocks([back])[0]).toEqual(b);
    expect((back.data as { titleRich: string }).titleRich).toBe((b.data as { titleRich: string }).titleRich);
  });
  it("el render publicado tiene UN solo H1 con el fragmento en un span y respeta el texto de alrededor", () => {
    const html = view(heading());
    expect((html.match(/<h[1-6]\b/g) ?? []).length).toBe(1);
    expect(html).toMatch(/<h1\b[^>]*>Tu negocio, <span class="be-grad" style="color:#7c3aed;background-image:linear-gradient\(90deg,#7c3aed,#ec4899\)">más fácil\.<\/span> Todo en un mismo lugar\.<\/h1>/);
  });
  it("el mismo titular en la cabecera (hero) también es un único encabezado", () => {
    const hero = normalizeBlocks([{ id: "c1", type: "hero", data: { title: "x", titleRich: RICH } }])[0];
    expect((hero.data as { title: string }).title).toBe(TITLE);
    const html = renderToStaticMarkup(createElement(HeroTitle, { d: hero.data as never, first: true, className: "t" }));
    expect((html.match(/<h1\b/g) ?? []).length).toBe(1);
    expect(html).toContain("más fácil.</span> Todo en un mismo lugar.</h1>");
  });
  it("el resumen en HTML usa el texto plano (un solo encabezado, sin estilos)", () => {
    expect(blocksToHtml([heading()])).toContain(`<h1>${TITLE}</h1>`);
  });
});

describe("BE-05 saneado y compatibilidad", () => {
  it("fragmentos intermedios, iniciales, finales y varios; los bloques ajenos se convierten en saltos", () => {
    const d = heading({ titleRich: '<span style="font-weight:450">Tu</span> negocio <span style="color:#f00">más</span> fácil <u>aquí</u>' }).data as { titleRich: string; title: string };
    expect(d.titleRich).toBe('<span style="font-weight:450">Tu</span> negocio <span style="color:#ff0000">más</span> fácil <u>aquí</u>');
    expect(d.title).toBe("Tu negocio más fácil aquí");
    expect(inlineTitleHtml("<p>uno</p><p>dos</p>")).toBe("uno<br>dos");
  });
  it("un titular pegado con h2, scripts, enlaces o manejadores se sanea y nunca crea otro encabezado", () => {
    const d = heading({ titleRich: '<h2 onclick="x()">Hola <a href="javascript:alert(1)">mundo</a><script>alert(1)</script><img src=x onerror=alert(1)></h2>' }).data as { titleRich?: string; title: string };
    expect(d.titleRich).toBeUndefined();
    expect(d.title).toBe("Hola mundo");
  });
  it("sin formato parcial nada cambia: sin titleRich el bloque y el HTML son los de siempre", () => {
    const plain = normalizeBlocks([{ id: "p1", type: "heading", data: { title: "Hola", level: "h2", align: "left" } }])[0];
    expect("titleRich" in plain.data).toBe(false);
    expect(heading({ titleRich: "solo texto" }).data).not.toHaveProperty("titleRich");
    const html = view(plain);
    expect(html).not.toContain("be-grad");
    expect(html).toContain(">Hola</h2>");
  });
  it("la frase resaltada de siempre sigue idéntica", () => {
    const html = view(normalizeBlocks([{ id: "q1", type: "heading", data: { title: "Gestiona", level: "h2", align: "left", titleHighlight: "sin esfuerzo", highlightColor: "#C2410C", titleBreak: "line" } }])[0]);
    expect(html).toContain("sin esfuerzo");
    expect((html.match(/<h2\b/g) ?? []).length).toBe(1);
  });
  it("texto de la web (bloque Texto): el mismo degradado en un párrafo viaja por el mismo saneado", () => {
    const t = normalizeBlocks([{ id: "t1", type: "text", data: { title: "", html: `<p>Hola ${FRAG}</p>`, align: "left" } }])[0];
    expect((t.data as { html: string }).html).toContain('class="be-grad"');
  });
});

describe("BE-05 paridad con el agente", () => {
  it("el agente escribe y lee los mismos fragmentos con `datos.titleRich`, saneados por el mismo normalizador", () => {
    const base = normalizeBlocks([createBlock("heading", { title: "Hola", level: "h1" })])[0];
    const patched = normalizeBlocks([patchBlock(base, { datos: { titleRich: `Hola <span style="color:#f00;position:fixed">mundo</span>` } })])[0];
    expect(patched.data).toMatchObject({ title: "Hola mundo", titleRich: 'Hola <span style="color:#ff0000">mundo</span>' });
  });
  it("si el agente cambia solo `title`, el formato anterior se descarta (no queda un titular distinto del texto)", () => {
    const withRich = heading();
    const patched = normalizeBlocks([patchBlock(withRich, { datos: { title: "Otro titular" } })])[0];
    expect(patched.data).toMatchObject({ title: "Otro titular" });
    expect(patched.data).not.toHaveProperty("titleRich");
    expect(titleRunsText(RICH)).toBe(TITLE);
  });
});

describe("BE-05 color sobre degradado y degradado sobre color (sin anidar)", () => {
  const GRAD = `Tu negocio, ${FRAG} Todo en un mismo lugar.`;
  const style = (m: Parameters<typeof runStyle>[0]) => ({ style: runStyle(m), mobile: runClass(m) });

  it("un color sólido sobre un tramo interior del degradado parte el fragmento: el color se ve y el resto sigue con degradado", () => {
    // «más fácil.» empieza en el carácter 12; «fácil» = 16..21
    const out = applyTitleMarks(GRAD, 16, 21, style({ color: "#00aa00" }));
    expect(out).toContain('<span class="be-grad" style="color:#7c3aed;background-image:linear-gradient(90deg,#7c3aed,#ec4899)">más </span>');
    expect(out).toContain('<span style="color:#00aa00">fácil</span>');
    expect(out).toContain('<span class="be-grad" style="color:#7c3aed;background-image:linear-gradient(90deg,#7c3aed,#ec4899)">.</span>');
    expect(out).not.toMatch(/<span[^>]*><span/); // sin anidar
    expect(titleRunsText(out)).toBe(TITLE);
    // el servidor lo acepta tal cual y el tramo con color no lleva be-grad
    const d = heading({ titleRich: out }).data as { titleRich: string };
    expect(d.titleRich).toBe(out);
    expect(d.titleRich).not.toMatch(/be-grad[^>]*color:#00aa00/);
  });
  it("un degradado sobre un tramo con color lo sustituye (y el color de respaldo es el del degradado)", () => {
    const colored = applyTitleMarks("Hola mundo", 5, 10, style({ color: "#ff0000", weight: 650 }));
    expect(colored).toBe('Hola <span style="color:#ff0000;font-weight:650">mundo</span>');
    const out = applyTitleMarks(colored, 7, 10, style(marks));
    expect(out).toBe('Hola <span style="color:#ff0000;font-weight:650">mu</span><span class="be-grad" style="color:#7c3aed;background-image:linear-gradient(90deg,#7c3aed,#ec4899);font-weight:650">ndo</span>');
  });
  it("quitar las marcas de un tramo, varios fragmentos y ajustes de móvil", () => {
    expect(applyTitleMarks(GRAD, 0, 100, null)).toBe(TITLE);
    const m = applyTitleMarks("Uno dos", 4, 7, style({ ...marks, mobile: "nograd" }));
    expect(m).toContain('class="be-grad be-m-nograd"');
    // al poner color sólido sobre ese tramo, el ajuste de móvil ya no tiene sentido
    expect(applyTitleMarks(m, 4, 7, style({ color: "#111111" }))).toBe('Uno <span style="color:#111111">dos</span>');
  });
  it("conserva saltos de línea, entidades y negrita/cursiva", () => {
    const out = applyTitleMarks("A &amp; B<br><strong>C</strong>", 0, 1, style({ color: "#123456" }));
    expect(out).toBe('<span style="color:#123456">A</span> &amp; B<br><strong>C</strong>');
  });
});

describe("BE-05 título y titular con fragmentos siempre de acuerdo (edición en lienzo e inspector)", () => {
  it("escribir sobre el titular con formato actualiza el texto plano; escribir el texto plano descarta el formato", () => {
    const d = heading().data as Record<string, unknown>;
    const edited = setTitleField(d, "titleRich", `Nuevo <span style="color:#ff0000">rojo</span>`);
    expect(edited).toMatchObject({ title: "Nuevo rojo", titleRich: 'Nuevo <span style="color:#ff0000">rojo</span>' });
    const plain = setTitleField(d, "title", "Otro");
    expect(plain.title).toBe("Otro");
    expect("titleRich" in plain).toBe(false);
  });
  it("writeBlockText (el lienzo) usa la misma regla", () => {
    const d = heading().data;
    const w = writeBlockText(d, "titleRich", `x <u>y</u>`) as unknown as Record<string, unknown>;
    expect(w).toMatchObject({ title: "x y", titleRich: "x <u>y</u>" });
    expect(readBlockText(w, "titleRich")).toBe("x <u>y</u>");
  });
  it("el lienzo edita el propio encabezado (contenteditable, Intro = salto, pegar = texto plano)", () => {
    const src = readFileSync(new URL("../client/src/components/site/PageBlocksView.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/function EditableRichTitle/);
    expect(src).toMatch(/insertLineBreak/);
    expect(src).toMatch(/getData\("text\/plain"\)/);
  });
});
