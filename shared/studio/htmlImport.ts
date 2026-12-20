/**
 * Elephant Studio: importar HTML como bloques editables.
 *
 * Reglas puras (sin dependencias, sin DOM): sirven en el servidor (donde se analiza y se valida) y en las pruebas.
 * El HTML se LEE como texto: nunca se ejecuta, no se cargan imágenes, estilos ni scripts y no se sigue ningún enlace.
 *
 * Qué devuelve `importHtml`: la lista de bloques (de primer nivel) y un informe con, por cada parte, si quedó
 * convertida y editable, si requiere revisión o si hay que sustituirla a mano (formularios e integraciones).
 */
import { ANCHOR_RE, DEFAULT_BLOCK_STYLE, DEVICES, PAGE_LIMITS, createBlock, newBlockId, newFormField, type FormFieldItem, type FormFieldKind, type PageBlock, type SectionLayout } from "../pageBlocks";

// ─── Informe ──────────────────────────────────────────────────────────────────

export type ImportLevel = "converted" | "review" | "replace";
export interface ImportItem {
  level: ImportLevel;
  /** Posición (desde 0) del bloque de primer nivel al que se refiere; null: afecta a todo el documento */
  at: number | null;
  /** Qué parte del HTML (etiqueta o descripción corta) */
  source: string;
  message: string;
  /** Algo que NO se importó y hay que añadir a mano: `at` es el bloque que queda justo después (o el final de la lista) */
  before?: boolean;
}
export interface ImportOptions {
  /** Dirección de la web de origen: con ella los enlaces e imágenes relativos se completan; sin ella quedan marcados */
  baseUrl?: string;
  /** «page»: documento o página entera (se busca el contenido principal); «section»: fragmento que se añade a un borrador */
  mode?: "page" | "section";
}
export interface ImportResult {
  blocks: PageBlock[];
  items: ImportItem[];
  /** Título del documento (<title> o primer titular), para proponerlo como título de página */
  title: string;
  fullDocument: boolean;
  /** Qué parte del documento se convirtió y qué se descartó */
  main: { source: string; discarded: string[] };
}

// ─── Lectura del HTML (árbol tolerante) ───────────────────────────────────────

type El = { t: "el"; tag: string; attrs: Record<string, string>; kids: Node[] };
type Tx = { t: "tx"; text: string };
type Node = El | Tx;

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "base", "col", "source", "track", "wbr", "area", "embed", "param"]);
const RAW = new Set(["script", "style", "textarea", "title", "noscript", "template"]);
const BLOCKY = new Set(["p", "div", "ul", "ol", "li", "table", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "header", "footer", "nav", "aside", "main", "form", "blockquote", "figure", "hr", "pre", "dl", "tr", "tbody", "thead"]);
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", euro: "€", copy: "©", laquo: "«", raquo: "»", aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß", iexcl: "¡", iquest: "¿" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, e: string) => {
    try {
      if (/^#x/i.test(e)) return String.fromCodePoint(parseInt(e.slice(2), 16));
      if (e[0] === "#") return String.fromCodePoint(Number(e.slice(1)));
    } catch {
      return "";
    }
    return ENT[e] ?? ENT[e.toLowerCase()] ?? all;
  });
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => esc(s).replace(/"/g, "&quot;");

interface Parsed { root: El; scripts: number; styles: string[]; head: { title: string; pageTitle: string; base: string }; comments: number }

function parseAttrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

/**
 * Título propuesto para la página: el campo explícito <meta name="page-title">, luego el <title> si es un título de verdad
 * (un nombre de fichero o de ruta como «prueba-gratuita» no lo es), luego el primer <h1> y por último el primer titular.
 */
function pageTitleOf(parsed: Parsed, firstHeading?: string): string {
  const { pageTitle, title } = parsed.head;
  if (pageTitle) return pageTitle;
  const slugLike = /^[a-z0-9][a-z0-9._/-]*$/.test(title);
  if (title && !slugLike) return title;
  const h1 = find(parsed.root, (e) => e.tag === "h1")[0];
  const h1Text = h1 ? textOf(h1).replace(/\s+/g, " ").trim() : "";
  return h1Text || firstHeading || title || "";
}

/** Lee el HTML como texto. Nada se ejecuta ni se descarga. */
export function parseHtml(src: string): Parsed {
  const root: El = { t: "el", tag: "#root", attrs: {}, kids: [] };
  const stack: El[] = [root];
  const head = { title: "", pageTitle: "", base: "" };
  const styles: string[] = [];
  let scripts = 0;
  let comments = 0;
  const top = () => stack[stack.length - 1];
  const push = (n: Node) => top().kids.push(n);
  const re = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<\?[\s\S]*?\?>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const text = (s: string) => {
    if (!s) return;
    const t = decodeEntities(s);
    if (t) push({ t: "tx", text: t });
  };
  while ((m = re.exec(src))) {
    text(src.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[0].startsWith("<!--")) { comments++; continue; }
    if (m[0].startsWith("<!") || m[0].startsWith("<?")) continue;
    if (m[1]) {
      const tag = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) { stack.length = i; break; }
      continue;
    }
    const tag = m[2].toLowerCase();
    const attrs = parseAttrs(m[3] ?? "");
    const selfClose = /\/\s*$/.test(m[3] ?? "");
    if (RAW.has(tag) && !selfClose) {
      const close = new RegExp(`</${tag}\\s*>`, "i");
      const rest = src.slice(last);
      const c = close.exec(rest);
      const inner = c ? rest.slice(0, c.index) : rest;
      last += c ? c.index + c[0].length : rest.length;
      re.lastIndex = last;
      if (tag === "script") scripts++;
      else if (tag === "style") styles.push(inner);
      else if (tag === "title") head.title = decodeEntities(inner).replace(/\s+/g, " ").trim();
      else if (tag === "textarea") push({ t: "el", tag, attrs, kids: [{ t: "tx", text: decodeEntities(inner) }] });
      continue;
    }
    if (tag === "base" && attrs.href) head.base = attrs.href;
    if (tag === "meta" && attrs.name?.toLowerCase() === "page-title" && attrs.content) head.pageTitle = attrs.content.replace(/\s+/g, " ").trim();
    // Cierres implícitos habituales: un <p> no contiene bloques; <li>, <tr>, <td> cierran al anterior
    if (BLOCKY.has(tag) && top().tag === "p") stack.pop();
    if (tag === "li") { const i = stack.map((e) => e.tag).lastIndexOf("li"); const u = Math.max(stack.map((e) => e.tag).lastIndexOf("ul"), stack.map((e) => e.tag).lastIndexOf("ol")); if (i > u && i > 0) stack.length = i; }
    if (tag === "tr") { const i = stack.map((e) => e.tag).lastIndexOf("tr"); const t = stack.map((e) => e.tag).lastIndexOf("table"); if (i > t && i > 0) stack.length = i; }
    if (tag === "td" || tag === "th") { const i = Math.max(stack.map((e) => e.tag).lastIndexOf("td"), stack.map((e) => e.tag).lastIndexOf("th")); const r = stack.map((e) => e.tag).lastIndexOf("tr"); if (i > r && i > 0) stack.length = i; }
    const el: El = { t: "el", tag, attrs, kids: [] };
    push(el);
    if (!VOID.has(tag) && !selfClose) stack.push(el);
  }
  text(src.slice(last));
  return { root, scripts, styles, head, comments };
}

