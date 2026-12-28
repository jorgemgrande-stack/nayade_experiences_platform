/**
 * ES-013 — Iconos SVG propios, con saneado por LISTA BLANCA.
 *
 * No se «limpia» un SVG cualquiera: se reconstruye solo con formas y atributos de dibujo conocidos. Todo lo demás (scripts,
 * estilos, imágenes, enlaces, animaciones, `foreignObject`, entidades, referencias externas, manejadores `on…`) se descarta, y
 * un SVG roto o dudoso se rechaza entero. Además se pinta siempre como imagen (`<img src="data:…">`), donde un navegador no
 * ejecuta nada: dos barreras independientes. Funciones puras, sin dependencias.
 */

export const SVG_LIMITS = { chars: 20_000, elements: 300, depth: 12, attr: 8_000 } as const;

const ELEMENTS = new Set(["svg", "g", "path", "circle", "ellipse", "line", "polyline", "polygon", "rect", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "mask", "title", "desc", "use"]);

/** Atributos de dibujo admitidos (geometría y presentación). Nada de `style`, `class`, `on…` ni enlaces salvo `use` → #id. */
const ATTRS = new Set([
  "viewBox", "preserveAspectRatio", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "d", "points", "transform", "width", "height",
  "fill", "fill-opacity", "fill-rule", "clip-rule", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity",
  "opacity", "id", "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "spreadMethod", "clip-path", "mask", "clipPathUnits", "maskUnits", "vector-effect",
]);
const URL_ATTRS = new Set(["fill", "stroke", "clip-path", "mask"]);

/** Un sustituto UTF-16 suelto rompe encodeURIComponent (URIError) y no es texto válido. */
function hasLoneSurrogate(t: string): boolean {
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = t.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) i++;
      else return true;
    } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

export type SvgResult = { ok: true; svg: string; removed: string[] } | { ok: false; reason: string };

const ID_RE = /^[A-Za-z][\w-]{0,63}$/;
const ENTITY_RE = /&(?!(?:amp|lt|gt|quot|apos);)/;

