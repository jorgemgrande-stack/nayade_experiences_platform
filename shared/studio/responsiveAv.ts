/**
 * Elephant Studio ES-047: responsive avanzado. Parte pura (sin DOM):
 *  - de dónde viene cada valor de un ajuste por dispositivo (propio, heredado de la base, del ajuste móvil anterior o de serie);
 *  - clasificación de desbordes: error o intencionado (desplazamiento propio del elemento o marcado por el usuario), con la
 *    causa probable y el ancho en que ocurre;
 *  - resumen de un informe de desbordes medido a varios anchos.
 */
import { DEVICES, type Device, type PageBlock } from "../pageBlocks";
import { DEVICE_PROPS, isOverflowOk, ownValue, inheritedValue, type DeviceProp, type Responsive } from "./responsive";
import { deviceForWidth } from "./previewWidth";
import { getActiveBreakpoints } from "./siteBreakpoints";
import { OVERFLOW_TOLERANCE, type OverflowKind, type OverflowSample } from "./overflow";

type AnyBlock = PageBlock & { responsive?: Responsive };

// ─── Herencia visible ────────────────────────────────────────────────────────

/** `own` = valor propio de este dispositivo; `legacyMobile` = ajuste móvil anterior (mobileAlign/mobileSpacing); `base` = valor común; `default` = de serie. */
export type ValueSource = "own" | "legacyMobile" | "base" | "default";
export interface ValueOrigin {
  source: ValueSource;
  value: string;
  /** Dispositivos que tienen valor propio para esta propiedad (para mostrar cuáles se han personalizado) */
  ownIn: Device[];
}

export function valueOrigin(block: AnyBlock, prop: DeviceProp, device: Device): ValueOrigin {
  const ownIn = DEVICES.filter((d) => ownValue(block, prop, d) !== undefined);
  const own = ownValue(block, prop, device);
  if (own !== undefined) return { source: "own", value: own, ownIn };
  const value = inheritedValue(block, prop, device);
  const base = inheritedValue(block, prop, "desktop");
  if (device === "mobile" && value !== base) return { source: "legacyMobile", value, ownIn };
  const hasBase = block.responsive?.all?.[prop] !== undefined || (block.style as Record<string, unknown> | undefined)?.[prop] !== undefined;
  return { source: hasBase ? "base" : "default", value, ownIn };
}

/** Ajustes propios de un bloque por dispositivo: para el resumen «qué he personalizado». */
export function ownSummary(block: AnyBlock): Record<Device, DeviceProp[]> {
  const out: Record<Device, DeviceProp[]> = { desktop: [], tablet: [], mobile: [] };
  for (const d of DEVICES) for (const p of DEVICE_PROPS) if (ownValue(block, p, d) !== undefined) out[d].push(p);
  return out;
}

/** Dispositivo que se aplica a un ancho y su rango (con los cortes activos del sitio; por defecto 767 / 1023). */
export function widthRange(width: number): { device: Device; from: number; to: number | null } {
  const device = deviceForWidth(width);
  const bp = getActiveBreakpoints();
  return device === "mobile" ? { device, from: 0, to: bp.tablet - 1 } : device === "tablet" ? { device, from: bp.tablet, to: bp.desktop - 1 } : { device, from: bp.desktop, to: null };
}

// ─── Desbordes clasificados ──────────────────────────────────────────────────

/** Causa probable, deducida de la etiqueta del elemento que sobresale. */
export type OverflowCause = "heading" | "text" | "image" | "table" | "media" | "box" | "unknown";
/** Propiedad del inspector que probablemente lo arregla (si hay una). */
export const CAUSE_PROP: Partial<Record<OverflowCause, DeviceProp>> = { heading: "headingSize", text: "textSize" };

