/**
 * Extracción de texto principal de HTML sin dependencias: tokenizador tolerante (no ejecuta nada, no carga nada).
 * Descarta scripts, estilos, formularios, navegación, cabecera/pie, avisos de cookies, menús, banners y similares, y se queda
 * con <main>/<article> si hay contenido suficiente. El resultado es TEXTO: jamás se interpreta como instrucciones.
 */
const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "svg", "iframe", "object", "embed", "canvas", "form", "nav", "header", "footer", "aside", "select", "button", "dialog", "head", "textarea", "audio", "video", "map", "picture"]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const BLOCK = new Set(["p", "div", "section", "article", "main", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "br", "tr", "table", "blockquote", "dd", "dt", "dl", "figure", "figcaption", "pre", "hr", "details", "summary", "address"]);
const NOISE = new RegExp(String.raw`(?:^|[\s_-])(?:cookie|cookies|consent|gdpr|banner|popup|pop-up|modal|newsletter|breadcrumb|breadcrumbs|sidebar|share|sharing|social|nav|navbar|menu|footer|header|skip-link|sr-only|screen-reader|search|login|signin|cart|basket|carrito|warenkorb|comments?|related|advert|ads?|promo|chat-widget)(?:$|[\s_-])`, "i");

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ntilde: "ñ", Ntilde: "Ñ", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", uuml: "ü", Uuml: "Ü", auml: "ä", Auml: "Ä", ouml: "ö", Ouml: "Ö", szlig: "ß", iexcl: "¡", iquest: "¿", euro: "€", hellip: "…", ndash: "–", mdash: "—", laquo: "«", raquo: "»", copy: "©" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " "; }
    return ENT[e] ?? ENT[e.toLowerCase()] ?? m;
  });
}

const attrsOf = (src: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
};

export interface ParsedPage {
  title: string;
  lang: string | null;
  text: string;
  noindex: boolean;
  hasPasswordField: boolean;
  links: string[];
  /** Cantidad de campos de formulario vistos (señal de página de formulario/privada). */
  formFields: number;
}

export function parseHtml(html: string): ParsedPage {
  const src = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, " ");
  const hasPasswordField = /<input\b[^>]{0,500}\btype\s*=\s*["']?password/i.test(src);
  const titleM = src.match(/<title\b[^>]*>([\s\S]{0,400}?)<\/title>/i);
  let lang: string | null = null;
  let noindex = false;
  const links: string[] = [];
  let formFields = 0;

  // Contenido de elementos de texto crudo (no se tokeniza dentro).
  const stripped = src.replace(/<(script|style|noscript|template|svg|textarea|iframe)\b[\s\S]*?<\/\1\s*>/gi, " ");

  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"']){0,500})>/g;
  const stack: Array<{ name: string; skip: boolean; main: boolean }> = [];
  let skipDepth = 0, mainDepth = 0;
  const all: string[] = [], main: string[] = [];
  const push = (t: string) => { if (skipDepth === 0) { all.push(t); if (mainDepth > 0) main.push(t); } };
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(stripped))) {
    if (m.index > last) push(decodeEntities(stripped.slice(last, m.index)));
    last = tagRe.lastIndex;
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (closing) {
      let i = stack.length - 1;
      while (i >= 0 && stack[i].name !== name) i--;
      if (i >= 0) {
        while (stack.length > i) { const e = stack.pop()!; if (e.skip) skipDepth--; if (e.main) mainDepth--; }
      }
      if (BLOCK.has(name)) push("\n");
      continue;
    }
    const a = attrsOf(m[3]);
    if (name === "html" && a.lang) lang = a.lang.toLowerCase().slice(0, 8);
    if (name === "meta" && /^(robots|googlebot|elephantknowledgebot)$/i.test(a.name ?? "") && /noindex/i.test(a.content ?? "")) noindex = true;
    if (name === "a" && a.href) links.push(a.href);
    if (name === "input" && !/^(hidden|submit|button|image|reset)$/i.test(a.type ?? "text")) formFields++;
    if (name === "textarea" || name === "select") formFields++;
    if (name === "br") { push("\n"); continue; }
    if (VOID.has(name) || /\/\s*$/.test(m[3])) { if (BLOCK.has(name)) push("\n"); continue; }
    const noisy = NOISE.test(`${a.class ?? ""} ${a.id ?? ""}`) || /^(navigation|banner|contentinfo|complementary|search|dialog|alertdialog|menu|menubar)$/i.test(a.role ?? "") || a["aria-hidden"] === "true" || "hidden" in a;
    const skip = SKIP_TAGS.has(name) || noisy;
    const isMain = !skip && (name === "main" || name === "article" || a.role === "main");
    stack.push({ name, skip, main: isMain });
    if (skip) skipDepth++;
    if (isMain) mainDepth++;
    if (BLOCK.has(name)) push("\n");
    if (stack.length > 400) { /* HTML patológico: se deja de anidar */ const e = stack.shift()!; if (e.skip) skipDepth--; if (e.main) mainDepth--; }
  }
  if (last < stripped.length) push(decodeEntities(stripped.slice(last)));

  const clean = (parts: string[]) => dedupeLines(parts.join("").split(/\n+/).map((l) => l.replace(/[\s\u00a0\u200b]+/g, " ").trim()).filter((l) => l.length > 0));
  const mainLines = clean(main);
  const mainText = mainLines.join("\n");
  const text = mainText.length >= 200 ? mainText : clean(all).join("\n");
  const title = titleM ? decodeEntities(titleM[1]).replace(/\s+/g, " ").trim() : "";
  return { title, lang, text, noindex, hasPasswordField, links, formFields };
}

function dedupeLines(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    const k = l.toLowerCase();
    if (l.length < 40 && seen.has(k)) continue;
    seen.add(k);
    out.push(l);
  }
  return out;
}

/** Enlaces absolutos http(s) dentro de una base, sin fragmento. Descarta mailto:, tel:, javascript:, etc. */
export function resolveLinks(links: readonly string[], base: URL): URL[] {
  const out: URL[] = [];
  for (const l of links) {
    const t = l.trim();
    if (!t || /^(mailto|tel|javascript|data|sms|whatsapp):/i.test(t)) continue;
    try { const u = new URL(t, base); if (u.protocol === "https:" || u.protocol === "http:") { u.hash = ""; out.push(u); } } catch { /* enlace roto */ }
  }
  return out;
}
