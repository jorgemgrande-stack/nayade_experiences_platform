/**
 * Resumen de un bloque de código HTML para el panel Estructura (ST-27): el texto que se vería, sin el código de
 * <style>, <script> ni comentarios; si no hay texto (solo marcas o estilos) se describe lo que contiene.
 */
const ENTITIES: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'" };

export interface HtmlSummary {
  /** Texto visible (hasta `max` caracteres), vacío si no hay */
  text: string;
  /** Si no hay texto: qué hay (para decirlo con palabras) */
  kind: "empty" | "text" | "style" | "script" | "media" | "markup";
}

export function htmlSummary(html: string, max = 60): HtmlSummary {
  const src = String(html ?? "");
  if (!src.trim()) return { text: "", kind: "empty" };
  const visible = src
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(style|script|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|apos);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, " ")
    .trim();
  if (visible) return { text: visible.length > max ? `${visible.slice(0, max - 1)}…` : visible, kind: "text" };
  if (/<script\b/i.test(src)) return { text: "", kind: "script" };
  if (/<style\b/i.test(src)) return { text: "", kind: "style" };
  if (/<(img|video|audio|iframe|svg|picture|canvas)\b/i.test(src)) return { text: "", kind: "media" };
  return { text: "", kind: "markup" };
}
