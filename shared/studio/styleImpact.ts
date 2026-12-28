/**
 * ES-027 — Panel de impacto del estilo global: qué pasa con las páginas cuando se cambia la paleta de la web.
 * Funciones puras (solo lectura): contraste de la paleta guardada y cuántos bloques siguen el estilo global frente a los que
 * llevan colores o tipografía propios (esos NO cambian con el estilo global).
 */
import { contrastOf, textOn, type SiteAppearance } from "../siteAppearance";

export type ContrastLevel = "aaa" | "aa" | "large" | "fail";

export interface ContrastRow {
  /** Identificador estable de la pareja (el cliente lo traduce). */
  id: "text" | "muted" | "accent" | "accentButton" | "header" | "footer";
  ratio: number;
  level: ContrastLevel;
}

export const contrastLevel = (ratio: number): ContrastLevel => (ratio >= 7 ? "aaa" : ratio >= 4.5 ? "aa" : ratio >= 3 ? "large" : "fail");

/** Parejas de colores de la paleta guardada con su contraste WCAG. Solo las que están definidas (el resto usa los colores de serie). */
export function paletteContrast(a: SiteAppearance | null): ContrastRow[] {
  if (!a) return [];
  const bg = a.bg ?? "#ffffff";
  const rows: ContrastRow[] = [];
  const add = (id: ContrastRow["id"], fg: string | null | undefined, back: string | null | undefined) => {
    if (!fg || !back) return;
    const ratio = Math.round(contrastOf(fg, back) * 100) / 100;
    rows.push({ id, ratio, level: contrastLevel(ratio) });
  };
  add("text", a.text, bg);
  add("muted", a.muted, bg);
  add("accent", a.accent, bg);
  if (a.accent) add("accentButton", textOn(a.accent), a.accent);
  add("header", a.headerText, a.headerBg ?? bg);
  add("footer", a.footerText, a.footerBg ?? bg);
  return rows;
}

export interface StyleUsage {
  pages: number;
  blocks: number;
  /** Bloques que siguen el estilo global (sin colores ni tipografía propios). */
  following: number;
  /** Bloques con fondo, texto o acento propios: no cambian con el estilo global. */
  ownColors: number;
  /** Bloques con tipografía propia. */
  ownFonts: number;
  /** Páginas con un «Color de acento de la página» propio. */
  pageAccents: string[];
  /** Las páginas con más bloques propios (para revisarlas primero). */
  mostOverridden: Array<{ slug: string; own: number; total: number }>;
}

interface Node { type?: string; data?: Record<string, unknown>; style?: Record<string, unknown> }
const isNode = (v: unknown): v is Node => !!v && typeof v === "object" && !Array.isArray(v);
const filled = (v: unknown) => typeof v === "string" && v.trim() !== "" && v !== "auto";

/** Recorre los bloques, también los de dentro de secciones (columnas) y de ventanas emergentes. */
function walk(blocks: unknown, visit: (b: Node) => void, depth = 0): void {
  if (!Array.isArray(blocks) || depth > 8) return;
  for (const b of blocks) {
    if (!isNode(b)) continue;
    visit(b);
    const d = b.data;
    if (d && Array.isArray(d.columns)) for (const col of d.columns) walk(col, visit, depth + 1);
    if (d && Array.isArray(d.blocks)) walk(d.blocks, visit, depth + 1);
  }
}

export function styleUsage(pages: ReadonlyArray<{ slug: string; blocks: unknown }>): StyleUsage {
  const out: StyleUsage = { pages: pages.length, blocks: 0, following: 0, ownColors: 0, ownFonts: 0, pageAccents: [], mostOverridden: [] };
  for (const p of pages) {
    let total = 0;
    let own = 0;
    walk(p.blocks, (b) => {
      if (b.type === "page_accent") {
        if (filled(b.data?.color) && !out.pageAccents.includes(p.slug)) out.pageAccents.push(p.slug);
        return;
      }
      if (b.type === "floating") return;
      total++;
      const s = b.style ?? {};
      const colors = (s.background === "color" && filled(s.bgColor)) || filled(s.textColor) || filled(s.accentColor);
      const fonts = filled(s.headingFont) || filled(s.textFont);
      if (colors) out.ownColors++;
      if (fonts) out.ownFonts++;
      if (colors || fonts) own++;
    });
    out.blocks += total;
    out.following += total - own;
    if (own) out.mostOverridden.push({ slug: p.slug, own, total });
  }
  out.mostOverridden.sort((a, b) => b.own - a.own || a.slug.localeCompare(b.slug));
  out.mostOverridden = out.mostOverridden.slice(0, 5);
  out.pageAccents.sort();
  return out;
}
