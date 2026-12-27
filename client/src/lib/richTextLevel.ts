/**
 * Nivel del texto (párrafo, título 2, 3 o 4) del Texto enriquecido, calculado sobre el DOM del editor.
 *
 * El nivel se aplica al BLOQUE donde está el cursor, entero y sin partirlo: `execCommand("formatBlock")` trabaja por líneas
 * (las separadas por `<br>`), y en un párrafo de varias líneas deja un título dentro del párrafo (`<p>…<br><h3>…</h3>…</p>`),
 * HTML inválido que el navegador recompone al releerlo (párrafos vacíos, líneas sueltas, lista partida). Aquí se sustituye el
 * bloque completo por otro de la etiqueta pedida, conservando todo el contenido interior (texto, enlaces, formato, saltos de línea).
 */

export const TEXT_LEVELS = ["p", "h2", "h3", "h4"] as const;
export type TextLevel = (typeof TEXT_LEVELS)[number];

const SIMPLE = /^(P|H[1-6])$/;
const BLOCKISH = /^(P|H[1-6]|DIV|UL|OL|LI|TABLE|THEAD|TBODY|TR|TD|TH|BLOCKQUOTE|HR|FIGURE|FIGCAPTION|SECTION|ARTICLE|PRE)$/;
const NOT_CONVERTIBLE = /^(LI|UL|OL|TD|TH|TR|TBODY|THEAD|TABLE|FIGURE|FIGCAPTION|HR|PRE)$/;

export interface LevelTarget {
  /** Rango que cubre el bloque (o la tira de texto suelto) entero */
  range: Range;
  /** HTML interior que se conserva */
  inner: string;
  /** Etiqueta actual: p, h1…h6, «div» o «text» (texto suelto sin bloque) */
  current: string;
  /** Bloque del cursor (null si es una tira de texto suelto) */
  el: HTMLElement | null;
}

const isBlock = (n: Node): n is HTMLElement => n.nodeType === 1 && BLOCKISH.test((n as HTMLElement).tagName);

/** ¿El cursor está en algo que no se puede convertir sin partirlo (lista, tabla…)? */
export function levelBlockedBy(root: HTMLElement, node: Node | null): string | null {
  for (let n: Node | null = node; n && n !== root; n = n.parentNode) {
    if (n.nodeType === 1 && NOT_CONVERTIBLE.test((n as HTMLElement).tagName)) return (n as HTMLElement).tagName.toLowerCase();
  }
  return null;
}

/** Bloque (o tira de texto suelto) al que pertenece el cursor. `null` si no se puede convertir con seguridad. */
export function levelTarget(root: HTMLElement, node: Node | null): LevelTarget | null {
  if (!node || !root.contains(node) || levelBlockedBy(root, node)) return null;
  // Bloque más cercano: p, h1…h6 o div sin bloques dentro
  for (let n: Node | null = node; n && n !== root; n = n.parentNode) {
    if (n.nodeType !== 1) continue;
    const el = n as HTMLElement;
    if (SIMPLE.test(el.tagName) || (el.tagName === "DIV" && !Array.from(el.children).some(isBlock))) {
      const range = document.createRange();
      range.selectNode(el);
      return { range, inner: el.innerHTML, current: el.tagName.toLowerCase(), el };
    }
  }
  // Texto suelto: la tira contigua de contenido en línea dentro del contenedor (el editor o un div/blockquote)
  let top: Node = node;
  while (top.parentNode && top.parentNode !== root) top = top.parentNode;
  const container = top.parentNode as HTMLElement | null;
  if (!container || container !== root) return null;
  if (isBlock(top)) return null;
  let first: Node = top;
  let last: Node = top;
  while (first.previousSibling && !isBlock(first.previousSibling)) first = first.previousSibling;
  while (last.nextSibling && !isBlock(last.nextSibling)) last = last.nextSibling;
  const range = document.createRange();
  range.setStartBefore(first);
  range.setEndAfter(last);
  const tmp = document.createElement("div");
  tmp.appendChild(range.cloneContents());
  return { range, inner: tmp.innerHTML, current: "text", el: null };
}

/** HTML del bloque con el nivel pedido (el contenido interior no se toca). */
export function levelHtml(target: LevelTarget, level: TextLevel): string {
  const inner = target.inner.trim() === "" ? "<br>" : target.inner;
  return `<${level} data-nivel-nuevo="1">${inner}</${level}>`;
}

/**
 * Aplica el nivel al bloque del cursor con `insertHTML` (conserva el historial de deshacer del navegador). Devuelve `false`
 * si el cursor está en algo que no se convierte (lista, tabla…) o el bloque ya tiene ese nivel.
 */
export function applyLevel(root: HTMLElement, level: TextLevel): boolean {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const target = levelTarget(root, sel.anchorNode);
  if (!target || target.current === level) return false;
  sel.removeAllRanges();
  if (target.el && target.el.tagName !== "DIV") {
    // Con el contenido ENTERO del bloque seleccionado, formatBlock lo convierte sin partirlo (con solo el cursor actúa por líneas)
    const all = document.createRange();
    all.selectNodeContents(target.el);
    sel.addRange(all);
    document.execCommand("formatBlock", false, `<${level}>`);
    sel.collapseToEnd();
    return true;
  }
  sel.addRange(target.range);
  document.execCommand("insertHTML", false, levelHtml(target, level));
  // El cursor queda dentro del bloque nuevo (si no, el selector pasaría a mostrar el siguiente)
  const made = root.querySelector<HTMLElement>("[data-nivel-nuevo]");
  if (made) {
    made.removeAttribute("data-nivel-nuevo");
    const r = document.createRange();
    r.selectNodeContents(made);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  return true;
}
