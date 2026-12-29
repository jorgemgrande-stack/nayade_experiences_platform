/**
 * BE-05: formato parcial dentro de un titular. El titular con fragmentos se guarda en `titleRich` como HTML en línea
 * (solo span con estilo, negrita, cursiva, subrayado y saltos de línea) y SIEMPRE dentro del mismo H1-H6; `title` conserva el
 * texto plano equivalente (buscadores, agentes, conocimiento y páginas que no conocen el formato).
 * Funciones puras: las usan el servidor (saneado) y el editor.
 */

/** Etiquetas que admite un titular con formato. */
const TITLE_TAGS = "span|strong|em|b|i|u|br";

/** Del HTML ya saneado (lista blanca de páginas) deja solo las etiquetas en línea de un titular; los bloques pasan a saltos de línea. */
export function inlineTitleHtml(sanitized: string): string {
  let s = String(sanitized ?? "");
  s = s.replace(/<\/(p|div|h[1-6]|li|blockquote)>\s*<(p|div|h[1-6]|li|blockquote)\b[^>]*>/gi, "<br>");
  s = s.replace(new RegExp(`<(?!/?(?:${TITLE_TAGS})\\b)[^>]*>`, "gi"), "");
  s = s.replace(/<(?:br)\s*\/?>/gi, "<br>").replace(/^(?:\s*<br>)+|(?:<br>\s*)+$/gi, "");
  return s.trim();
}

/** ¿Lleva algún formato parcial (no es solo texto)? */
export const titleHasRuns = (html: string): boolean => new RegExp(`<(?:${TITLE_TAGS})\\b`, "i").test(html);

/** Texto plano de un titular con formato (los saltos de línea pasan a espacio). */
export function titleRunsText(html: string): string {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_m, n: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" })[n] ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escapa un texto plano para ponerlo como HTML (valor inicial del editor). */
export const titleTextToHtml = (t: string): string => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ─── Edición coherente de title / titleRich ───────────────────────────────────

/**
 * Cambia un campo de texto del titular dejando `title` y `titleRich` de acuerdo: escribir el formato por fragmentos actualiza el
 * texto plano, y escribir solo el texto plano descarta el formato anterior (si no, quedarían dos titulares distintos).
 */
export function setTitleField<T extends Record<string, unknown>>(data: T, key: string, value: string): T {
  if (key === "titleRich") return { ...data, titleRich: value, title: titleRunsText(value) };
  if (key === "title" && typeof data.titleRich === "string" && data.titleRich) {
    const { titleRich: _drop, ...rest } = data;
    return { ...rest, title: value } as T;
  }
  return { ...data, [key]: value };
}

// ─── Formato por tramo sin anidar (BE-05) ─────────────────────────────────────

interface Ch { t: string; style: Record<string, string>; mobile: string; strong: boolean; em: boolean; u: boolean }
type Tok = Ch | "br";
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Lee un `style` de fragmento a un mapa propiedad → valor. */
export function styleMap(raw: string): Record<string, string> {
  const m: Record<string, string> = {};
  for (const decl of raw.split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) m[decl.slice(0, i).trim().toLowerCase()] = decl.slice(i + 1).trim();
  }
  return m;
}

const STYLE_ORDER = ["color", "background-image", "font-size", "font-weight", "letter-spacing", "font-style", "text-decoration", "white-space"];
const styleText = (m: Record<string, string>) => STYLE_ORDER.filter((k) => m[k]).map((k) => `${k}:${m[k]}`).join(";");

