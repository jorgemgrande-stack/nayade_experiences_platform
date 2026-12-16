/**
 * Bloque «Código HTML»: CSS acotada al propio bloque.
 *
 * El fragmento puede traer su `<style>` y atributos `style`: se conservan SOLO si son seguros y se aplican únicamente
 * dentro del bloque (cada selector se antepone con el ámbito del bloque; `html`, `body` y `:root` pasan a ser el propio
 * bloque). Así el aspecto del fragmento se conserva sin tocar a los bloques vecinos ni al resto de la página.
 *
 * Lo que NO se admite (y se avisa): recursos (`url()`, `@import`, `@font-face`), `@keyframes` y otras reglas @ globales,
 * posicionamiento fijo o pegajoso (taparía la web), apilado (`z-index`), escapes con barra invertida, `expression()`,
 * `behavior`, `-moz-binding` y cualquier `<`.
 */

export const HTML_CSS_MAX = 20_000;
const MAX_RULES = 300;

export interface CssResult { css: string; removed: string[] }

const BAD_VALUE = /url\s*\(|expression\s*\(|javascript:|vbscript:|data:|-moz-binding|behavior\s*:|@import|[\\<]/i;
const BAD_PROP = /^(z-index|behavior|-moz-binding)$/i;
const PROP_RE = /^(--[\w-]{1,60}|[a-z-]{2,60})$/i;

/** Parte `src` por `sep` ignorando lo que va entre comillas o paréntesis. */
function splitTop(src: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let cur = "";
  for (const ch of src) {
    if (quote) { cur += ch; if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

/** Declaraciones permitidas de un bloque `a:b;c:d` (o de un atributo style). */
export function sanitizeDeclarations(src: string, note: (k: string) => void = () => {}): string {
  const out: string[] = [];
  for (const raw of splitTop(src, ";")) {
    const d = raw.trim();
    if (!d) continue;
    const i = d.indexOf(":");
    if (i < 1) continue;
    const prop = d.slice(0, i).trim();
    const value = d.slice(i + 1).trim();
    if (!PROP_RE.test(prop) || !value) continue;
    if (BAD_PROP.test(prop)) { note(`propiedad ${prop.toLowerCase()}`); continue; }
    if (BAD_VALUE.test(value)) { note(/url\s*\(|@import|data:/i.test(value) ? "recursos externos en CSS (url(), @import)" : "valores de CSS no permitidos"); continue; }
    if (/^position$/i.test(prop) && /fixed|sticky/i.test(value)) { note("posición fija o pegajosa (position: fixed/sticky)"); continue; }
    out.push(`${prop.toLowerCase().startsWith("--") ? prop : prop.toLowerCase()}:${value.replace(/\s+/g, " ")}`);
  }
  return out.join(";");
}

function scopeSelector(sel: string, scope: string | null): string | null {
  const s = sel.trim();
  if (!s || /[{}<]/.test(s) || /\\/.test(s)) return null;
  if (scope === null) return s;
  const root = /^(?:html|body|:root)(?![\w-])/i.exec(s);
  if (root) return scope + s.slice(root[0].length);
  return `${scope} ${s}`;
}

/** Cierre de la llave que abre en `from` (la llave de apertura está en `from`), o -1. */
function matching(src: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (quote) { if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "{") depth++;
    if (ch === "}") { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/**
 * Sanea un CSS y, con `scope`, lo acota a ese selector (p. ej. `[data-html-scope="b1"]`). Sin `scope` devuelve el CSS
 * limpio con sus selectores tal cual (es lo que se guarda).
 */
export function sanitizeCss(input: string, scope: string | null): CssResult {
  const counts = new Map<string, number>();
  const note = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  let src = String(input ?? "");
  if (src.length > HTML_CSS_MAX) { src = src.slice(0, HTML_CSS_MAX); note("CSS por encima del límite de 20 000 caracteres"); }
  src = src.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "").replace(/<!--|-->/g, "");
  let rules = 0;
  const walk = (text: string, inMedia: boolean): string => {
    let out = "";
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (i >= text.length) break;
      // Prólogo hasta `{` o `;` (fuera de comillas y paréntesis)
      let j = i;
      let quote = "";
      let par = 0;
      for (; j < text.length; j++) {
        const ch = text[j];
        if (quote) { if (ch === quote) quote = ""; continue; }
        if (ch === '"' || ch === "'") { quote = ch; continue; }
        if (ch === "(") par++;
        if (ch === ")") par = Math.max(0, par - 1);
        if (par === 0 && (ch === "{" || ch === ";")) break;
      }
      const prelude = text.slice(i, j).trim();
      if (j >= text.length) break;
      if (text[j] === ";") { if (prelude.startsWith("@")) note(`reglas @${/^@([\w-]+)/.exec(prelude)?.[1] ?? ""}`); i = j + 1; continue; }
      const end = matching(text, j);
      if (end === -1) break;
      const body = text.slice(j + 1, end);
      i = end + 1;
      if (prelude.startsWith("@")) {
        const name = (/^@([\w-]+)/.exec(prelude)?.[1] ?? "").toLowerCase();
        if ((name === "media" || name === "supports") && !inMedia && !BAD_VALUE.test(prelude)) {
          const inner = walk(body, true);
          if (inner) out += `${prelude.replace(/\s+/g, " ")}{${inner}}`;
        } else note(name === "keyframes" || name === "-webkit-keyframes" ? "animaciones (@keyframes)" : name === "font-face" ? "tipografías propias (@font-face)" : `reglas @${name}`);
        continue;
      }
      if (++rules > MAX_RULES) { note(`más de ${MAX_RULES} reglas`); break; }
      const sels = splitTop(prelude, ",").map((s) => scopeSelector(s, scope)).filter((s): s is string => !!s);
      if (!sels.length) { note("selectores no válidos"); continue; }
      const decls = sanitizeDeclarations(body, note);
      if (decls) out += `${sels.join(",")}{${decls}}`;
    }
    return out;
  };
  const css = walk(src, false);
  return { css, removed: Array.from(counts.entries()).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)) };
}
