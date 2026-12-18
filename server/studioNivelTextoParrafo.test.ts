/**
 * Texto enriquecido · «Nivel del texto»: cambiar un bloque entre párrafo y título (y viceversa) no parte el bloque, no deja
 * encabezados vacíos, no toca listas y conserva enlaces y saltos de línea. Las transiciones se ejecutan en un Chromium real
 * (se omiten si no hay navegador en el entorno); las comprobaciones estáticas y de guardado corren siempre.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildSync } from "esbuild";
import { chromium } from "@playwright/test";
import { sanitizeRichHtml } from "./_core/htmlSanitize";

const root = path.join(__dirname, "..");
const editor = fs.readFileSync(path.join(root, "client/src/components/admin/pageBuilder/RichTextEditor.tsx"), "utf8");
const SEED = '<p>Elephant Studio<br>Calle Mayor 1<br>28001 Madrid<br>España</p><ol><li>Uno</li><li>Dos</li></ol><p><a href="/c?a=1&amp;b=2">Contacto</a> <b>final</b></p>texto suelto<div>caja</div>';

describe("nivel del texto: estructura del editor", () => {
  it("el selector y el botón Subtítulo usan el helper de bloque entero, no formatBlock con solo el cursor", () => {
    expect(editor).toContain("applyLevel(");
    expect(editor).toContain("levelBlockedBy(");
    expect(editor).not.toMatch(/exec\(\s*"formatBlock"/);
  });
  it("en una lista el selector queda desactivado y avisa", () => {
    expect(editor).toContain("disabled={inList}");
    expect(editor).toContain("En una lista el nivel no se cambia");
  });
});

describe("nivel del texto: el helper no vuelve a partir bloques (regresión sin navegador)", () => {
  const helper = fs.readFileSync(path.join(root, "client/src/lib/richTextLevel.ts"), "utf8");
  it("un bloque se convierte seleccionando su contenido ENTERO antes de formatBlock, nunca solo el cursor", () => {
    expect(helper).toMatch(/selectNodeContents\(target\.el\)[^]*formatBlock/);
  });
  it("lista, tabla y similares no se convierten", () => {
    expect(helper).toMatch(/NOT_CONVERTIBLE = \/\^\(LI\|UL\|OL\|TD/);
    expect(helper).toContain("levelBlockedBy(root, node)");
  });
});

describe("nivel del texto: lo que se guarda es HTML válido y estable", () => {
  it("encabezado con saltos de línea y enlace con & sobrevive al guardado tal cual", () => {
    const h = '<h3>Elephant Studio<br>Calle Mayor 1<br>28001 Madrid<br>España</h3><h3><a href="/c?a=1&amp;b=2">Contacto</a> <strong>final</strong></h3>';
    expect(sanitizeRichHtml(h)).toBe(h);
  });
});

// Sin navegador instalado (p. ej. CI sin Playwright) las transiciones se REPORTAN como omitidas, no como superadas
let hasBrowser = false;
try { hasBrowser = fs.existsSync(chromium.executablePath()); } catch { hasBrowser = false; }
const browserIt = it.skipIf(!hasBrowser);

let browser: import("@playwright/test").Browser | null = null;
let page: import("@playwright/test").Page | null = null;
beforeAll(async () => {
  try {
    if (!hasBrowser) return;
    browser = await chromium.launch();
    page = await browser.newPage();
    const code = buildSync({ entryPoints: [path.join(root, "client/src/lib/richTextLevel.ts")], bundle: true, format: "iife", globalName: "RL", write: false }).outputFiles[0].text;
    await page.setContent('<div id="e" contenteditable="true"></div>');
    await page.evaluate((s) => { (document.getElementById("e") as HTMLElement).innerHTML = s; }, SEED);
    await page.addScriptTag({ content: code });
  } catch {
    browser = null;
    page = null;
  }
}, 60_000);
afterAll(async () => { await browser?.close(); });

async function change(text: string, level: string) {
  return page!.evaluate(([t, l]) => {
    const e = document.getElementById("e") as HTMLElement;
    e.focus();
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = w.nextNode())) if ((n.textContent || "").includes(t)) { const r = document.createRange(); r.setStart(n, 2); r.collapse(true); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); break; }
    // @ts-expect-error global del paquete inyectado
    const ok = RL.applyLevel(e, l) as boolean;
    return { ok, html: e.innerHTML };
  }, [text, level] as [string, string]);
}

describe("nivel del texto: transiciones en navegador real", () => {
  browserIt("párrafo de varias líneas → Título 3 → Párrafo convierte el bloque entero (reproducción de la incidencia)", async () => {
    const a = await change("28001", "h3");
    expect(a.ok).toBe(true);
    expect(a.html).toContain("<h3>Elephant Studio<br>Calle Mayor 1<br>28001 Madrid<br>España</h3>");
    expect(a.html).not.toMatch(/<p>[^<]*<br><h/);
    const b = await change("28001", "p");
    expect(b.ok).toBe(true);
    expect(b.html).toContain("<p>Elephant Studio<br>Calle Mayor 1<br>28001 Madrid<br>España</p>");
    expect(b.html).not.toMatch(/<p>[^]*<p>[^]*<\/p>[^]*<\/p>/); // sin párrafos anidados
    expect(b.html).not.toMatch(/<h[1-6]>(<br>)?<\/h[1-6]>/); // sin encabezados vacíos
  });
  browserIt("la lista no se parte ni se convierte", async () => {
    const before = await page.evaluate(() => (document.getElementById("e") as HTMLElement).innerHTML);
    const r = await change("Uno", "h3");
    expect(r.ok).toBe(false);
    expect(r.html).toBe(before);
    expect(r.html).toContain("<ol><li>Uno</li><li>Dos</li></ol>");
  });
  browserIt("un enlace con & y formato interior se conserva en los dos sentidos", async () => {
    const a = await change("Contacto", "h3");
    expect(a.html).toContain('<h3><a href="/c?a=1&amp;b=2">Contacto</a> <b>final</b></h3>');
    const b = await change("Contacto", "p");
    expect(b.html).toContain('<p><a href="/c?a=1&amp;b=2">Contacto</a> <b>final</b></p>');
    expect(sanitizeRichHtml(b.html)).toContain('href="/c?a=1&amp;b=2"');
  });
  browserIt("texto suelto y div se convierten sin tocar lo contiguo; el mismo nivel no hace nada", async () => {
    const a = await change("texto suelto", "h3");
    expect(a.html).toContain("<h3>texto suelto</h3><div>caja</div>");
    const b = await change("caja", "h2");
    expect(b.html).toContain("<div><h2>caja</h2></div>");
    const c = await change("28001", "p");
    expect(c.ok).toBe(false);
  });
  browserIt("el resultado final se guarda sin cambios por el saneador (persistencia)", async () => {
    const html = await page.evaluate(() => (document.getElementById("e") as HTMLElement).innerHTML);
    expect(sanitizeRichHtml(html)).toBe(html);
  });
});
