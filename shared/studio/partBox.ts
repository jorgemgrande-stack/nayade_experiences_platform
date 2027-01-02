/**
 * Medidas y márgenes propios de una PARTE de un bloque (titular, texto, botón, imagen, icono), por dispositivo. Solo medidas con
 * unidad de lista cerrada: nunca CSS libre. Sin ellas no se genera ninguna regla.
 */
import { isObj, lenCss, normalizeLen, type Len } from "./lengths";

export const PART_BOX_SIZES = ["w", "maxW", "h"] as const;
export const PART_BOX_MARGINS = ["mt", "mr", "mb", "ml"] as const;
export type PartBoxProp = (typeof PART_BOX_SIZES)[number] | (typeof PART_BOX_MARGINS)[number];
export type PartBox = Partial<Record<PartBoxProp, Len>>;

const MARGIN_CSS = { mt: "margin-top", mr: "margin-right", mb: "margin-bottom", ml: "margin-left" } as const;

export function normalizePartBox(raw: unknown): PartBox | undefined {
  if (!isObj(raw)) return undefined;
  const out: PartBox = {};
  for (const k of PART_BOX_SIZES) {
    const l = normalizeLen(raw[k], "size");
    if (l) out[k] = l;
  }
  for (const k of PART_BOX_MARGINS) {
    const l = normalizeLen(raw[k], "offset");
    if (l) out[k] = l;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * CSS de las medidas de una parte. `image`: la altura es exacta; en textos y botones es MÍNIMA, para que el texto nunca se corte.
 * Un texto escrito en un `span` pasa a `inline-block`, sin lo cual el navegador ignoraría la anchura y los márgenes verticales.
 */
export function partBoxCss(sel: string, box: PartBox, image: boolean): string {
  const d: string[] = [];
  if (box.w) d.push(`width:${lenCss(box.w)}`);
  if (box.maxW) d.push(`max-width:${lenCss(box.maxW)}`);
  if (box.h) d.push(`${image ? "height" : "min-height"}:${lenCss(box.h)}`);
  for (const k of PART_BOX_MARGINS) if (box[k]) d.push(`${MARGIN_CSS[k]}:${lenCss(box[k]!)}`);
  if (!d.length) return "";
  return `${sel}{${d.map((x) => `${x}!important`).join(";")}}${sel}:where(span){display:inline-block}`;
}