/** HTML de titular → un elemento por carácter con el formato que le corresponde (los span anidados se aplanan; el interior manda). */
function tokenize(html: string): Tok[] {
  const out: Tok[] = [];
  const stack: Array<{ tag: string; style: Record<string, string>; mobile: string }> = [];
  const re = /<(\/?)([a-z]+)([^>]*)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[4] !== undefined) {
      const text = m[4].replace(/&(amp|lt|gt|quot|apos|#39);/g, (_x, n: string) => ENT[n]);
      const top = { style: {} as Record<string, string>, mobile: "", strong: false, em: false, u: false };
      for (const s of stack) {
        Object.assign(top.style, s.style);
        if (s.mobile) top.mobile = s.mobile;
        if (s.tag === "strong" || s.tag === "b") top.strong = true;
        if (s.tag === "em" || s.tag === "i") top.em = true;
        if (s.tag === "u") top.u = true;
      }
      for (const c of Array.from(text)) out.push({ t: c, style: { ...top.style }, mobile: top.mobile, strong: top.strong, em: top.em, u: top.u });
      continue;
    }
    const tag = m[2].toLowerCase();
    if (tag === "br") { if (!m[1]) out.push("br"); continue; }
    if (m[1]) { const i = stack.map((s) => s.tag).lastIndexOf(tag); if (i >= 0) stack.length = i; continue; }
    const st = /\sstyle="([^"]*)"/i.exec(m[3]);
    const cl = /\sclass="([^"]*)"/i.exec(m[3]);
    const mobile = (cl ? cl[1].split(/\s+/) : []).find((c) => /^be-m-/.test(c)) ?? "";
    stack.push({ tag, style: st ? styleMap(st[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&")) : {}, mobile });
  }
  return out;
}

const same = (a: Ch, b: Ch) => a.mobile === b.mobile && a.strong === b.strong && a.em === b.em && a.u === b.u && styleText(a.style) === styleText(b.style);

function serialize(toks: Tok[]): string {
  let out = "";
  let i = 0;
  while (i < toks.length) {
    const t = toks[i];
    if (t === "br") { out += "<br>"; i++; continue; }
    let j = i;
    let text = "";
    while (j < toks.length && toks[j] !== "br" && same(toks[j] as Ch, t)) text += (toks[j++] as Ch).t;
    let s = escText(text);
    if (t.u) s = `<u>${s}</u>`;
    if (t.em) s = `<em>${s}</em>`;
    if (t.strong) s = `<strong>${s}</strong>`;
    const st = styleText(t.style);
    const cls = [t.style["background-image"] ? "be-grad" : "", t.mobile === "be-m-nograd" && !t.style["background-image"] ? "" : t.mobile].filter(Boolean).join(" ");
    out += st || cls ? `<span${cls ? ` class="${cls}"` : ""}${st ? ` style="${st}"` : ""}>${s}</span>` : s;
    i = j;
  }
  return out;
}

/**
 * Aplica unas marcas al tramo de caracteres [start, end) de un titular, SIN anidar: cada carácter lleva su formato completo, así que
 * un color sólido sobre un trozo de un degradado parte el fragmento (el color se ve y el resto sigue con degradado) y un degradado
 * sobre un trozo con color lo sustituye. `style` y `mobile` vienen ya validados (`runStyle`, `runClass`); `null` quita las marcas del tramo.
 * Las posiciones cuentan caracteres de texto (los saltos de línea no cuentan, igual que `Range.toString()`).
 */
export function applyTitleMarks(html: string, start: number, end: number, marks: { style: string; mobile?: string } | null): string {
  const toks = tokenize(html);
  const add = marks ? styleMap(marks.style) : {};
  let pos = 0;
  for (const t of toks) {
    if (t === "br") continue;
    if (pos >= start && pos < end) {
      if (!marks) { t.style = {}; t.mobile = ""; }
      else {
        // Un color nuevo sin degradado quita el degradado; un degradado nuevo trae su propio color de respaldo
        if (add.color && !add["background-image"]) delete t.style["background-image"];
        Object.assign(t.style, add);
        if (add["background-image"] && !add.color) delete t.style.color;
        if (marks.mobile !== undefined && marks.mobile !== "") t.mobile = marks.mobile.split(/\s+/).find((c) => /^be-m-/.test(c)) ?? t.mobile;
        if (!t.style["background-image"] && t.mobile === "be-m-nograd") t.mobile = "";
      }
    }
    pos++;
  }
  return serialize(toks);
}
