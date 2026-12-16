/**
 * Bloque «Código HTML» de Elephant Studio: saneado de contenido estático con informe de lo que se retira.
 *
 * Se usa en el servidor (lo que se guarda) y en el lienzo (lo que se ve), así que la representación es siempre la
 * misma. Solo admite contenido estático: títulos, párrafos, listas, tablas, enlaces e imágenes. NO admite JavaScript,
 * estilos (ni `style` ni `<style>`), iframes, formularios ni manejadores de eventos. Las direcciones de enlaces e
 * imágenes solo pueden ser https, http, mailto, tel, anclas o rutas de la propia web.
 */

import { sanitizeCss, sanitizeDeclarations } from "./htmlCss";

export const HTML_BLOCK_MAX = 100_000;
const MAX_REMOVED = 12;

const ALLOWED = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li", "dl", "dt", "dd",
  "strong", "em", "b", "i", "u", "s", "small", "sup", "sub", "mark", "code", "pre", "blockquote",
  "a", "img", "div", "span", "section", "article", "figure", "figcaption",
  "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "td", "th",
]);
const VOID = new Set(["br", "hr", "img", "col"]);
/** Etiquetas cuyo contenido interior también se retira (no es texto visible) */
const DROP_WITH_CONTENT = ["script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math", "textarea", "select", "button", "form", "frameset", "applet", "audio", "video", "canvas"];
const DROP_RE = new RegExp(`<(${DROP_WITH_CONTENT.join("|")})\\b[\\s\\S]*?<\\/\\1\\s*>`, "gi");
const DROP_OPEN_RE = new RegExp(`<\\/?(${DROP_WITH_CONTENT.join("|")}|input|link|meta|base)\\b[^>]*>`, "gi");

const LABELS: Record<string, string> = {
  script: "JavaScript (script)", style: "estilos (style)", iframe: "iframes", object: "objetos incrustados", embed: "objetos incrustados",
  noscript: "noscript", template: "plantillas", svg: "SVG en línea", math: "MathML", form: "formularios HTML", input: "campos de formulario",
  textarea: "campos de formulario", select: "campos de formulario", button: "botones de formulario", link: "enlaces de recursos (link)",
  meta: "metaetiquetas", base: "etiqueta base", frameset: "marcos", applet: "applets", audio: "audio", video: "vídeo", canvas: "canvas",
};

export type HtmlBlockResult = { html: string; removed: string[] };

function safeUrl(v: string, allowMailTel: boolean): string | null {
  const s = v.trim().replace(/[\u0000-\u001f\s]+/g, "");
  if (!s) return null;
  if (s.startsWith("/") && !s.startsWith("//")) return v.trim();
  if (s.startsWith("#")) return v.trim();
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (!m) return s.startsWith("//") ? null : v.trim();
  const p = m[1].toLowerCase();
  if (p === "http" || p === "https") return v.trim();
  if (allowMailTel && (p === "mailto" || p === "tel")) return v.trim();
  return null;
}

const attrEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Atributos sin comillas sobrantes; `note` recoge lo que se descarta */
function cleanAttrs(tag: string, raw: string, note: (k: string) => void): string {
  const out: string[] = [];
  const re = /([^\s"'<>\/=]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  let blank = false;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    if (tag === "a" && name === "href") {
      const u = safeUrl(val, true);
      if (u) out.push(`href="${attrEsc(u)}"`);
      else note("enlaces con direcciones no permitidas (javascript:, data:…)");
    } else if (tag === "a" && name === "title") out.push(`title="${attrEsc(val.slice(0, 200))}"`);
    else if (tag === "a" && name === "target") {
      if (val === "_blank") blank = true;
    } else if (tag === "a" && name === "rel") {
      // Se regenera siempre con target="_blank"; aceptarlo aquí mantiene idempotente lo ya saneado
    } else if (tag === "img" && name === "src") {
      const u = safeUrl(val, false);
      if (u) out.push(`src="${attrEsc(u)}"`);
      else note("imágenes con direcciones no permitidas");
    } else if (tag === "img" && name === "alt") out.push(`alt="${attrEsc(val.slice(0, 200))}"`);
    else if (tag === "img" && (name === "width" || name === "height") && /^\d{1,4}$/.test(val)) out.push(`${name}="${val}"`);
    else if ((tag === "td" || tag === "th") && (name === "colspan" || name === "rowspan") && /^\d{1,2}$/.test(val) && Number(val) >= 1) out.push(`${name}="${val}"`);
    else if (tag === "th" && name === "scope" && /^(row|col|rowgroup|colgroup)$/.test(val)) out.push(`scope="${val}"`);
    else if (name.startsWith("on")) note("manejadores de eventos (onclick…)");
    else if (name === "style") {
      // Estilos en línea: solo declaraciones seguras (sin recursos, sin posición fija); afectan solo a este elemento
      const d = sanitizeDeclarations(val, note);
      if (d) out.push(`style="${attrEsc(d)}"`);
    } else if (name === "class") {
      if (/^[\w -]{1,120}$/.test(val)) out.push(`class="${val}"`);
      else note("clases con caracteres no permitidos");
    } else if (name === "id") note("identificadores (para un ancla usa el campo Anclaje del bloque)");
    else if (name === "srcset" || name === "srcdoc" || name === "formaction" || name === "action") note("atributos no permitidos");
    else note("atributos no permitidos");
  }
  if (blank) out.push('target="_blank"', 'rel="noopener noreferrer"');
  return out.length ? " " + out.join(" ") : "";
}

