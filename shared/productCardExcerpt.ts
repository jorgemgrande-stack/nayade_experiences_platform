/**
 * Resumen comercial de un producto para su tarjeta (tienda, bloque «Productos» de la web). Función pura, sin React.
 *
 * - Si la descripción corta ya es un resumen (frase de cierta longitud), es el cuerpo y no hay línea previa.
 * - Si solo es una línea breve de categoría o nivel («Quantum Healer Training · Stufe 4.»), va como línea previa y el
 *   cuerpo es un extracto de la descripción pública: texto plano, cortado en un final de frase o de palabra, con
 *   puntos suspensivos si se ha recortado. Sin descripción, la tarjeta queda como antes (solo la línea corta).
 *
 * Nunca inventa texto: todo sale de los campos del producto, en el idioma en que lleguen (la descripción larga solo
 * llega traducida en los idiomas adicionales).
 */
export interface ProductCardExcerpt {
  /** Línea breve previa al cuerpo (categoría, nivel…), o null si la descripción corta ya es el cuerpo */
  kicker: string | null;
  /** Texto del resumen, o null si no hay nada que enseñar */
  body: string | null;
}

/** A partir de esta longitud la descripción corta se considera un resumen y no una línea de categoría. */
export const SHORT_AS_SUMMARY_MIN = 80;
/** Longitud máxima del extracto de la descripción (unas 3 líneas en una tarjeta). */
export const EXCERPT_MAX = 170;

const clean = (s: string | null | undefined) =>
  (s ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Extracto de un texto largo: entero si cabe; si no, hasta el último final de frase o, en su defecto, de palabra. */
export function excerptOf(text: string | null | undefined, max = EXCERPT_MAX): string | null {
  const t = clean(text);
  if (!t) return null;
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  // Final de frase (. ! ? …) seguido de espacio, lo más tarde posible pero con al menos media longitud
  let cut = -1;
  const re = /[.!?…](?=\s)/g;
  for (let m = re.exec(head); m; m = re.exec(head)) if (m.index + 1 >= max * 0.5) cut = m.index + 1;
  if (cut > 0) return head.slice(0, cut).trim();
  const space = head.lastIndexOf(" ");
  const word = (space > max * 0.5 ? head.slice(0, space) : head.slice(0, max)).replace(/[\s,;:·–-]+$/, "");
  return `${word}…`;
}

export function productCardExcerpt(shortDescription: string | null | undefined, description: string | null | undefined): ProductCardExcerpt {
  const short = clean(shortDescription);
  if (short.length >= SHORT_AS_SUMMARY_MIN) return { kicker: null, body: short };
  const body = excerptOf(description);
  if (!short) return { kicker: null, body };
  // La línea corta ya está contenida al principio de la descripción: no se repite
  if (body && body.toLowerCase().startsWith(short.replace(/[.\s]+$/, "").toLowerCase())) return { kicker: null, body };
  return { kicker: short, body };
}

/** Longitud máxima del extracto en texto plano de la descripción pública que viaja a la web en listados (tarjetas de convocatorias). */
export const PUBLIC_DESCRIPTION_EXCERPT_MAX = 400;