function cleanValue(name: string, raw: string): string | null {
  const v = raw.trim();
  if (v.length > SVG_LIMITS.attr || /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) return null;
  if (ENTITY_RE.test(v)) return null;
  const low = v.toLowerCase();
  if (/javascript\s*:|vbscript\s*:|data\s*:|expression\s*\(|@import|\\/.test(low)) return null;
  if (low.includes("url(")) {
    // Solo referencias internas: url(#id), en los atributos que las admiten
    if (!URL_ATTRS.has(name)) return null;
    if (!/^url\(\s*#[A-Za-z][\w-]*\s*\)(\s+(none|#[0-9a-f]{3,8}|[a-z]+))?$/i.test(v)) return null;
  }
  if (name === "id" && !ID_RE.test(v)) return null;
  return v;
}

const esc = (v: string) => v.replace(/&(?!(?:amp|lt|gt|quot|apos);)/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Reconstruye un SVG seguro a partir del código pegado, o explica por qué no se puede. */
export function sanitizeSvg(input: unknown): SvgResult {
  if (typeof input !== "string") return { ok: false, reason: "El icono no es un texto" };
  let src = input.replace(/^\uFEFF/, "").trim();
  if (!src) return { ok: false, reason: "Pega el código del icono (empieza por <svg …>)" };
  if (hasLoneSurrogate(src)) return { ok: false, reason: "El icono contiene caracteres no válidos" };
  if (src.length > SVG_LIMITS.chars) return { ok: false, reason: `El icono es demasiado grande (máximo ${SVG_LIMITS.chars.toLocaleString("es")} caracteres)` };
  // Cabecera XML y comentarios sin valor: se quitan. Doctype, entidades, CDATA e instrucciones de proceso: se rechazan.
  src = src.replace(/^<\?xml[^>]*\?>\s*/i, "").replace(/<!--[\s\S]*?-->/g, "");
  if (/<!doctype|<!entity|<!\[cdata\[|<\?/i.test(src)) return { ok: false, reason: "El icono contiene declaraciones no permitidas (DOCTYPE, entidades o CDATA)" };
  if (!/^<svg[\s>/]/.test(src) || !/<\/svg\s*>$/.test(src) && !/\/>$/.test(src)) return { ok: false, reason: "El código debe empezar por <svg y terminar con </svg>" };

  const TOKEN = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=<>/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/g;
  const removed = new Set<string>();
  const out: string[] = [];
  const stack: { name: string; kept: boolean }[] = [];
  let elements = 0;
  let rootSeen = false;
  let rootDone = false;
  let viewBox = "";
  let wh: { w?: number; h?: number } = {};
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN.exec(src)) !== null) {
    if (m.index !== last) return { ok: false, reason: "El código del icono no se puede leer (marcas rotas)" };
    last = TOKEN.lastIndex;
    if (m[5] !== undefined) {
      // Texto: solo dentro de <title> y <desc> (y sin entidades raras); en el resto, solo espacios
      const inKept = stack.length > 0 && stack.every((s) => s.kept);
      const top = stack[stack.length - 1];
      if (inKept && top && (top.name === "title" || top.name === "desc")) {
        if (ENTITY_RE.test(m[5])) return { ok: false, reason: "El icono contiene entidades no permitidas" };
        out.push(m[5].replace(/[\u0000-\u001f]/g, " "));
      } else if (m[5].trim() && stack.length === 0) return { ok: false, reason: "Hay texto fuera del <svg>" };
      continue;
    }
    const closing = m[1] === "/";
    const rawName = m[2];
    const selfClosing = m[4] === "/";
    if (closing) {
      const top = stack.pop();
      if (!top || top.name !== rawName) return { ok: false, reason: "El código está mal cerrado (etiquetas desbalanceadas)" };
      if (top.kept) out.push(`</${top.name}>`);
      if (stack.length === 0) rootDone = true;
      continue;
    }
    if (rootDone) return { ok: false, reason: "Solo puede haber un <svg>" };
    if (stack.length >= SVG_LIMITS.depth) return { ok: false, reason: "El icono está demasiado anidado" };
    const parentKept = stack.length === 0 || stack[stack.length - 1].kept;
    const isRoot = stack.length === 0;
    if (isRoot && rawName !== "svg") return { ok: false, reason: "El código debe empezar por <svg" };
    if (!isRoot && rawName === "svg") {
      removed.add("svg anidado");
      if (!selfClosing) stack.push({ name: rawName, kept: false });
      continue;
    }
    const kept = parentKept && ELEMENTS.has(rawName);
    if (!ELEMENTS.has(rawName)) removed.add(`<${rawName}>`);
    if (kept && ++elements > SVG_LIMITS.elements) return { ok: false, reason: "El icono tiene demasiados elementos" };
    if (kept) {
      const attrs: string[] = [];
      const seen = new Set<string>();
      for (const a of Array.from(m[3].matchAll(/([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g))) {
        const name = a[1];
        const val = a[2] ?? a[3] ?? "";
        const isHref = name === "href" || name === "xlink:href";
        if (name === "xmlns" || name.startsWith("xmlns:") || name === "version") continue;
        if (isHref) {
          if (rawName === "use" && /^#[A-Za-z][\w-]{0,63}$/.test(val.trim())) {
            if (!seen.has("href")) { seen.add("href"); attrs.push(`href="${val.trim()}"`); }
          } else removed.add(`${name}="${val.slice(0, 30)}"`);
          continue;
        }
        if (!ATTRS.has(name) || seen.has(name)) {
          removed.add(name);
          continue;
        }
        const clean = cleanValue(name, val);
        if (clean === null) {
          removed.add(`${name}=…`);
          continue;
        }
        seen.add(name);
        if (isRoot) {
          if (name === "viewBox") {
            if (!/^-?\d+(\.\d+)?([ ,]+-?\d+(\.\d+)?){3}$/.test(clean)) return { ok: false, reason: "El viewBox del icono no es válido" };
            viewBox = clean.replace(/,/g, " ").replace(/\s+/g, " ");
          } else if (name === "width" || name === "height") {
            const n = Number.parseFloat(clean);
            if (Number.isFinite(n) && n > 0) wh = { ...wh, [name === "width" ? "w" : "h"]: n };
          } else if (name === "preserveAspectRatio") attrs.push(`${name}="${esc(clean)}"`);
          // En la raíz, el resto de atributos (fill, stroke…) sí valen: se heredan
          else attrs.push(`${name}="${esc(clean)}"`);
        } else if (rawName === "use" && (name === "x" || name === "y" || name === "width" || name === "height" || ATTRS.has(name))) attrs.push(`${name}="${esc(clean)}"`);
        else attrs.push(`${name}="${esc(clean)}"`);
      }
      if (isRoot) {
        rootSeen = true;
        if (!viewBox && wh.w && wh.h) viewBox = `0 0 ${wh.w} ${wh.h}`;
        if (!viewBox) return { ok: false, reason: "Falta el viewBox del icono (por ejemplo viewBox=\"0 0 24 24\")" };
        out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"${attrs.length ? ` ${attrs.join(" ")}` : ""}>`);
      } else out.push(`<${rawName}${attrs.length ? ` ${attrs.join(" ")}` : ""}${selfClosing ? "/" : ""}>`);
    }
    if (selfClosing) {
      if (isRoot) {
        // <svg/> vacío
        out.push("</svg>");
        rootDone = true;
      }
    } else stack.push({ name: rawName, kept });
  }
  if (last !== src.length) return { ok: false, reason: "El código del icono no se puede leer (marcas rotas)" };
  if (!rootSeen || stack.length > 0) return { ok: false, reason: "El código está incompleto" };
  const svg = out.join("");
  if (!/<(path|circle|ellipse|line|polyline|polygon|rect|use)[\s/>]/.test(svg)) return { ok: false, reason: "El icono no contiene ninguna forma que dibujar" };
  return { ok: true, svg, removed: Array.from(removed) };
}

/** `data:` URI para pintarlo en un `<img>`; `currentColor` se sustituye por el color elegido (#rrggbb), si lo hay. */
export function svgDataUri(svg: string, color?: string): string {
  const c = typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : "";
  const body = c ? svg.replace(/currentColor/gi, c) : svg;
  try {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(body)}`;
  } catch {
    return "";
  }
}
