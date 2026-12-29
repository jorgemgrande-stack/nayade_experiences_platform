/**
 * BE-15: puente entre la selección del navegador y la función pura `applyRichMarks` (shared/studio/richRuns.ts).
 * Lo usan los dos editores de texto enriquecido (inspector y lienzo) para dar formato a un trozo sin sacarlo de su enlace.
 */
import { applyRichMarks } from "@shared/studio/richRuns";

/** Posición de la selección como número de caracteres de texto desde el inicio del editor (los saltos de línea no cuentan). */
export function selectionOffsets(root: HTMLElement, range: Range): { start: number; end: number } {
  const pre = root.ownerDocument.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  return { start, end: start + range.toString().length };
}

/** Vuelve a seleccionar [start, end) caracteres del editor (tras reescribir su contenido). */
export function selectOffsets(root: HTMLElement, start: number, end: number) {
  const doc = root.ownerDocument;
  const sel = doc.getSelection();
  if (!sel) return;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let pos = 0;
  let s: [Node, number] | null = null;
  let e: [Node, number] | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = (n.nodeValue ?? "").length;
    if (!s && start < pos + len) s = [n, start - pos];
    if (!e && end <= pos + len) { e = [n, end - pos]; break; }
    pos += len;
  }
  if (!s || !e) return;
  const r = doc.createRange();
  r.setStart(s[0], s[1]);
  r.setEnd(e[0], e[1]);
  sel.removeAllRanges();
  sel.addRange(r);
}

/**
 * Da (o quita, con `marks` nulo) formato al trozo seleccionado. Se reescribe el contenido con `insertHTML` para que Ctrl+Z lo
 * deshaga entero, y la selección vuelve a quedar sobre el mismo texto (dentro de su enlace). Devuelve false si no había cambio.
 */
export function applyMarksToSelection(root: HTMLElement, range: Range, marks: { style: string; mobile?: string } | null): boolean {
  const { start, end } = selectionOffsets(root, range);
  const before = root.innerHTML;
  const next = applyRichMarks(before, start, end, marks);
  if (next === before) return false;
  root.focus();
  root.ownerDocument.execCommand("selectAll", false);
  root.ownerDocument.execCommand("insertHTML", false, next);
  selectOffsets(root, start, end);
  return true;
}