export function causeOf(tag: string | undefined): OverflowCause {
  const t = (tag ?? "").toLowerCase();
  if (/^h[1-6]$/.test(t)) return "heading";
  if (["p", "li", "blockquote", "span", "a", "label", "figcaption", "button"].indexOf(t) >= 0) return "text";
  if (t === "img" || t === "picture" || t === "svg") return "image";
  if (t === "table") return "table";
  if (t === "iframe" || t === "video" || t === "canvas") return "media";
  if (t === "div" || t === "section" || t === "ul" || t === "ol" || t === "form") return "box";
  return "unknown";
}

/** `error` = hay que revisarlo; `auto` = el elemento hace scroll a propósito (carrusel, tabla); `marked` = el usuario lo marcó como intencionado. */
export type OverflowIntent = "error" | "auto" | "marked";
export interface ClassifiedOverflow {
  blockId: string;
  kind: OverflowKind;
  by: number;
  intent: OverflowIntent;
  cause: OverflowCause;
  prop?: DeviceProp;
  tag?: string;
  /** Solo en `overlap`: el otro bloque que se pisa con `blockId` */
  other?: string;
  /** Ancho del lienzo en que se midió */
  width: number;
  device: Device;
}
export interface TaggedSample extends OverflowSample { tag?: string }

/**
 * Como `overflowIssues`, pero conserva los desbordes intencionados (marcados como tales) y añade causa y ancho.
 * `intentional` = identificadores de bloque marcados por el usuario.
 */
export function classifyOverflow(samples: TaggedSample[], viewport: number, pageScrollWidth: number, intentional: string[], width: number = viewport): ClassifiedOverflow[] {
  samples = samples.filter((s) => !s.hidden); // BE-11: sr-only no cuenta
  const device = deviceForWidth(width);
  const out: Record<string, ClassifiedOverflow> = {};
  const put = (s: TaggedSample | null, blockId: string, kind: OverflowKind, by: number, auto: boolean) => {
    const intent: OverflowIntent = auto ? "auto" : intentional.indexOf(blockId) >= 0 ? "marked" : "error";
    const cause = causeOf(s?.tag);
    const k = `${blockId}|${kind}|${intent}`;
    if (out[k] && out[k].by >= by) return;
    out[k] = { blockId, kind, by, intent, cause, prop: CAUSE_PROP[cause], tag: s?.tag, width, device };
  };
  const pageBy = Math.round(pageScrollWidth - viewport);
  let culprit = false;
  if (pageBy > OVERFLOW_TOLERANCE) {
    for (const s of samples) {
      const by = Math.round(s.right - viewport);
      if (!s.scrolls && by > OVERFLOW_TOLERANCE) { put(s, s.blockId, "outside", by, false); culprit = true; }
    }
    if (!culprit) put(null, "", "page", pageBy, false);
  }
  for (const s of samples) {
    const inner = Math.round(s.scrollWidth - s.width);
    if (inner > OVERFLOW_TOLERANCE && s.width > 0) put(s, s.blockId, "block", inner, s.scrolls);
    if (s.distorted) put(s, s.blockId, "distorted", 0, false);
  }
  return Object.keys(out).map((k) => out[k]).sort((a, b) => b.by - a.by);
}

/** Identificadores de los bloques marcados como «desborde intencionado» (recorre también las columnas de las secciones). */
export function intentionalIds(blocks: PageBlock[]): string[] {
  const ids: string[] = [];
  const walk = (list: PageBlock[]) => {
    for (const b of list) {
      if (isOverflowOk(b as AnyBlock)) ids.push(b.id);
      const cols = (b as { data?: { columns?: Array<{ blocks?: PageBlock[] }> } }).data?.columns;
      if (Array.isArray(cols)) for (const c of cols) if (Array.isArray(c?.blocks)) walk(c.blocks);
    }
  };
  walk(blocks);
  return ids;
}

/** Caja de un bloque (de cualquier nivel) tal como se pinta, con los bloques que lo contienen. */
export interface RectSample { blockId: string; left: number; top: number; right: number; bottom: number; ancestors: string[] }

/** Solape mínimo (px, en el lado más corto) para avisar: por debajo son redondeos y bordes que se tocan. */
export const OVERLAP_MIN = 8;

