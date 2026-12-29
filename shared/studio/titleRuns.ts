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