// ─── Utilidades del árbol ─────────────────────────────────────────────────────

const isEl = (n: Node): n is El => n.t === "el";
const els = (n: El) => n.kids.filter(isEl);
const cls = (e: El) => (e.attrs.class ?? "").toLowerCase();
const hasCls = (e: El, re: RegExp) => re.test(cls(e));
function find(n: El, pred: (e: El) => boolean, out: El[] = []): El[] {
  for (const k of n.kids) if (isEl(k)) { if (pred(k)) out.push(k); find(k, pred, out); }
  return out;
}
const plain = (n: Node): string => (n.t === "tx" ? n.text : n.tag === "br" ? " " : n.kids.map(plain).join(""));
const textOf = (n: Node) => plain(n).replace(/\s+/g, " ").trim();
const styleOf = (e: El, prop: string): string => new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(e.attrs.style ?? "")?.[1].trim().toLowerCase() ?? "";
const short = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ─── Direcciones ──────────────────────────────────────────────────────────────

interface UrlCheck { url: string; state: "ok" | "relative" | "resolved" | "external-protocol" | "removed" }
function checkUrl(raw: string, base: string, allowMailTel: boolean): UrlCheck {
  const v = (raw ?? "").trim();
  const s = v.replace(/[\u0000-\u001f\s]+/g, "");
  if (!s) return { url: "", state: "removed" };
  if (s.startsWith("#")) return { url: v, state: "ok" };
  const proto = /^([a-z][a-z0-9+.-]*):/i.exec(s)?.[1].toLowerCase();
  if (proto === "http" || proto === "https") return { url: v, state: "ok" };
  if (allowMailTel && (proto === "mailto" || proto === "tel")) return { url: v, state: "ok" };
  if (proto) return { url: "", state: "removed" };
  if (s.startsWith("//")) { return base ? { url: new URL(v, base).href, state: "resolved" } : { url: "", state: "removed" }; }
  if (base) { try { return { url: new URL(v, base).href, state: "resolved" }; } catch { /* sigue */ } }
  return { url: v, state: "relative" };
}
function cleanBase(b: string | undefined): string {
  try { const u = new URL((b ?? "").trim()); return u.protocol === "http:" || u.protocol === "https:" ? u.href : ""; } catch { return ""; }
}

