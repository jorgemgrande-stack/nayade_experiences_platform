/**
 * Elephant Studio: reparto y orden de las columnas de una sección por dispositivo.
 *
 * La base es la de siempre (`layout` para el escritorio, `tablet` y `mobile` para los otros dos). Tableta y móvil pueden
 * tener su propio reparto y su propio orden (`devices`); sin valor propio se hereda la base, de modo que una sección
 * guardada antes de existir este ajuste se ve exactamente igual:
 *   - tableta heredada: «Automático» (con 3–4 columnas, dos por fila), «Una debajo de otra» o «Todas en fila»;
 *   - móvil heredado: una columna;
 *   - el orden heredado en el móvil es el de «En el móvil: al revés»; en tableta, el mismo solo si además se apila.
 */
import { SECTION_LAYOUTS, SPANS_RE, sectionColumnCount, type BlockOf, type SectionDeviceConfig, type SectionDevices, type SectionLayout } from "../pageBlocks";

type SectionData = BlockOf<"section">["data"];
export type SectionDevice = "desktop" | "tablet" | "mobile";
export type ColumnOrder = "natural" | "reverse";

export const fractions = (layout: string): string => layout.split("-").map((n) => `minmax(0, ${n}fr)`).join(" ");

/** Reparto que se hereda en tableta: lo que ya hacía «En la tableta». */
export function inheritedTabletLayout(data: Pick<SectionData, "layout" | "tablet">): SectionLayout {
  const tablet = data.tablet ?? "auto";
  if (tablet === "stack") return "1";
  if (tablet === "columns" || sectionColumnCount(data.layout) < 3) return data.layout;
  return "1-1";
}

export function inheritedOrder(data: Pick<SectionData, "tablet" | "mobile">, device: SectionDevice): ColumnOrder {
  if (device === "desktop") return "natural";
  if (data.mobile !== "reverse") return "natural";
  // Antes, «al revés» valía hasta el escritorio cuando la tableta se apilaba
  return device === "mobile" || (data.tablet ?? "auto") === "stack" ? "reverse" : "natural";
}

export interface ResolvedSectionDevice { layout: SectionLayout; order: ColumnOrder; ownLayout: boolean; ownOrder: boolean; /** Rejilla de 12 propia de este dispositivo (un peso por columna), si la hay. */ spans: number[] | null; ownSpans: boolean }

/** «4-4-4» → [4,4,4]; solo si es válido y tiene un peso por columna. */
export function parseDeviceSpans(raw: string | undefined, columnCount: number): number[] | null {
  if (!raw || !SPANS_RE.test(raw)) return null;
  const n = raw.split("-").map(Number);
  return n.length === columnCount ? n : null;
}

export function resolveSectionDevice(data: SectionData, device: SectionDevice): ResolvedSectionDevice {
  if (device === "desktop") return { layout: data.layout, order: "natural", ownLayout: false, ownOrder: false, spans: null, ownSpans: false };
  const own = data.devices?.[device];
  const inherited: SectionLayout = device === "tablet" ? inheritedTabletLayout(data) : "1";
  return {
    layout: own?.layout ?? inherited,
    order: own?.order ?? inheritedOrder(data, device),
    ownLayout: own?.layout !== undefined,
    ownOrder: own?.order !== undefined,
    spans: parseDeviceSpans(own?.spans, data.columns.length),
    ownSpans: own?.spans !== undefined,
  };
}

/** Índices de las columnas en el orden en que se pintan (y se leen, y se recorren con el teclado). */
export function columnSequence(count: number, order: ColumnOrder): number[] {
  const seq = Array.from({ length: count }, (_, i) => i);
  return order === "reverse" ? seq.reverse() : seq;
}

/** Fija (o quita, con `undefined`) un valor propio de un dispositivo; sin valores propios desaparece `devices`. */
export function setSectionDevice(data: SectionData, device: "tablet" | "mobile", patch: SectionDeviceConfig): SectionData {
  const cur: SectionDeviceConfig = { ...(data.devices?.[device] ?? {}) };
  for (const k of Object.keys(patch) as (keyof SectionDeviceConfig)[]) {
    if (patch[k] === undefined) delete cur[k];
    else (cur as Record<string, unknown>)[k] = patch[k];
  }
  const devices: SectionDevices = { ...(data.devices ?? {}) };
  if (Object.keys(cur).length) devices[device] = cur;
  else delete devices[device];
  const { devices: _old, ...rest } = data;
  return (Object.keys(devices).length ? { ...rest, devices } : rest) as SectionData;
}

/** Lo que llega del servidor o de un borrador antiguo: solo valores conocidos y repartos que caben en las columnas. */
export function normalizeSectionDevices(raw: unknown, columnCount: number): SectionDevices | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: SectionDevices = {};
  for (const d of ["tablet", "mobile"] as const) {
    const v = (raw as Record<string, unknown>)[d];
    if (!v || typeof v !== "object") continue;
    const cfg: SectionDeviceConfig = {};
    const layout = (v as Record<string, unknown>).layout;
    if (typeof layout === "string" && (SECTION_LAYOUTS as readonly string[]).includes(layout) && sectionColumnCount(layout) <= Math.max(1, columnCount)) cfg.layout = layout as SectionLayout;
    const order = (v as Record<string, unknown>).order;
    if (order === "natural" || order === "reverse") cfg.order = order;
    const spans = (v as Record<string, unknown>).spans;
    if (typeof spans === "string" && SPANS_RE.test(spans) && sectionColumnCount(spans) === Math.max(1, columnCount)) cfg.spans = spans;
    if (Object.keys(cfg).length) out[d] = cfg;
  }
  return Object.keys(out).length ? out : undefined;
}
