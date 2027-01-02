/**
 * Pegar conservando el formato seguro (negrita, cursiva, subrayado, enlaces, listas, párrafos y subtítulos).
 *
 * No copia nada del HTML de origen: lo VUELVE A ESCRIBIR con una lista cerrada más estrecha que la del servidor (que sigue
 * saneando al guardar). Los únicos atributos que salen son los `href` con un esquema admitido; el resto, texto escapado.
 * Pura: sin DOM.
 */
const DROP = /<(script|style|head|title|iframe|object|embed|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi;
const VOIDS = new Set(["br", "img", "meta", "link", "hr", "input", "col", "base", "wbr", "area", "source"]);
const INLINE: Record<string, string> = { strong: "strong", b: "strong", em: "em", i: "em", u: "u" };
const HEADINGS: Record<string, string> = { h1: "h2", h2: "h2", h3: "h3", h4: "h4", h5: "h4", h6: "h4" };
const BLOCKS = new Set(["p", "div", "li", "ul", "ol", "h2", "h3", "h4", "blockquote", "section", "article", "tr"]);

const escText = (s: string) => s.replace(/&(?!(?:[a-z][a-z0-9]{1,31}|#\d{1,7}|#x[0-9a-f]{1,6});)/gi, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function attr(src: string, name: string): string {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(src);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : "";
}

function pasteHref(raw: string): string {
  const v = raw.replace(/&amp;/g, "&").trim();
  if (!v || /[\u0000-\u0020"<>\\]/.test(v) || v.startsWith("//")) return "";
  if (/^(https?:|mailto:|tel:)/i.test(v) || /^[/#]/.test(v)) return v.replace(/&/g, "&amp;");
  return "";
}

export function pasteRichHtml(input: string): string {
  const s = String(input ?? "").slice(0, 200_000).replace(/<!--[\s\S]*?-->/g, "").replace(DROP, "");
  let out = "";
  /** Por cada etiqueta de origen abierta, lo que hay que escribir al cerrarla */
  const stack: Array<{ tag: string; emits: string[] }> = [];
  const isOpen = (t: string) => stack.some((f) => f.emits.includes(t));
  const closeFrom = (at: number) => {
    while (stack.length > at) for (const t of stack.pop()!.emits.reverse()) out += `</${t}>`;
  };
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<![^>]*>|<\?[^>]*>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (!m[2]) {
      if (m[0].startsWith("<!") || m[0].startsWith("<?")) continue;
      const text = m[0].replace(/[\r\n\t ]+/g, " ");
      // Los espacios de sangría entre bloques no son texto
      if (text === " " && (!out || /<\/?(p|ul|ol|li|h[2-4])>$|<br>$/.test(out))) continue;
      out += escText(text);
      continue;
    }
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? "";
    if (m[1]) {
      const at = stack.map((f) => f.tag).lastIndexOf(tag);
      if (at >= 0) closeFrom(at);
      continue;
    }
    if (tag === "br") {
      out += "<br>";
      continue;
    }
    if (VOIDS.has(tag) || /\/\s*$/.test(attrs)) continue;
    const style = attr(attrs, "style").toLowerCase();
    const emits: string[] = [];
    const open = (t: string, a = "") => {
      out += `<${t}${a}>`;
      emits.push(t);
    };
    if (BLOCKS.has(tag) || HEADINGS[tag]) {
      // Un párrafo abierto no contiene otro bloque
      const p = stack.findIndex((f) => f.emits.includes("p"));
      if (p >= 0) closeFrom(p);
    }
    if (tag === "ul" || tag === "ol") open(tag);
    else if (tag === "li") {
      if (isOpen("ul") || isOpen("ol")) open("li");
      else open("p");
    } else if (HEADINGS[tag]) {
      if (!isOpen("li")) open(HEADINGS[tag]);
    } else if (tag === "p" || tag === "div" || tag === "blockquote" || tag === "tr") {
      if (!isOpen("li") && !isOpen("h2") && !isOpen("h3") && !isOpen("h4")) open("p");
    } else if (tag === "a") {
      const href = pasteHref(attr(attrs, "href"));
      if (href && !isOpen("a")) open("a", ` href="${href}"`);
    } else {
      // Google Docs envuelve todo en <b style="font-weight:normal"> y marca la negrita con estilos en <span>
      const normal = /font-weight\s*:\s*(normal|400)/.test(style);
      if ((INLINE[tag] === "strong" && !normal) || (!INLINE[tag] && /font-weight\s*:\s*(bold|[6-9]00)/.test(style))) open("strong");
      else if (INLINE[tag] && INLINE[tag] !== "strong") open(INLINE[tag]);
      if (!INLINE[tag] && /font-style\s*:\s*italic/.test(style)) open("em");
    }
    stack.push({ tag, emits });
  }
  closeFrom(0);
  let clean = out.replace(/<(p|li|h[2-4]|strong|em|u|ul|ol)>\s*<\/\1>/g, "").trim();
  // Un solo párrafo se inserta dentro de la línea en la que se pega
  const single = /^<p>((?:(?!<\/?p>)[\s\S])*)<\/p>$/.exec(clean);
  if (single) clean = single[1];
  return clean;
}
