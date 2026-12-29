/**
 * BE-15: marcas de texto (tamaño, grosor, color…) sobre un trozo de un texto enriquecido SIN tocar su estructura.
 * Función pura sobre HTML en línea (sin DOM, para que la usen el editor del inspector, el editor del lienzo y las pruebas):
 * el formato va en un `span` pegado al texto, DENTRO de cualquier enlace, negrita o cursiva que ya lo contenga, así el enlace
 * (y todos sus atributos), los saltos de línea y los formatos anteriores quedan exactamente como estaban. Solo se parte un
 * elemento cuando un `span` con estilo ya existente cruza el borde de la selección (el trozo se parte en dos con los mismos
 * atributos); un enlace jamás se parte por aplicar formato y ningún texto sale de un enlace que lo contenía.
 * Las posiciones cuentan caracteres de texto (los `<br>` no cuentan, igual que `Range.toString()`).
 */
import { styleMap } from "./titleRuns";

interface TextNode { kind: "text"; units: string[]; parent: ElNode | null }
interface ElNode { kind: "el"; tag: string; attrs: string; children: Node[]; parent: ElNode | null; void: boolean; dirty?: boolean }
type Node = TextNode | ElNode;

const VOID = new Set(["br", "img", "hr", "wbr"]);
const KNOWN_ORDER = ["color", "background-image", "font-size", "font-weight", "letter-spacing", "font-style", "text-decoration", "white-space"];

/** Texto crudo → unidades (cada entidad cuenta como un carácter; el resto, un carácter UTF-16). */
function toUnits(raw: string): string[] {
  const out: string[] = [];
  const re = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);|[\s\S]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out.push(m[0]);
  return out;
}

function parse(html: string): ElNode {
  const root: ElNode = { kind: "el", tag: "#root", attrs: "", children: [], parent: null, void: false };
  let cur = root;
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+|<)/g;
  let m: RegExpExecArray | null;
  const pushText = (raw: string) => {
    const last = cur.children[cur.children.length - 1];
    const units = toUnits(raw);
    if (last && last.kind === "text") last.units.push(...units);
    else cur.children.push({ kind: "text", units, parent: cur });
  };
  while ((m = re.exec(html))) {
    if (m[0].startsWith("<!--")) { pushText(m[0]); continue; }
    if (m[4] !== undefined) { pushText(m[4]); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      if (VOID.has(tag)) continue;
      let n: ElNode | null = cur;
      while (n && n.tag !== tag) n = n.parent;
      if (n && n.parent) cur = n.parent;
      continue;
    }
    const isVoid = VOID.has(tag) || /\/\s*$/.test(m[3]);
    const el: ElNode = { kind: "el", tag, attrs: m[3], children: [], parent: cur, void: isVoid };
    cur.children.push(el);
    if (!isVoid) cur = el;
  }
  return root;
}

function attrsOf(raw: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out.push([m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ""]);
  return out;
}
const attrText = (list: Array<[string, string]>) => list.map(([k, v]) => ` ${k}="${v.replace(/"/g, "&quot;")}"`).join("");

function serialize(n: Node): string {
  if (n.kind === "text") return n.units.join("");
  const inner = n.children.map(serialize).join("");
  if (n.tag === "#root") return inner;
  if (n.void) return `<${n.tag}${n.attrs}>`;
  return `<${n.tag}${n.attrs}>${inner}</${n.tag}>`;
}

/** Un `span` que solo lleva estilo/clase: es el único elemento al que se le funden marcas o se le quitan. */
function plainSpan(n: Node | null): n is ElNode {
  if (!n || n.kind !== "el" || n.tag !== "span") return false;
  return attrsOf(n.attrs).every(([k]) => k === "style" || k === "class");
}
const atomic = (n: Node | null): boolean => !!n && n.kind === "el" && /\sdata-token\s*=|\scontenteditable\s*=/i.test(n.attrs);

function textNodes(n: Node, out: TextNode[] = []): TextNode[] {
  if (n.kind === "text") { if (n.units.length) out.push(n); } else for (const c of n.children) textNodes(c, out);
  return out;
}

function replaceChild(parent: ElNode, old: Node, ...nodes: Node[]) {
  const i = parent.children.indexOf(old);
  parent.children.splice(i, 1, ...nodes);
  for (const x of nodes) x.parent = parent;
}

/** Parte los `span` con estilo que cruzan el punto (antes o después de `node`); el resto de elementos solo se parten dentro de ellos. */
function splitSpansAt(node: Node, after: boolean) {
  let top: ElNode | null = null;
  for (let a = node.parent; a && a.tag !== "#root"; a = a.parent) if (plainSpan(a)) top = a;
  if (!top) return;
  const all = textNodes(top);
  const i = all.indexOf(node as TextNode);
  // En el borde del span no hay nada que partir
  if (after ? i === all.length - 1 : i === 0) return;
  let cut = (node.parent as ElNode).children.indexOf(node) + (after ? 1 : 0);
  let carry: ElNode | null = null;
  for (let a = node.parent as ElNode; ; ) {
    const tail = a.children.splice(cut);
    if (carry) tail.unshift(carry);
    const right: ElNode = { kind: "el", tag: a.tag, attrs: a.attrs, children: tail, parent: a.parent, void: false };
    for (const t of tail) t.parent = right;
    if (a === top) {
      const p = a.parent as ElNode;
      p.children.splice(p.children.indexOf(a) + 1, 0, right);
      return;
    }
    carry = right;
    cut = (a.parent as ElNode).children.indexOf(a) + 1;
    a = a.parent as ElNode;
  }
}

