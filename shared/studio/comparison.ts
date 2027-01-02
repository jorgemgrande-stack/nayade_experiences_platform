/**
 * Comparador avanzado (CAP-05): modelo común del bloque `comparison` para el servidor (normalización), el editor, la vista previa
 * y la web publicada. Un bloque antiguo (`plan1..3` + filas con `a`, `b`, `c`) se lee como columnas sin perder nada.
 *
 * Lo enlazado al catálogo sigue la regla de oro de `priceRef`: una columna con referencia NUNCA pinta un precio escrito a mano.
 * Solo el precio es enlazable hoy: la proyección publicada no expone límites ni cuotas, así que esos valores se escriben a mano.
 */
export const CMP_VALUE_KEYS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
export const CMP_MAX_COLS = CMP_VALUE_KEYS.length;
export const CMP_MAX_ROWS = 120;
export const CMP_MAX_KEY_DIFFS = 8;
export type CmpValueKey = (typeof CMP_VALUE_KEYS)[number];

/** Botón al pie de una columna: solo existe con texto y destino. */
export interface CmpCta { label: string; url: string; style: "outline" | "primary" | "link" }
export interface CmpCol { name: string; summary: string; highlighted: boolean; ref: Record<string, unknown>; cta: CmpCta | null }
export type CmpRowKind = "text" | "price" | "group";
/** `anchor`: ancla propia de la fila (ya limpia y única); vacía = la derivada del bloque y la posición (`cmpAnchor`) */
export interface CmpRow { index: number; kind: CmpRowKind; feature: string; keyDiff: boolean; cells: string[]; anchor: string; /** Se queda a la vista aunque su grupo esté plegado */ pin: boolean }
/** `fold`: el grupo se puede plegar (de serie sí). `note`: texto breve junto al nombre del grupo. */
export interface CmpSection { id: number; name: string | null; rows: CmpRow[]; fold: boolean; note: string }
export interface CmpModel { cols: CmpCol[]; sections: CmpSection[]; keyDiffs: CmpRow[]; hasGroups: boolean; rowCount: number }

import { cleanAnchor } from "./anchors";

const s = (v: unknown) => (typeof v === "string" ? v : "");
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});

/** Columnas del bloque antiguo: las opciones con nombre, y cada fila recoge su valor en la posición nueva. */
export function migrateLegacyComparison(d: Rec): { cols: Rec[]; rows: Rec[] } {
  const legacy = (["plan1", "plan2", "plan3"] as const).map((k, i) => ({ name: s(d[k]).trim(), from: CMP_VALUE_KEYS[i] })).filter((p) => p.name);
  const rows = (Array.isArray(d.rows) ? d.rows : []).map((r) => {
    const row = rec(r);
    const out: Rec = { ...row };
    for (const k of CMP_VALUE_KEYS) delete out[k];
    legacy.forEach((p, i) => { out[CMP_VALUE_KEYS[i]] = s(row[p.from]); });
    return out;
  });
  return { cols: legacy.map((p) => ({ name: p.name })), rows };
}

export const cmpKind = (r: Rec): CmpRowKind => (r.kind === "group" ? "group" : r.kind === "price" ? "price" : "text");
const norm = (v: string) => v.trim().toLowerCase();

/** Una fila difiere si no todas las columnas dicen lo mismo. Una fila de precio enlazado cuenta siempre como diferencia. */
export function rowDiffers(row: CmpRow): boolean {
  if (row.kind === "price") return true;
  if (row.cells.length < 2) return false;
  return new Set(row.cells.map(norm)).size > 1;
}

export function comparisonModel(d: Rec): CmpModel {
  const source = Array.isArray(d.cols) ? { cols: d.cols as unknown[], rows: Array.isArray(d.rows) ? (d.rows as unknown[]) : [] } : migrateLegacyComparison(d);
  const cols: CmpCol[] = source.cols.slice(0, CMP_MAX_COLS).map((c) => {
    const o = rec(c);
    const label = s(o.ctaLabel).trim();
    const url = s(o.ctaUrl).trim();
    const style = o.ctaStyle === "primary" || o.ctaStyle === "link" ? o.ctaStyle : "outline";
    return { name: s(o.name).trim(), summary: s(o.summary).trim(), highlighted: o.highlighted === "on", ref: o, cta: label && url ? { label, url, style } : null };
  });
  const sections: CmpSection[] = [];
  let current: CmpSection = { id: 0, name: null, rows: [], fold: false, note: "" };
  const flush = () => { if (current.name !== null || current.rows.length) sections.push(current); };
  let hasGroups = false;
  source.rows.forEach((raw, index) => {
    const r = rec(raw);
    const kind = cmpKind(r);
    if (kind === "group") {
      flush();
      hasGroups = true;
      current = { id: sections.length + 1, name: s(r.feature).trim() || "—", rows: [], fold: r.fold !== "off", note: s(r.note).trim() };
      return;
    }
    current.rows.push({ index, kind, feature: s(r.feature).trim(), keyDiff: r.key === "on", cells: cols.map((_, i) => s(r[CMP_VALUE_KEYS[i]])), anchor: cleanAnchor(r.anchor), pin: r.pin === "on" });
  });
  flush();
  const all = sections.flatMap((x) => x.rows);
  // Dos filas con la misma ancla propia: la segunda lleva «-2», «-3»… (siguen siendo estables mientras no se reordenen las repetidas)
  const seen = new Set<string>();
  for (const row of all) {
    if (!row.anchor) continue;
    let a = row.anchor;
    for (let n = 2; seen.has(a); n++) a = `${row.anchor.slice(0, 36)}-${n}`;
    seen.add(a);
    row.anchor = a;
  }
  return { cols, sections, keyDiffs: all.filter((r) => r.keyDiff).slice(0, CMP_MAX_KEY_DIFFS), hasGroups, rowCount: all.length };
}

/** Tipo de contenido de una celda de texto. */
export type CellKind = "yes" | "no" | "partial" | "empty" | "text";
const YES = ["sí", "si", "x", "✓", "ja", "yes"];
const NO = ["no", "-", "–", "—", "nein", "ausente"];
const PARTIAL = ["parcial", "~", "teilweise", "partial"];
export function cellKind(value: string): CellKind {
  const v = norm(value);
  if (!v) return "empty";
  if (YES.includes(v)) return "yes";
  if (NO.includes(v)) return "no";
  if (PARTIAL.includes(v)) return "partial";
  return "text";
}

/** Identificador de ancla de una fila sin ancla propia (depende del bloque y de la posición de la fila). */
export const cmpAnchor = (blockId: string, rowIndex: number) => `cmp-${blockId.replace(/[^a-zA-Z0-9_-]/g, "")}-f${rowIndex + 1}`;

/** Ancla efectiva de una fila: la propia (legible, p. ej. `#hotel-net-pms`) o, si no tiene, la derivada de la posición. */
export const rowAnchor = (blockId: string, row: Pick<CmpRow, "index" | "anchor">) => row.anchor || cmpAnchor(blockId, row.index);