/** Sanea el HTML pegado y dice qué se retiró (mensajes en español, sin repetir, con recuento) */
export function sanitizeHtmlBlock(input: unknown): HtmlBlockResult {
  const counts = new Map<string, number>();
  const note = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  let s = String(input ?? "");
  if (s.length > HTML_BLOCK_MAX) {
    s = s.slice(0, HTML_BLOCK_MAX);
    note("contenido por encima del límite de 100 000 caracteres");
  }
  s = s.replace(/<!--[\s\S]*?-->/g, () => (note("comentarios HTML"), ""));
  s = s.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, () => (note("bloques CDATA"), ""));
  // Su <style> se conserva como CSS acotada al bloque (shared/studio/htmlCss.ts); lo inseguro se retira y se avisa
  const sheets: string[] = [];
  s = s.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_all, css: string) => (sheets.push(css), ""));
  const sheet = sheets.length ? sanitizeCss(sheets.join("\n"), null) : { css: "", removed: [] as string[] };
  sheet.removed.forEach((k) => note(k));
  s = s.replace(DROP_RE, (_all, tag: string) => (note(LABELS[tag.toLowerCase()] ?? tag), ""));
  s = s.replace(DROP_OPEN_RE, (_all, tag: string) => (note(LABELS[tag.toLowerCase()] ?? tag), ""));
  let out = "";
  let i = 0;
  const open: string[] = [];
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt === -1) {
      out += s.slice(i).replace(/>/g, "&gt;");
      break;
    }
    out += s.slice(i, lt).replace(/>/g, "&gt;");
    const gt = s.indexOf(">", lt);
    if (gt === -1) {
      out += "&lt;" + s.slice(lt + 1).replace(/[<>]/g, (c) => (c === "<" ? "&lt;" : "&gt;"));
      break;
    }
    const tagSrc = s.slice(lt + 1, gt);
    const m = /^(\/?)([a-zA-Z][a-zA-Z0-9]*)([\s\S]*)$/.exec(tagSrc);
    if (!m) {
      out += "&lt;" + tagSrc.replace(/</g, "&lt;") + "&gt;";
    } else {
      const closing = m[1] === "/";
      const tag = m[2].toLowerCase();
      if (ALLOWED.has(tag)) {
        if (closing) {
          if (!VOID.has(tag)) {
            const idx = open.lastIndexOf(tag);
            if (idx !== -1) while (open.length > idx) out += `</${open.pop()}>`;
          }
        } else {
          out += `<${tag}${cleanAttrs(tag, m[3], note)}>`;
          if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) open.push(tag);
        }
      } else if (!closing) {
        note(`etiquetas no admitidas (<${tag}>)`);
      }
    }
    i = gt + 1;
  }
  while (open.length) out += `</${open.pop()}>`;
  const removed = Array.from(counts.entries()).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).slice(0, MAX_REMOVED);
  return { html: ((sheet.css ? `<style>${sheet.css}</style>` : "") + out).trim(), removed };
}