// ─── Conversión ───────────────────────────────────────────────────────────────

interface Ctx { base: string; items: ImportItem[]; at: () => number; curTop: number; ids: Set<string>; counters: { styled: number; carousels: number } }

const BTN_CLS = /\b(btn|button|cta|boton|botón)\b|btn-|button-/;
const COLS_CLS = /\b(row|columns?|cols|grid|flex|split|two-col|three-col|four-col|d-flex)\b|\bcol-|\bcolumn-|\bgrid-cols/;
const CAROUSEL_CLS = /\b(swiper|slick|owl-carousel|carousel|slider|splide|glide|flickity)\b/;
const HERO_CLS = /\b(hero|banner|jumbotron|masthead)\b/;

function note(ctx: Ctx, level: ImportLevel, source: string, message: string, at?: number | null, before = false) {
  ctx.items.push({ level, at: at === undefined ? ctx.at() : at, source, message, ...(before ? { before: true } : {}) });
}

/** HTML con formato básico de un nodo: solo lo que el texto enriquecido de Studio admite; el resto se conserva como texto. */
function rich(nodes: Node[], ctx: Ctx, src: string): string {
  let out = "";
  const walk = (n: Node, listDepth = 0) => {
    if (n.t === "tx") { out += esc(n.text.replace(/\s+/g, " ")); return; }
    const t = n.tag;
    const kids = () => n.kids.forEach((k) => walk(k, listDepth));
    switch (t) {
      case "br": out += "<br>"; return;
      case "strong": case "b": out += "<strong>"; kids(); out += "</strong>"; return;
      case "em": case "i": out += "<em>"; kids(); out += "</em>"; return;
      case "u": case "sup": case "sub": case "small": out += `<${t}>`; kids(); out += `</${t}>`; return;
      case "a": {
        const c = checkUrl(n.attrs.href ?? "", ctx.base, true);
        if (c.state === "removed") { note(ctx, "review", src, `Enlace sin destino válido: «${short(textOf(n))}»`); kids(); return; }
        if (c.state === "relative") note(ctx, "review", src, `Enlace relativo «${short(c.url, 50)}»: indica la URL base o compruébalo`);
        out += `<a href="${escAttr(c.url)}"${n.attrs.target === "_blank" ? ' target="_blank" rel="noopener noreferrer"' : ""}>`; kids(); out += "</a>"; return;
      }
      case "p": case "ul": case "ol": case "li": case "blockquote": case "h4": case "h5": case "h6": case "h3": case "h2": case "h1":
        out += `<${t === "h1" || t === "h2" || t === "h3" ? "h4" : t}>`; kids(); out += `</${t === "h1" || t === "h2" || t === "h3" ? "h4" : t}>`; return;
      case "dl": out += "<ul>"; n.kids.forEach((k) => walk(k)); out += "</ul>"; return;
      case "dt": case "dd": out += "<li>"; kids(); out += "</li>"; return;
      case "pre": out += "<p>"; out += esc(textOf(n)); out += "</p>"; return;
      case "script": case "style": case "noscript": return;
      case "img": return; // las imágenes sueltas dentro de un texto no se admiten: se señalan aparte
      default: kids();
    }
  };
  nodes.forEach((n) => walk(n));
  return out.trim();
}

function ensureP(html: string): string {
  return /^<(p|ul|ol|blockquote|h4|h5|h6)\b/i.test(html.trim()) ? html : `<p>${html}</p>`;
}

/** El identificador de ancla del elemento, si es compatible (minúsculas, números y guiones; hasta 40). */
function anchorOf(e: El, ctx: Ctx): string {
  const id = (e.attrs.id ?? "").trim();
  if (!id) return "";
  let a = id;
  if (!ANCHOR_RE.test(a)) a = id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  if (!a || !ANCHOR_RE.test(a) || ctx.ids.has(a)) { note(ctx, "review", `#${id}`, `El identificador «${id}» no se puede usar como ancla; añádela a mano en Anclaje del bloque`); return ""; }
  ctx.ids.add(a);
  if (a !== id) note(ctx, "review", `#${id}`, `Ancla renombrada a «${a}»: revisa los enlaces que apuntaban a «#${id}»`);
  return a;
}
function withAnchor(b: PageBlock, anchor: string): PageBlock {
  return anchor ? { ...b, style: { ...DEFAULT_BLOCK_STYLE, ...(b.style ?? {}), anchor } } : b;
}