/**
 * ES-047: solapamientos entre bloques. Dos bloques se pisan si sus cajas se cruzan más de `OVERLAP_MIN` px en ambos ejes y
 * ninguno contiene al otro (un bloque dentro de una sección no cuenta). Lo marcado «desborde intencionado» (en cualquiera de
 * los dos) se clasifica como intencionado. Una caja por bloque; pares ordenados por solape.
 */
export function overlapIssues(rects: RectSample[], intentional: string[], width: number): ClassifiedOverflow[] {
  const device = deviceForWidth(width);
  const out: ClassifiedOverflow[] = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (a.blockId === b.blockId || a.ancestors.indexOf(b.blockId) >= 0 || b.ancestors.indexOf(a.blockId) >= 0) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w <= OVERLAP_MIN || h <= OVERLAP_MIN) continue;
      const marked = intentional.indexOf(a.blockId) >= 0 || intentional.indexOf(b.blockId) >= 0;
      out.push({ blockId: a.blockId, other: b.blockId, kind: "overlap", by: Math.round(Math.min(w, h)), intent: marked ? "marked" : "error", cause: "box", width, device });
    }
  }
  return out.sort((x, y) => y.by - x.by);
}

// ─── Informe a varios anchos ─────────────────────────────────────────────────

export interface WidthReport { width: number; device: Device; measured: boolean; issues: ClassifiedOverflow[] }
export interface BlockReportRow { blockId: string; other?: string; kind: OverflowKind; intent: OverflowIntent; cause: OverflowCause; prop?: DeviceProp; widths: number[]; maxBy: number }

/** Agrupa las incidencias de todos los anchos por bloque, tipo e intención: una fila por problema con los anchos en que aparece. */
export function groupReport(reports: WidthReport[]): BlockReportRow[] {
  const rows: Record<string, BlockReportRow> = {};
  for (const r of reports) {
    for (const i of r.issues) {
      const k = `${i.blockId}|${i.other ?? ""}|${i.kind}|${i.intent}`;
      const row = rows[k] ?? (rows[k] = { blockId: i.blockId, other: i.other, kind: i.kind, intent: i.intent, cause: i.cause, prop: i.prop, widths: [], maxBy: 0 });
      if (row.widths.indexOf(r.width) < 0) row.widths.push(r.width);
      row.maxBy = Math.max(row.maxBy, i.by);
    }
  }
  return Object.keys(rows).map((k) => rows[k]).map((r) => ({ ...r, widths: r.widths.sort((a, b) => a - b) }))
    .sort((a, b) => (a.intent === "error" ? 0 : 1) - (b.intent === "error" ? 0 : 1) || b.maxBy - a.maxBy);
}

// ─── Textos del aviso (en español con {parámetros}; el alemán se genera en studioLabels/responsiveAv.ts con las mismas piezas) ───

export const OVERFLOW_BASE: Record<OverflowKind, string> = {
  page: "La página se desplaza hacia los lados en la vista {device}: algo sobresale {n} px.",
  outside: "Sobresale {n} px por el lado derecho en la vista {device}.",
  block: "Hay contenido más ancho que su caja ({n} px) en la vista {device}: puede verse cortado.",
  distorted: "Una imagen se ve deformada en la vista {device}: revisa su encuadre.",
  overlap: "Dos bloques se pisan {n} px en la vista {device}.",
};
export const OVERFLOW_HINT: Partial<Record<OverflowCause, string>> = {
  heading: " Probable causa: el tamaño de los títulos.",
  text: " Probable causa: el tamaño del texto.",
  image: " Probable causa: una imagen demasiado ancha.",
  table: " Probable causa: una tabla; márcala como desborde intencionado si es así.",
};
/** Frase completa del aviso de un desborde: la base más la causa probable si se conoce. */
export function overflowMessage(kind: OverflowKind, cause: OverflowCause): string {
  return OVERFLOW_BASE[kind] + (OVERFLOW_HINT[cause] ?? "");
}
