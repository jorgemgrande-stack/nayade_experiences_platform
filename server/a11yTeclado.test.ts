/**
 * ES-034 — Auditoría de teclado de la web pública (guarda estática).
 *  1. Nada con `onClick` que no sea un control nativo (button, a, input, select, summary, label…) sin `role`, `tabIndex` y `onKeyDown`.
 *  2. Ningún `tabIndex` positivo (rompe el orden natural).
 *  3. `outline-none`/`focus:outline-none` solo si el mismo elemento declara otro indicador de foco (`focus-visible:` o `focus:ring`).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../client/src/components/site");
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx$/.test(e.name) ? [path.join(dir, e.name)] : []));

/** Abre-etiquetas JSX aproximadas: `<tag … >` (sin anidar `>` de flechas dentro de llaves). */
function openTags(src: string): Array<{ tag: string; text: string; line: number }> {
  const out: Array<{ tag: string; text: string; line: number }> = [];
  const re = /<([A-Za-z][\w.]*)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    let i = m.index + m[0].length;
    let depth = 0;
    let q = "";
    for (; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === q && src[i - 1] !== "\\") q = ""; continue; }
      if (c === '"' || c === "'" || c === "`") { q = c; continue; }
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
    }
    out.push({ tag: m[1], text: src.slice(m.index, i + 1), line: src.slice(0, m.index).split("\n").length });
  }
  return out;
}

/** Solo del editor (marco de selección del lienzo, con su propio indicador y rol de árbol) o contenedor de diálogo (el foco lo gestiona Radix). */
const EDITOR_OR_DIALOG = (t: { tag: string; text: string }) => /data-studio-block=|\{\.\.\.treeItem\}|autoFocus/.test(t.text) || t.tag === "DialogPrimitive.Content";

const NATIVE = new Set(["button", "a", "input", "select", "textarea", "summary", "label", "option", "details", "form", "video", "audio", "img", "iframe", "Link", "SmartLink", "Button", "a11y"]);

describe("ES-034 teclado en la web pública", () => {
  const all = files(ROOT).map((f) => ({ f, rel: path.relative(path.resolve(__dirname, ".."), f).replace(/\\/g, "/"), src: fs.readFileSync(f, "utf8") }));
  it("no hay controles falsos con onClick sin rol, foco y teclado", () => {
    const bad: string[] = [];
    for (const { rel, src } of all) {
      for (const t of openTags(src)) {
        if (!/^[a-z]/.test(t.tag) || NATIVE.has(t.tag) || EDITOR_OR_DIALOG(t)) continue; // solo elementos DOM no nativos (div, span, li, p…)
        if (!/\sonClick=/.test(t.text)) continue;
        const ok = /\srole=/.test(t.text) && /\stabIndex=/.test(t.text) && /\sonKeyDown=/.test(t.text);
        // Delegados de cierre/propagación: stopPropagation sin acción propia
        const onlyStop = /onClick=\{\(?e?\)?\s*=>\s*e\.stopPropagation\(\)\}/.test(t.text) || /onClick=\{\(e\) => e\.stopPropagation\(\)\}/.test(t.text);
        if (!ok && !onlyStop) bad.push(`${rel}:${t.line} <${t.tag}>`);
      }
    }
    expect(bad, `Controles con onClick que el teclado no alcanza:\n${bad.join("\n")}`).toEqual([]);
  });
  it("no hay tabIndex positivo", () => {
    const bad: string[] = [];
    for (const { rel, src } of all) src.split("\n").forEach((l, i) => { if (/tabIndex=\{?["']?[1-9]/.test(l)) bad.push(`${rel}:${i + 1}`); });
    expect(bad).toEqual([]);
  });
  it("quitar el contorno exige otro indicador de foco en el mismo elemento", () => {
    const bad: string[] = [];
    for (const { rel, src } of all) {
      for (const t of openTags(src)) {
        if (EDITOR_OR_DIALOG(t)) continue;
        if (!/(^|[\s"'`:])(focus:)?outline-none/.test(t.text) && !/focus-visible:outline-none/.test(t.text)) continue;
        if (!/focus-visible:(ring|outline|border|underline|bg|shadow)|focus:(ring|border|underline|bg|shadow)|focus-within:/.test(t.text)) bad.push(`${rel}:${t.line} <${t.tag}>`);
      }
    }
    expect(bad, `Contorno de foco quitado sin sustituto:\n${bad.join("\n")}`).toEqual([]);
  });
});