function imageBlock(img: El, caption: string, ctx: Ctx, src: string): PageBlock | null {
  const raw = img.attrs.src || img.attrs["data-src"] || "";
  const alt = (img.attrs.alt ?? "").trim().slice(0, PAGE_LIMITS.short);
  if (/^\s*data:/i.test(raw)) { note(ctx, "replace", src, "Imagen incrustada en el propio HTML (data:): no se importa; súbela a la biblioteca de medios", ctx.at()); return createBlock("image", { url: "", alt, caption }); }
  const c = checkUrl(raw, ctx.base, false);
  if (c.state === "removed") { note(ctx, "replace", src, "Imagen sin dirección válida: elige otra desde la biblioteca de medios"); return createBlock("image", { url: "", alt, caption }); }
  if (c.state === "relative") note(ctx, "review", src, `Imagen con ruta relativa «${short(c.url, 50)}»: indica la URL base o súbela a la biblioteca de medios`);
  else if (!/^\//.test(c.url) && !/\/files\//.test(c.url)) note(ctx, "review", src, "Imagen alojada fuera de Studio: se enlaza tal cual; para conservarla, súbela a la biblioteca de medios");
  if (!alt) note(ctx, "review", src, "Imagen sin texto alternativo: añádelo para accesibilidad");
  return createBlock("image", { url: c.url, alt, caption: caption.slice(0, PAGE_LIMITS.short) });
}

function buttonBlock(a: El, ctx: Ctx, src: string): PageBlock {
  const c = checkUrl(a.attrs.href ?? "", ctx.base, true);
  const label = short(textOf(a), 60) || "Botón";
  if (c.state === "removed") note(ctx, "review", src, `Botón «${label}» sin destino válido: indica el enlace`);
  if (c.state === "relative") note(ctx, "review", src, `Botón «${label}» con enlace relativo: indica la URL base o compruébalo`);
  const outline = hasCls(a, /outline|secondary|ghost|link/) ;
  return createBlock("button", { label, url: c.url, variant: hasCls(a, /\blink\b|btn-link/) ? "link" : outline ? "outline" : "primary", align: "left" });
}
const isButtonLike = (a: El) => a.tag === "a" && (hasCls(a, BTN_CLS) || a.attrs.role === "button") && !!textOf(a);

/** Solo contiene un enlace con aspecto de botón (o varios: cada uno es un botón). */
function onlyButtons(e: El): El[] | null {
  const kids = e.kids.filter((k) => !(k.t === "tx" && !k.text.trim()));
  if (!kids.length) return null;
  const out: El[] = [];
  for (const k of kids) {
    if (!isEl(k)) return null;
    if (k.tag === "br") continue;
    if (isButtonLike(k)) { out.push(k); continue; }
    return null;
  }
  return out.length ? out : null;
}
function onlyImage(e: El): El | null {
  const kids = e.kids.filter((k) => !(k.t === "tx" && !k.text.trim()));
  if (kids.length !== 1 || !isEl(kids[0])) return null;
  const k = kids[0];
  if (k.tag === "img") return k;
  if (k.tag === "a" || k.tag === "picture" || k.tag === "span") return onlyImage(k);
  return null;
}

function tableBlock(t: El, ctx: Ctx, src: string): PageBlock {
  const ser = (n: Node): string => {
    if (n.t === "tx") return esc(n.text.replace(/\s+/g, " "));
    if (["table", "thead", "tbody", "tfoot", "tr", "caption"].includes(n.tag)) return `<${n.tag}>${n.kids.map(ser).join("")}</${n.tag}>`;
    if (n.tag === "td" || n.tag === "th") {
      const cs = /^\d{1,2}$/.test(n.attrs.colspan ?? "") ? ` colspan="${n.attrs.colspan}"` : "";
      return `<${n.tag}${cs}>${rich(n.kids, ctx, src)}</${n.tag}>`;
    }
    return rich([n], ctx, src);
  };
  const html = ser(t).slice(0, PAGE_LIMITS.html);
  const rows = find(t, (e) => e.tag === "tr").length;
  note(ctx, "review", src, `Tabla de ${rows} filas: Studio no tiene bloque de tabla, así que queda en un bloque «Código HTML» (alternativa explícita). Se edita seleccionando el bloque y cambiando su código en el panel «Contenido»; el diseño visual no se edita con el inspector`);
  return createBlock("html", { html, removed: [] });
}

function embedBlock(f: El, ctx: Ctx, src: string): PageBlock | null {
  const raw = f.attrs.src || f.attrs["data-src"] || "";
  const yt = /^(?:https?:)?\/\/(?:www\.)?(?:youtube(?:-nocookie)?\.com\/embed\/|youtu\.be\/)([\w-]{6,15})/i.exec(raw);
  const vm = /^(?:https?:)?\/\/player\.vimeo\.com\/video\/(\d{5,12})/i.exec(raw);
  if (yt) { note(ctx, "converted", src, "Vídeo de YouTube convertido al bloque Vídeo"); return createBlock("video", { title: (f.attrs.title ?? "").slice(0, PAGE_LIMITS.title), url: `https://www.youtube.com/watch?v=${yt[1]}`, caption: "" }); }
  if (vm) { note(ctx, "converted", src, "Vídeo de Vimeo convertido al bloque Vídeo"); return createBlock("video", { title: (f.attrs.title ?? "").slice(0, PAGE_LIMITS.title), url: `https://vimeo.com/${vm[1]}`, caption: "" }); }
  if (/^(?:https?:)?\/\/(?:www\.)?google\.[a-z.]+\/maps\/embed|^(?:https?:)?\/\/maps\.google\./i.test(raw)) {
    note(ctx, "review", src, "Mapa de Google convertido al bloque Mapa con su enlace de incrustación; compruebe que se ve y que la dirección es la correcta");
    return createBlock("map", { title: (f.attrs.title ?? "").slice(0, PAGE_LIMITS.title), source: "custom", embedUrl: raw.replace(/^\/\//, "https://") });
  }
  note(ctx, "replace", src, `Incrustación externa (${short(raw.replace(/^https?:\/\//, ""), 40) || "sin dirección"}): no se importa; añade a mano el bloque que corresponda en este punto`, undefined, true);
  return null;
}

function formBlock(f: El, ctx: Ctx, src: string): PageBlock {
  const labels = new Map<string, string>();
  find(f, (e) => e.tag === "label").forEach((l) => { if (l.attrs.for) labels.set(l.attrs.for, textOf(l)); });
  const fields: FormFieldItem[] = [];
  const radios = new Map<string, FormFieldItem>();
  let submit = "";
  const labelFor = (e: El): string => {
    const wrap = find(f, (x) => x.tag === "label" && x.kids.includes(e) || (x.tag === "label" && find(x, (y) => y === e).length > 0))[0];
    return (labels.get(e.attrs.id ?? "") || (wrap ? textOf(wrap) : "") || e.attrs["aria-label"] || e.attrs.placeholder || e.attrs.name || "Campo").replace(/\s*\*\s*$/, "").slice(0, 120);
  };
  for (const e of find(f, (x) => ["input", "select", "textarea", "button"].includes(x.tag))) {
    const type = (e.attrs.type ?? "text").toLowerCase();
    if (e.tag === "button") { if (type === "submit" || !e.attrs.type) submit = textOf(e) || submit; continue; }
    if (["submit", "button", "reset", "image"].includes(type)) { if (type === "submit") submit = e.attrs.value || submit; continue; }
    if (type === "password") { note(ctx, "replace", src, "Campo de contraseña: no se importa (un formulario de contacto no debe pedirla)"); continue; }
    const required = e.attrs.required !== undefined ? "on" : "off";
    const name = (e.attrs.name ?? "").toLowerCase();
    const label = labelFor(e);
    const extra: Partial<FormFieldItem> = { required, placeholder: (e.attrs.placeholder ?? "").slice(0, 120) };
    let kind: FormFieldKind = "text";
    if (e.tag === "textarea") kind = "textarea";
    else if (e.tag === "select") { kind = "select"; extra.options = find(e, (o) => o.tag === "option").map((o) => textOf(o)).filter(Boolean).join("\n"); }
    else if (type === "email") kind = "email";
    else if (type === "tel") kind = "phone";
    else if (["number", "date", "time", "checkbox", "hidden", "file"].includes(type)) kind = type as FormFieldKind;
    else if (type === "radio") {
      const key = name || label;
      const prev = radios.get(key);
      const opt = (e.attrs.value || labelFor(e)).slice(0, 80);
      if (prev) { prev.options += `\n${opt}`; continue; }
      kind = "radio"; extra.options = opt;
    }
    if (kind === "hidden") extra.value = (e.attrs.value ?? "").slice(0, 200);
    if (kind === "email" || /mail/.test(name)) extra.role = "email";
    else if (kind === "phone" || /(tel|phone|movil|móvil)/.test(name)) extra.role = "phone";
    else if (/^(name|nombre|fullname|full_name)$/.test(name)) extra.role = "name";
    const field = newFormField(kind, label, extra);
    if (kind === "radio") radios.set(name || label, field);
    fields.push(field);
  }
  if (!fields.length) note(ctx, "replace", src, "Formulario sin campos reconocibles: configura el bloque Formulario a mano");
  note(ctx, "replace", src, `Formulario (${fields.length} campos) convertido al bloque Formulario, pero NO está operativo: su destino de envío («${short(f.attrs.action ?? "sin action", 40)}») no se importa. Queda OCULTO en todos los dispositivos y no admite envíos hasta que configures el bloque (campos, mensaje, consentimiento), lo actives con el interruptor «Mostrar este bloque en la web» de la pestaña Comportamiento y verifiques un envío de prueba`);
  const form = createBlock("form", { fields: fields.slice(0, 30), ...(submit ? { submitLabel: submit.slice(0, 60) } : {}) });
  return { ...form, style: { ...DEFAULT_BLOCK_STYLE, hideOn: [...DEVICES] } };
}

const COL_LAYOUTS: Array<[number[], SectionLayout]> = [
  [[12], "1"], [[6, 6], "1-1"], [[4, 8], "1-2"], [[8, 4], "2-1"], [[5, 7], "2-3"], [[4, 4, 4], "1-1-1"], [[3, 6, 3], "1-2-1"], [[3, 3, 3, 3], "1-1-1-1"],
];
function columnWidths(kids: El[]): number[] | null {
  const w = kids.map((k) => { const m = /(?:^|\s)(?:col|column)-(?:(?:sm|md|lg|xl)-)?(\d{1,2})(?:\s|$)/.exec(k.attrs.class ?? ""); return m ? Number(m[1]) : 0; });
  return w.every(Boolean) ? w : null;
}
function layoutFor(kids: El[]): SectionLayout | null {
  const widths = columnWidths(kids);
  if (widths) { const hit = COL_LAYOUTS.find(([w]) => w.length === widths.length && w.every((x, i) => x === widths[i])); return hit ? hit[1] : null; }
  return ({ 2: "1-1", 3: "1-1-1", 4: "1-1-1-1" } as Record<number, SectionLayout>)[kids.length] ?? null;
}

function convertList(nodes: Node[], ctx: Ctx, depth: number, base = 0): PageBlock[] {
  const out: PageBlock[] = [];
  let flow = "";
  let pendingAnchor = "";
  // Los avisos se sitúan en el bloque de primer nivel que se está produciendo
  const sync = () => { if (depth === 0) ctx.curTop = base + out.length; };
  const emit = (b: PageBlock) => { out.push(withAnchor(b, pendingAnchor)); pendingAnchor = ""; sync(); };
  const flush = () => {
    if (!flow.trim()) { flow = ""; return; }
    note(ctx, "converted", "texto", "Texto enriquecido (párrafos, listas y enlaces)");
    emit(createBlock("text", { title: "", html: flow.trim().slice(0, PAGE_LIMITS.html), align: "left" }));
    flow = "";
  };
  // Los avisos de un bloque se refieren a su posición de primer nivel: se calcula al insertarlo
  const kidsAll = nodes;
  for (let i = 0; i < kidsAll.length; i++) {
    const n = kidsAll[i];
    sync();
    if (n.t === "tx") { if (n.text.trim()) flow += `<p>${esc(n.text.replace(/\s+/g, " ").trim())}</p>`; continue; }
    const t = n.tag;
    if (["script", "style", "link", "meta", "noscript", "template", "head", "title", "base"].includes(t)) continue;
    const anchor = anchorOf(n, ctx);
    if (anchor && !flow.trim()) pendingAnchor = anchor;
    else if (anchor) { flush(); pendingAnchor = anchor; }
    if (n.attrs.style || n.attrs.class) ctx.counters.styled++;
    if (/^h[1-3]$/.test(t)) {
      flush();
      const title = textOf(n).slice(0, PAGE_LIMITS.title);
      if (!title) continue;
      let subtitle = "";
      const next = kidsAll.slice(i + 1).find((x) => !(x.t === "tx" && !x.text.trim()));
      if (next && isEl(next) && next.tag === "p" && hasCls(next, /\b(lead|sub|subtitle|subtitulo|subheading|intro)\b/) && textOf(next).length <= PAGE_LIMITS.short) { subtitle = textOf(next); i = kidsAll.indexOf(next); }
      const centered = styleOf(n, "text-align") === "center" || hasCls(n, /text-center|\bcenter\b|centered/);
      const at = ctx.at();
      emit(createBlock("heading", { eyebrow: "", title, subtitle, level: t as "h1" | "h2" | "h3", align: centered ? "center" : "left" }));
      note(ctx, "converted", `<${t}>`, subtitle ? "Título con subtítulo" : "Título", at);
      if (n.kids.some((k) => isEl(k) && !["strong", "em", "b", "i", "br", "span"].includes(k.tag))) note(ctx, "review", `<${t}>`, "El titular tenía formato interno que el bloque Título no conserva", at);
      continue;
    }
    if (t === "hr") { flush(); emit(createBlock("separator", { kind: "line" })); continue; }
    if (t === "img" || t === "picture") {
      flush();
      const img = t === "img" ? n : find(n, (e) => e.tag === "img")[0];
      const b = img && imageBlock(img, "", ctx, "<img>");
      if (b) { const at = ctx.at(); emit(b); if ((b as { data: { url: string } }).data.url) note(ctx, "converted", "<img>", "Imagen", at); }
      continue;
    }
    if (t === "figure") {
      flush();
      const img = find(n, (e) => e.tag === "img")[0];
      const cap = find(n, (e) => e.tag === "figcaption")[0];
      if (img) { const b = imageBlock(img, cap ? textOf(cap) : "", ctx, "<figure>"); if (b) { const at = ctx.at(); emit(b); note(ctx, "converted", "<figure>", cap ? "Imagen con pie de foto" : "Imagen", at); } continue; }
    }
    if (t === "a" && isButtonLike(n)) { flush(); const at = ctx.at(); emit(buttonBlock(n, ctx, "<a>")); note(ctx, "converted", "<a>", "Enlace con aspecto de botón convertido al bloque Botón", at); continue; }
    if (t === "table") { flush(); const b = tableBlock(n, ctx, "<table>"); emit(b); continue; }
    if (t === "form") { flush(); const at = ctx.at(); emit(formBlock(n, ctx, "<form>")); void at; continue; }
    if (t === "iframe") { flush(); const b = embedBlock(n, ctx, "<iframe>"); if (b) emit(b); continue; }
    if (t === "video" || t === "audio") { flush(); note(ctx, "replace", `<${t}>`, `${t === "video" ? "Vídeo" : "Audio"} del propio HTML: no se importa; añade a mano un bloque ${t === "video" ? "Vídeo" : "Podcast"} en este punto`, ctx.at(), true); continue; }
    if (t === "svg" || t === "canvas" || t === "object" || t === "embed") { flush(); note(ctx, "replace", `<${t}>`, `Elemento <${t}>: no se importa; añade a mano el bloque que corresponda en este punto`, ctx.at(), true); continue; }
    if (["p", "ul", "ol", "blockquote", "dl", "pre", "h4", "h5", "h6"].includes(t)) {
      const btns = t === "p" ? onlyButtons(n) : null;
      const img = t === "p" ? onlyImage(n) : null;
      if (btns) { flush(); for (const a of btns) { const at = ctx.at(); emit(buttonBlock(a, ctx, "<a>")); note(ctx, "converted", "<a>", "Enlace con aspecto de botón convertido al bloque Botón", at); } continue; }
      if (img) { flush(); const b = imageBlock(img, "", ctx, "<img>"); if (b) { const at = ctx.at(); emit(b); note(ctx, "converted", "<img>", "Imagen", at); } continue; }
      if (find(n, (e) => e.tag === "img").length) { flush(); for (const im of find(n, (e) => e.tag === "img")) { const b = imageBlock(im, "", ctx, "<img>"); if (b) { const at = ctx.at(); emit(b); note(ctx, "converted", "<img>", "Imagen", at); } } }
      const h = rich([n], ctx, `<${t}>`);
      if (h) flow += ensureP(h);
      continue;
    }
    if (["span", "strong", "em", "b", "i", "a", "u", "small", "label", "br"].includes(t)) { const h = rich([n], ctx, `<${t}>`); if (h && h !== "<br>") flow += `<p>${h}</p>`; continue; }
    // Contenedores
    const kids = els(n);
    if (CAROUSEL_CLS.test(cls(n))) {
      flush(); ctx.counters.carousels++;
      note(ctx, "replace", "carrusel", "Carrusel o presentación con scripts: no se importa su funcionamiento; añade a mano un bloque Carrusel o Presentación en este punto", ctx.at(), true);
      continue;
    }
    if (HERO_CLS.test(cls(n)) && (/url\(/i.test(n.attrs.style ?? "") || find(n, (e) => e.tag === "img").length)) {
      note(ctx, "review", "portada", "Portada con imagen de fondo: se importan sus titulares, texto y botón como bloques; la imagen de fondo y la altura requieren ajuste manual (bloque Portada)", ctx.at());
    }
    if (kids.length >= 2 && kids.length === n.kids.filter((k) => !(k.t === "tx" && !k.text.trim())).length && (COLS_CLS.test(cls(n)) || /flex|grid/.test(styleOf(n, "display")))) {
      const layout = layoutFor(kids);
      if (kids.length <= 4 && layout) {
        flush();
        const cols = kids.map((k) => ({ blocks: convertList(k.tag === "li" || (k.kids.length && !isEl(k.kids[0])) ? [k] : k.kids, ctx, depth + 1) }));
        const at = ctx.at();
        emit(createBlock("section", { layout, columns: cols.map((c) => ({ blocks: c.blocks })) }));
        note(ctx, "converted", "columnas", `Contenedor con ${kids.length} columnas (reparto ${layout})`, at);
        if (!columnWidths(kids) && kids.length === 2) note(ctx, "review", "columnas", "Reparto de columnas supuesto a partes iguales: compruébalo en el inspector", at);
        continue;
      }
      flush();
      note(ctx, "review", "columnas", `Composición ambigua (${kids.length} elementos en fila o rejilla): el contenido se conserva en orden, una sección tras otra; la composición queda pendiente`, ctx.at());
    }
    // Contenedor sin estructura clara: se recorre su contenido en orden
    if (n.tag === "li" || n.tag === "nav" || n.tag === "header" || n.tag === "footer") note(ctx, "review", `<${n.tag}>`, `Elemento <${n.tag}> dentro del contenido: se conserva en orden como texto o enlaces`, ctx.at());
    flush();
    const inner = convertList(n.kids, ctx, depth, base + out.length);
    if (pendingAnchor && inner[0]) { inner[0] = withAnchor(inner[0], pendingAnchor); pendingAnchor = ""; }
    out.push(...inner);
  }
  flush();
  return out;
}

/** Analiza el HTML y devuelve los bloques y el informe de revisión. */
export function importHtml(source: string, opts: ImportOptions = {}): ImportResult {
  const src = String(source ?? "").slice(0, 500_000);
  const parsed = parseHtml(src);
  const fullDocument = /<\s*(html|body|!doctype)\b/i.test(src) || !!parsed.root.kids.find((k) => isEl(k) && (k.tag === "html" || k.tag === "body"));
  const base = cleanBase(opts.baseUrl) || cleanBase(parsed.head.base);
  const items: ImportItem[] = [];
  const discarded: string[] = [];
  let mainSource = "fragmento";
  let contentNodes: Node[] = parsed.root.kids;
  if (fullDocument || opts.mode === "page") {
    const body = find(parsed.root, (e) => e.tag === "body")[0] ?? parsed.root;
    const main = find(parsed.root, (e) => e.tag === "main" || e.attrs.role === "main")[0];
    if (main) {
      mainSource = main.tag === "main" ? "<main>" : '[role="main"]';
      for (const e of find(body, (x) => ["header", "nav", "footer", "aside"].includes(x.tag))) if (!find(main, (y) => y === e).length && !discarded.includes(e.tag)) discarded.push(e.tag);
      contentNodes = main.kids;
    } else if (fullDocument) {
      mainSource = "<body> sin cabecera, navegación ni pie";
      const keep = body.kids.filter((k) => !(isEl(k) && ["header", "nav", "footer", "aside"].includes(k.tag)));
      for (const k of body.kids) if (isEl(k) && ["header", "nav", "footer", "aside"].includes(k.tag) && !discarded.includes(k.tag)) discarded.push(k.tag);
      contentNodes = keep;
    }
  }
  const ctx: Ctx = { base, items, ids: new Set(), counters: { styled: 0, carousels: 0 }, curTop: 0, at: () => ctx.curTop };
  const blocks = convertList(contentNodes, ctx, 0);
  const total = blocks.length;
  items.forEach((i) => { if (i.at !== null && i.at >= total && !i.before) i.at = Math.max(0, total - 1); });
  const trimmed = blocks.slice(0, PAGE_LIMITS.blocks);
  if (blocks.length > trimmed.length) items.push({ level: "review", at: null, source: "documento", message: `Se importan los primeros ${PAGE_LIMITS.blocks} bloques; quedan ${blocks.length - trimmed.length} sin importar (límite de la página). Importa el resto como otra sección` });
  if (fullDocument) items.push({ level: "converted", at: null, source: mainSource, message: `Contenido principal: ${mainSource}${discarded.length ? `. No se importa: ${discarded.map((d) => `<${d}>`).join(", ")} (la cabecera y el pie los gestiona Studio)` : ""}` });
  if (parsed.scripts) items.push({ level: "review", at: null, source: "scripts", message: `${parsed.scripts} script(s) ignorados: no se ejecutan ni se importan. Si daban comportamiento (menús, animaciones, formularios), hay que rehacerlo con bloques de Studio` });
  if (parsed.styles.length || ctx.counters.styled) items.push({ level: "review", at: null, source: "estilos", message: `${parsed.styles.length ? `${parsed.styles.length} hoja(s) de estilo y ` : ""}${ctx.counters.styled} elemento(s) con clases o estilos propios: los colores, fondos, tipografías y espacios no se trasladan; ajústalos desde el inspector visual` });
  if (!trimmed.length) items.push({ level: "review", at: null, source: "documento", message: "No se encontró contenido que convertir" });
  // Reasigna identificadores nuevos y únicos (las anclas ya son únicas dentro de la importación)
  const firstTitle = trimmed.find((b) => b.type === "heading") as { data: { title: string } } | undefined;
  return { blocks: trimmed.map(refreshIds), items: orderItems(items), title: pageTitleOf(parsed, firstTitle?.data.title), fullDocument, main: { source: mainSource, discarded } };
}

function refreshIds(b: PageBlock): PageBlock {
  const out: PageBlock = { ...b, id: newBlockId() };
  if (out.type === "section") {
    return { ...out, data: { ...out.data, columns: out.data.columns.map((c) => ({ ...c, blocks: c.blocks.map(refreshIds) })) } } as PageBlock;
  }
  return out;
}
function orderItems(items: ImportItem[]): ImportItem[] {
  const rank = { replace: 0, review: 1, converted: 2 } as const;
  return [...items].sort((a, b) => (a.at ?? -1) - (b.at ?? -1) || rank[a.level] - rank[b.level]);
}
