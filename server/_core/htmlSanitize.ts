/**
 * Saneado de HTML editable por el cliente (páginas estáticas de cada tenant).
 *
 * Lista blanca de etiquetas y atributos; todo lo demás se elimina (scripts, estilos,
 * manejadores, iframes, formularios…). Los enlaces y `src` solo admiten http(s), mailto,
 * tel o rutas relativas. Texto fuera de etiquetas permitidas se escapa.
 */
const ALLOWED = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li", "strong", "em", "b", "i", "u", "sup", "sub", "mark",
  "a", "img", "blockquote", "div", "span", "section", "article", "figure", "figcaption",
  "table", "thead", "tbody", "tr", "td", "th",
  // Cierre de fidelidad: formatos que el navegador y las herramientas escriben y antes se perdían al guardar
  "s", "del", "small", "code",
]);
/** Etiquetas de bloque que admiten alineación de texto (`style="text-align:…"`; nada más de su estilo). */
const ALIGNABLE = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote"]);
const ALIGNS = new Set(["left", "center", "right", "justify"]);
const VOID = new Set(["br", "hr", "img"]);
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template)\b[\s\S]*?<\/\1\s*>/gi;

function safeUrl(v: string, allowMailTel: boolean): string | null {
  const s = v.trim().replace(/[\u0000-\u001f\s]+/g, "");
  if (!s) return null;
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  if (s.startsWith("#")) return s;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (!m) return s.startsWith("//") ? null : s; // relativa
  const p = m[1].toLowerCase();
  if (p === "http" || p === "https") return v.trim();
  if (allowMailTel && (p === "mailto" || p === "tel")) return v.trim();
  return null;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/**
 * El valor de un atributo llega ya codificado en HTML (`&amp;`, `&quot;`…), también cuando es la salida de este mismo saneado.
 * Se descodifica UNA sola vez (una pasada, sin repetir) antes de validar y volver a codificar: así el saneado es idempotente
 * y `?a=1&b=2` no pasa a `&amp;amp;` en cada guardado. Una entidad que no sea de las conocidas se deja tal cual.
 */
function decodeAttr(v: string): string {
  return v.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g, (m, name, dec, hex) => {
    if (name) return NAMED[name];
    const cp = dec !== undefined ? parseInt(dec, 10) : parseInt(hex, 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m;
  });
}

const attrEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Estilo de un fragmento de texto (ES-003): solo color y tamaño, y solo en `span`. El color admite #rgb, #rrggbb y rgb(r,g,b)
 * (se guarda siempre como #rrggbb); el tamaño, em/rem/% entre 50 % y 300 %. Cualquier otra declaración se descarta.
 */
const hex6 = (c: string) => (c.length === 4 ? "#" + c.slice(1).split("").map((x) => x + x).join("") : c);
/** BE-05: `linear-gradient(Ndeg, #a, #b[, #c])` → forma canónica, o "" si no es exactamente eso. */
function parseGradient(val: string): string {
  const m = /^linear-gradient\(\s*(-?\d{1,3}(?:\.\d{1,2})?)deg\s*((?:,\s*#(?:[0-9a-f]{3}|[0-9a-f]{6})\s*){2,3})\)$/.exec(val);
  if (!m) return "";
  const stops = m[2].split(",").map((x) => x.trim()).filter(Boolean).map(hex6);
  if (stops.length < 2 || stops.length > 3) return "";
  const a = Math.round(((Number(m[1]) % 360) + 360) % 360) % 360;
  return `linear-gradient(${a}deg,${stops.join(",")})`;
}

export function cleanRunStyle(raw: string): string {
  const out: string[] = [];
  for (const decl of raw.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim().toLowerCase();
    if (prop === "color") {
      let hex: string | null = null;
      const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(val);
      if (h) hex = h[1].length === 3 ? "#" + h[1].split("").map((c) => c + c).join("") : "#" + h[1];
      const r = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(val);
      if (r && [r[1], r[2], r[3]].every((n) => Number(n) <= 255)) hex = "#" + [r[1], r[2], r[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
      if (hex) out.push("color:" + hex);
      // BE-05: color del tema (solo los de la lista)
      else if (/^var\(--(primary|secondary|accent|foreground|muted-foreground)\)$/.test(val)) out.push("color:" + val);
    } else if (prop === "background-image") {
      // BE-05: degradado lineal de 2 o 3 paradas #rrggbb (nunca url() ni otra función)
      const g = parseGradient(val);
      if (g) out.push("background-image:" + g);
    } else if (prop === "font-style") {
      if (val === "italic" || val === "normal") out.push("font-style:" + val);
    } else if (prop === "font-size") {
      const m = /^(\d{1,3}(?:\.\d{1,3})?)(em|rem|%|px)$/.exec(val);
      if (m) {
        const n = Number(m[1]);
        if (m[2] === "px") {
          if (n >= 8 && n <= 400) out.push("font-size:" + m[1] + m[2]);
        } else {
          const pct = m[2] === "%" ? n : n * 100;
          if (pct >= 50 && pct <= 300) out.push("font-size:" + m[1] + m[2]);
        }
      }
    } else if (prop === "font-weight") {
      // ES-043: grosor numérico (100-900, también intermedios como 450); «bold» y «normal» se guardan como 700 y 400
      const w = val === "bold" ? 700 : val === "normal" ? 400 : /^\d{3}$/.test(val) ? Number(val) : NaN;
      if (w >= 100 && w <= 900) out.push("font-weight:" + w);
    } else if (prop === "letter-spacing") {
      const m = /^(-?\d{1,2}(?:\.\d{1,3})?)em$/.exec(val);
      if (m && Number(m[1]) >= -0.2 && Number(m[1]) <= 1) out.push("letter-spacing:" + m[1] + "em");
    } else if (prop === "text-transform") {
      if (val === "uppercase" || val === "lowercase" || val === "capitalize") out.push("text-transform:" + val);
    } else if (prop === "line-height") {
      // interlineado sin unidad, de 0,8 a 3
      const lh = /^(\d(?:\.\d{1,2})?)$/.exec(val);
      if (lh && Number(lh[1]) >= 0.8 && Number(lh[1]) <= 3) out.push("line-height:" + lh[1]);
    } else if (prop === "background-color") {
      // resaltado de texto: color plano (#rgb, #rrggbb o rgb(r,g,b)); se guarda como #rrggbb
      let hex: string | null = null;
      const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(val);
      if (h) hex = h[1].length === 3 ? "#" + h[1].split("").map((c) => c + c).join("") : "#" + h[1];
      const r = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(val);
      if (r && [r[1], r[2], r[3]].every((n) => Number(n) <= 255)) hex = "#" + [r[1], r[2], r[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
      if (hex) out.push("background-color:" + hex);
    } else if (prop === "white-space") {
      // ES-043: «no separar» (las palabras marcadas se mantienen unidas en la misma línea)
      if (val === "nowrap") out.push("white-space:nowrap");
    } else if (prop === "text-decoration") {
      if (/^(none|underline|line-through|underline line-through|line-through underline)$/.test(val)) out.push("text-decoration:" + (val === "line-through underline" ? "underline line-through" : val));
    }
  }
  // BE-05: con degradado siempre hay un color de respaldo (la primera parada) por si el navegador no recorta el fondo al texto
  // el resaltado plano y el degradado recortado al texto no conviven (el degradado manda)
  if (out.some((d) => d.startsWith("background-image:"))) for (let k = out.length - 1; k >= 0; k--) if (out[k].startsWith("background-color:")) out.splice(k, 1);
  const bg = out.find((d) => d.startsWith("background-image:"));
  if (bg && !out.some((d) => d.startsWith("color:"))) out.unshift("color:" + /(#[0-9a-f]{6})/.exec(bg)![1]);
  return out.join(";");
}

function cleanAttrs(tag: string, raw: string): string {
  const out: string[] = [];
  const re = /([a-zA-Z][\w:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  let blank = false;
  let spanClass: string[] = [];
  let spanStyle = "";
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    const val = decodeAttr(m[2] ?? m[3] ?? m[4] ?? "");
    if (tag === "a" && name === "href") {
      const u = safeUrl(val, true);
      if (u) out.push(`href="${attrEsc(u)}"`);
    } else if (tag === "a" && name === "title") out.push(`title="${attrEsc(val.slice(0, 200))}"`);
    else if (tag === "a" && name === "target" && val === "_blank") blank = true;
    else if (tag === "img" && name === "src") {
      const u = safeUrl(val, false);
      if (u) out.push(`src="${attrEsc(u)}"`);
    } else if (tag === "img" && name === "alt") out.push(`alt="${attrEsc(val.slice(0, 200))}"`);
    else if (tag === "img" && (name === "width" || name === "height") && /^\d{1,4}$/.test(val)) out.push(`${name}="${val}"`);
    else if (tag === "span" && name === "class") { if (/^[\w -]{1,120}$/.test(val)) spanClass = val.split(/\s+/).filter(Boolean); }
    else if (name === "class" && /^[\w -]{1,120}$/.test(val)) out.push(`class="${val}"`);
    else if (tag === "span" && name === "style") spanStyle = cleanRunStyle(val);
    else if (ALIGNABLE.has(tag) && name === "style") {
      const a = /(?:^|;)\s*text-align\s*:\s*([a-z]+)\s*(?:;|$)/i.exec(val);
      if (a && ALIGNS.has(a[1].toLowerCase())) out.push(`style="text-align:${a[1].toLowerCase()}"`);
    }
  }
  if (tag === "span") {
    // BE-05: la clase del degradado va si y solo si hay degradado en el estilo (así el recorte al texto nunca deja el texto invisible)
    const cls = spanClass.filter((c) => c !== "be-grad");
    if (/background-image:/.test(spanStyle)) cls.unshift("be-grad");
    if (cls.length) out.push(`class="${cls.join(" ")}"`);
    if (spanStyle) out.push(`style="${attrEsc(spanStyle)}"`);
  }
  if (blank) out.push('target="_blank"', 'rel="noopener noreferrer"');
  return out.length ? " " + out.join(" ") : "";
}

export function sanitizeRichHtml(input: string): string {
  let s = String(input ?? "").slice(0, 200_000).replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(DROP_WITH_CONTENT, "");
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
            if (idx !== -1) {
              while (open.length > idx) out += `</${open.pop()}>`;
            }
          }
        } else {
          out += `<${tag}${cleanAttrs(tag, m[3])}>`;
          if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) open.push(tag);
        }
      }
      // etiquetas no permitidas: se descartan (su texto interior se conserva escapado)
    }
    i = gt + 1;
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}
