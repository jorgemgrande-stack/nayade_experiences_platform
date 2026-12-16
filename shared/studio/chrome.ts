/**
 * Elephant Studio: partes de la cabecera y del pie (logotipo, navegación, teléfono, botón y enlaces del pie).
 *
 * Son ajustes de toda la web, no de una página: se guardan junto a la configuración de «Cabecera y pie»
 * (`site_chrome_parts`, un JSON con la misma forma que las partes de un bloque) y se aplican a todas las páginas con una
 * hoja de estilos generada solo de listas cerradas. Sin ajustes propios no se genera nada: la web se ve igual que antes.
 */
import { normalizeParts, partCssWith, type PartStyles } from "./parts";

export const CHROME_SETTING = "site_chrome_parts";
export const CHROME_STYLE_ID = "site-chrome-parts";
export const CHROME_MAX_LENGTH = 2000;

/** Elementos de cada parte (los mismos que ve la persona en el lienzo); el orden es el de prioridad al seleccionar. */
export const CHROME_PARTS: ReadonlyArray<{ key: string; area: "header" | "footer"; label: string; items: string }> = [
  { key: "headerCta", area: "header", label: "Botón de la cabecera", items: "header [data-chrome=\"cta\"]" },
  { key: "headerPhone", area: "header", label: "Teléfono de la cabecera", items: "header a[href^=\"tel:\"]" },
  { key: "headerNav", area: "header", label: "Navegación de la cabecera", items: "header nav a, header nav button, header [data-chrome=\"nav\"]" },
  { key: "headerLogo", area: "header", label: "Logotipo de la cabecera", items: "header img" },
  { key: "footerContact", area: "footer", label: "Contacto del pie", items: "footer a[href^=\"tel:\"], footer a[href^=\"mailto:\"]" },
  { key: "footerLinks", area: "footer", label: "Enlaces del pie", items: "footer nav a, footer nav a span, footer nav button" },
];

const BY_KEY = new Map(CHROME_PARTS.map((p) => [p.key, p]));

/** Valor guardado (texto JSON) → partes válidas; lo desconocido se descarta. */
export function parseChromeParts(raw: unknown): PartStyles | undefined {
  let v: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim() || raw.length > CHROME_MAX_LENGTH) return undefined;
    try { v = JSON.parse(raw); } catch { return undefined; }
  }
  const parts = normalizeParts(v);
  if (!parts) return undefined;
  const out: PartStyles = {};
  for (const [k, p] of Object.entries(parts)) if (BY_KEY.has(k)) { const { hidden: _h, ...rest } = p; if (Object.keys(rest).length) out[k] = rest; }
  return Object.keys(out).length ? out : undefined;
}

export const serializeChromeParts = (parts: PartStyles | undefined): string => (parts && Object.keys(parts).length ? JSON.stringify(parts) : "");

/** La hoja de estilos de las partes de cabecera y pie ("" si no hay ajustes). */
export function chromeCss(parts: PartStyles | undefined): string {
  if (!parts) return "";
  return partCssWith(parts, (key) => {
    const def = BY_KEY.get(key);
    if (!def) return null;
    const sel = `:is(${def.items})`;
    return { sel, btn: sel };
  });
}

/** ¿Qué parte de la cabecera o del pie es este elemento? (para seleccionarla en el lienzo) */
export function chromePartOf(el: Element | null): string | null {
  if (!el?.closest) return null;
  for (const p of CHROME_PARTS) if (el.closest(p.items)) return p.key;
  return null;
}

/** Escribe los ajustes en el HTML que sirve el servidor: la cabecera y el pie se ven así desde el primer renderizado. */
export function applyChromeHtml(html: string, parts: PartStyles | undefined): string {
  const css = chromeCss(parts);
  return css ? html.replace(/<\/head>/, () => `<style id="${CHROME_STYLE_ID}">${css}</style></head>`) : html;
}
