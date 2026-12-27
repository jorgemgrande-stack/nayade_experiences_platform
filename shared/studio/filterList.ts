/**
 * Lista filtrable (CAP-06): modelo puro, sin React. Lo usan el bloque (editor, vista previa y web) y las pruebas.
 * Agnóstico del contenido: grupos, tipos y modalidades salen de lo que escribe o importa quien edita; no hay datos propios.
 */
import type { FilterListItem } from "../pageBlocks";

/** Texto para comparar: sin tildes (NFD), sin mayúsculas y con los espacios recogidos */
export const foldText = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Trozo de dirección legible y estable («Formación en línea» → «formacion-en-linea») */
export const slugify = (s: string): string => foldText(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** Prefijo de anclas admitido: minúsculas, números y guiones */
export const cleanAnchorPrefix = (v: unknown): string => (typeof v === "string" ? foldText(v).replace(/[^a-z0-9-]/g, "").slice(0, 30) : "");

export interface FlItem extends FilterListItem {
  /** Posición original (estable para las claves de React) */
  index: number;
  tagList: string[];
  hay: string;
}
export interface FlGroup { id: string; anchor: string; name: string; items: FlItem[] }
export interface FlModel { items: FlItem[]; groups: FlGroup[]; types: string[]; modes: string[] }
export interface FlFilters { q: string; type: string; mode: string }
export const NO_FILTERS: FlFilters = { q: "", type: "", mode: "" };

const splitTags = (s: string): string[] => s.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean);
const uniqueSorted = (vals: string[]): string[] => {
  const seen = new Map<string, string>();
  for (const v of vals) if (v && !seen.has(foldText(v))) seen.set(foldText(v), v);
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, "es"));
};

export function filterListModel(d: { items?: unknown; anchorPrefix?: unknown }): FlModel {
  const raw = Array.isArray(d.items) ? (d.items as Array<Partial<FilterListItem>>) : [];
  const prefix = cleanAnchorPrefix(d.anchorPrefix);
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const items: FlItem[] = raw
    .map((it, index) => {
      const base = { group: s(it.group), title: s(it.title), text: s(it.text), linkUrl: s(it.linkUrl), linkLabel: s(it.linkLabel), type: s(it.type), mode: s(it.mode), tags: s(it.tags) };
      const tagList = splitTags(base.tags);
      return { ...base, index, tagList, hay: foldText([base.title, base.text, base.group, base.type, base.mode, ...tagList].join(" ")) };
    })
    .filter((it) => it.title || it.text);
  const groups: FlGroup[] = [];
  const byKey = new Map<string, FlGroup>();
  const usedAnchors = new Set<string>();
  for (const it of items) {
    const key = foldText(it.group);
    let g = byKey.get(key);
    if (!g) {
      let slug = slugify(it.group) || "grupo";
      let anchor = prefix + slug;
      for (let n = 2; usedAnchors.has(anchor); n++) anchor = `${prefix}${slug}-${n}`;
      usedAnchors.add(anchor);
      g = { id: `g${groups.length}`, anchor, name: it.group, items: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.items.push(it);
  }
  return { items, groups, types: uniqueSorted(items.map((i) => i.type)), modes: uniqueSorted(items.map((i) => i.mode)) };
}

export const isFiltering = (f: FlFilters): boolean => !!(foldText(f.q) || f.type || f.mode);

/** ¿Pasa el elemento los filtros? Todas las palabras de la búsqueda deben aparecer (sin tildes ni mayúsculas) */
export function matchesItem(it: FlItem, f: FlFilters): boolean {
  if (f.type && foldText(it.type) !== foldText(f.type)) return false;
  if (f.mode && foldText(it.mode) !== foldText(f.mode)) return false;
  const words = foldText(f.q).split(" ").filter(Boolean);
  return words.every((w) => it.hay.includes(w));
}

export interface FlResult { groups: Array<FlGroup & { shown: FlItem[] }>; total: number; shown: number }
export function applyFilters(m: FlModel, f: FlFilters): FlResult {
  const groups = m.groups.map((g) => ({ ...g, shown: g.items.filter((it) => matchesItem(it, f)) }));
  return { groups, total: m.items.length, shown: groups.reduce((n, g) => n + g.shown.length, 0) };
}

/** Valor de la dirección → opción existente (sin tildes ni mayúsculas); si no hay, nada */
export const pickOption = (options: string[], raw: string | null): string => (raw ? options.find((o) => foldText(o) === foldText(raw)) ?? "" : "");

export function filtersFromSearch(search: string, m: FlModel): FlFilters {
  const p = new URLSearchParams(search);
  return { q: (p.get("q") ?? "").slice(0, 100), type: pickOption(m.types, p.get("tipo")), mode: pickOption(m.modes, p.get("modalidad")) };
}

/** Aplica los filtros a una dirección conservando el resto de parámetros */
export function searchWithFilters(search: string, f: FlFilters): string {
  const p = new URLSearchParams(search);
  const set = (k: string, v: string) => (v ? p.set(k, v) : p.delete(k));
  set("q", f.q.trim());
  set("tipo", f.type);
  set("modalidad", f.mode);
  const out = p.toString();
  return out ? `?${out}` : "";
}

/** Paginación: muestra solo los primeros `n` elementos (de todos los grupos, en orden). `hidden`: cuántos quedan por mostrar. */
export function limitResult(r: FlResult, n: number): FlResult & { hidden: number } {
  if (!Number.isFinite(n) || n <= 0) return { ...r, hidden: 0 };
  let left = n;
  const groups = r.groups.map((g) => { const shown = g.shown.slice(0, Math.max(0, left)); left -= shown.length; return { ...g, shown }; });
  const shown = groups.reduce((t, g) => t + g.shown.length, 0);
  return { groups, total: r.total, shown, hidden: r.shown - shown };
}