/** Funde unas marcas (style y clases ya validados) en los atributos de un span: lo del tramo manda y lo demás se conserva. */
function mergeSpan(el: ElNode, marks: { style: string; mobile?: string }) {
  const list = attrsOf(el.attrs);
  const get = (k: string) => list.find(([n]) => n === k)?.[1] ?? "";
  const style = styleMap(get("style"));
  const add = styleMap(marks.style);
  if (add.color && !add["background-image"]) delete style["background-image"];
  Object.assign(style, add);
  if (add["background-image"] && !add.color) delete style.color;
  let classes = get("class").split(/\s+/).filter((c) => c && c !== "be-grad");
  const mob = (marks.mobile ?? "").split(/\s+/).find((c) => /^be-m-/.test(c));
  if (mob) classes = classes.filter((c) => !/^be-m-/.test(c)).concat(mob);
  if (!style["background-image"] && classes.includes("be-m-nograd")) classes = classes.filter((c) => c !== "be-m-nograd");
  if (style["background-image"]) classes.unshift("be-grad");
  setAttr(el, "style", styleOut(style));
  setAttr(el, "class", classes.join(" "));
}
const styleOut = (m: Record<string, string>) => [...KNOWN_ORDER.filter((k) => m[k]), ...Object.keys(m).filter((k) => !KNOWN_ORDER.includes(k) && m[k])].map((k) => `${k}:${m[k]}`).join(";");
function setAttr(el: ElNode, key: string, value: string) {
  const list = attrsOf(el.attrs).filter(([k]) => k !== key);
  if (value) list.push([key, value]);
  const order = (k: string) => (k === "class" ? 0 : k === "style" ? 1 : 2);
  list.sort((a, b) => order(a[0]) - order(b[0]));
  el.attrs = attrText(list);
}

/**
 * Aplica `marks` (`style` de `runStyle`, `mobile` de `runClass`) a los caracteres [start, end) del HTML, o las quita con `null`.
 * Idempotente: aplicar dos veces lo mismo da el mismo HTML, y quitar deja el texto con su estructura previa.
 */
export function applyRichMarks(html: string, start: number, end: number, marks: { style: string; mobile?: string } | null): string {
  if (!(end > start)) return html;
  const root = parse(html);
  // 1) partir los trozos de texto en los bordes de la selección
  let pos = 0;
  const pieces: TextNode[] = [];
  for (const t of textNodes(root)) {
    const ns = pos;
    const ne = pos + t.units.length;
    pos = ne;
    const s = Math.max(start, ns);
    const e = Math.min(end, ne);
    if (s >= e) continue;
    const parent = t.parent as ElNode;
    const before = t.units.slice(0, s - ns);
    const mid = t.units.slice(s - ns, e - ns);
    const after = t.units.slice(e - ns);
    const nodes: TextNode[] = [];
    if (before.length) nodes.push({ kind: "text", units: before, parent });
    const midNode: TextNode = { kind: "text", units: mid, parent };
    nodes.push(midNode);
    if (after.length) nodes.push({ kind: "text", units: after, parent });
    replaceChild(parent, t, ...nodes);
    pieces.push(midNode);
  }
  const live = pieces.filter((p) => { for (let a: ElNode | null = p.parent; a; a = a.parent) if (atomic(a)) return false; return true; });
  if (!live.length) return html;
  // 2) los span con estilo que cruzan un borde se parten en dos (mismos atributos)
  splitSpansAt(live[0], false);
  splitSpansAt(live[live.length - 1], true);
  const covered = (el: ElNode) => textNodes(el).every((t) => live.indexOf(t) >= 0);
  // 3) quitar o aplicar
  if (!marks) {
    const done: ElNode[] = [];
    for (const p of live) {
      for (let a: ElNode | null = p.parent; a && a.tag !== "#root"; a = a.parent) {
        if (!plainSpan(a) || done.indexOf(a) >= 0 || !covered(a)) continue;
        done.push(a);
      }
    }
    for (const sp of done) {
      if (!attrsOf(sp.attrs).some(([k]) => k !== "style" && k !== "class")) replaceChild(sp.parent as ElNode, sp, ...sp.children);
    }
    return serialize(root);
  }
  const merged: ElNode[] = [];
  let lastWrap: ElNode | null = null;
  for (const p of live) {
    let target: ElNode | null = null;
    for (let a: ElNode | null = p.parent; a && a.tag !== "#root"; a = a.parent) if (plainSpan(a) && covered(a)) { target = a; break; }
    if (target) {
      if (merged.indexOf(target) < 0) { merged.push(target); mergeSpan(target, marks); }
      continue;
    }
    const parent = p.parent as ElNode;
    const prev = parent.children[parent.children.indexOf(p) - 1];
    if (lastWrap && prev === lastWrap) { lastWrap.children.push(p); parent.children.splice(parent.children.indexOf(p), 1); p.parent = lastWrap; continue; }
    const wrap: ElNode = { kind: "el", tag: "span", attrs: "", children: [p], parent, void: false };
    mergeSpan(wrap, marks);
    replaceChild(parent, p, wrap);
    p.parent = wrap;
    lastWrap = wrap;
  }
  return serialize(root);
}
