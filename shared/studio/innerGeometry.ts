/**
 * Medidas INTERIORES de un bloque por dispositivo (BE-24, BE-28, BE-34). `box` ya fija la caja exterior del bloque; esto fija las partes
 * que quedan dentro de ella y que hasta ahora solo tenían la medida de serie (p. ej. los 768 px de un acordeón o los 56 px de sus filas):
 *  - page:    el marco del bloque (ancho máximo, márgenes interiores por lado y colocación);
 *  - content: la caja del contenido o la rejilla de tarjetas (ancho máximo, colocación y separaciones);
 *  - items:   cada tarjeta o apartado (ancho máximo, altura mínima y relleno);
 *  - rows:    la fila visible de un acordeón o de unas preguntas (altura mínima y relleno);
 *  - actions: la fila de botones (colocación y separaciones).
 *
 * Propiedad OPCIONAL `geo` de cada dispositivo de `block.box`: viaja con ella al guardar, publicar, copiar y restablecer. Solo números
 * acotados y listas cerradas. Las alturas son MÍNIMAS a propósito: el texto nunca se corta ni se sale de su caja.
 */
import type { BlockType, Device } from "../pageBlocks";
import { DEVICES } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";
import { dimCss, normalizeDim, type BlockBoxModel, type Dim } from "./boxModel";
import { isObj, lenCss, num, oneOf, normalizeLen, type Len } from "./lengths";

export const GEO_REGIONS = ["page", "content", "items", "rows", "answers", "actions"] as const;
export type GeoRegion = (typeof GEO_REGIONS)[number];
export const GEO_ALIGNS = ["start", "center", "end"] as const;
export type GeoAlign = (typeof GEO_ALIGNS)[number];
export const GEO_SIDES = ["t", "r", "b", "l"] as const;
export type GeoSide = (typeof GEO_SIDES)[number];
export const GEO_PAD_UNITS = ["px", "%", "rem", "em", "vw"] as const;
type PadUnit = (typeof GEO_PAD_UNITS)[number];
/** Tope por lado: dos lados opuestos en % o vw nunca pasan de la mitad del ancho */
const PAD_MAX: Record<PadUnit, number> = { px: 400, "%": 25, rem: 25, em: 25, vw: 25 };

export interface GeoSpec {
  maxW?: Dim;
  minH?: Dim;
  pad?: Partial<Record<GeoSide, Len>>;
  align?: GeoAlign;
  gapX?: Len;
  gapY?: Len;
}
export type InnerGeometry = Partial<Record<GeoRegion, GeoSpec>>;
export type GeoField = "maxW" | "minH" | "pad" | "align" | "gap";

const PAGE: GeoField[] = ["maxW", "pad", "align"];
const BOX: GeoField[] = ["maxW", "align"];
const GRID: GeoField[] = ["maxW", "align", "gap"];
const ITEMS: GeoField[] = ["maxW", "minH", "pad"];
const ACTIONS: GeoField[] = ["align", "gap"];
const page = { page: PAGE };
const list = { page: PAGE, content: BOX, items: ["pad"] as GeoField[], rows: ["minH", "pad"] as GeoField[], answers: ["pad"] as GeoField[] };
const cards = { page: PAGE, content: GRID, items: ITEMS };

/** Qué partes (y qué medidas de cada una) tiene cada tipo de bloque. Lo que no está aquí no se ofrece ni genera CSS. */
export const GEO_BY_TYPE: Partial<Record<BlockType, Partial<Record<GeoRegion, GeoField[]>>>> = {
  section: page,
  hero: { actions: ACTIONS },
  text: { page: PAGE, content: BOX },
  heading: { page: PAGE, content: BOX },
  image: { page: PAGE, content: BOX },
  columns: { page: PAGE, content: GRID },
  cta: { page: PAGE, content: BOX, actions: ACTIONS },
  newsletter: { page: PAGE, content: BOX },
  trial_signup: { page: PAGE, content: BOX },
  button: { page: PAGE, actions: ["align"] },
  accordion: list,
  faq: list,
  cards: { ...cards, actions: ACTIONS },
  features: cards,
  stats: cards,
  pricing: cards,
  testimonials: cards,
  // Con marco propio y contenido a todo su ancho
  gallery: page, carousel: page, map: page, contact_form: page, form: page, pricebox: page, logos: page, icon: page, button_group: page,
  // Pestañas: el conjunto, la tira o lista del selector (su anchura es la de la columna cuando va al lado), cada botón y el panel
  tabs: { page: PAGE, content: BOX, items: ["minH", "pad"], rows: ["minH", "pad"], actions: ["maxW", "align", "gap"] },
  timeline: page, comparison: page, countdown: page, podcast: page, before_after: page,
  filter_list: page, collection_list: page, html: page, video: page, products: page, upcoming_dates: page, contribution: page,
  site_reviews: page, blog_posts: page, legal_doc: page,
};

function normalizePad(raw: unknown): GeoSpec["pad"] {
  if (!isObj(raw)) return undefined;
  const pad: NonNullable<GeoSpec["pad"]> = {};
  for (const s of GEO_SIDES) {
    const l = raw[s];
    const u = isObj(l) ? oneOf(GEO_PAD_UNITS, l.u) : undefined;
    const v = u && isObj(l) ? num(l.v, 0, PAD_MAX[u]) : undefined;
    if (u && v !== undefined) pad[s] = { v, u };
  }
  return Object.keys(pad).length ? pad : undefined;
}

export function normalizeInnerGeometry(raw: unknown): InnerGeometry | undefined {
  if (!isObj(raw)) return undefined;
  const out: InnerGeometry = {};
  for (const r of GEO_REGIONS) {
    const v = raw[r];
    if (!isObj(v)) continue;
    const g: GeoSpec = {};
    for (const k of ["maxW", "minH"] as const) {
      const d = normalizeDim(v[k]);
      if (d && !(d.kind === "kw" && d.kw === "auto")) g[k] = d;
    }
    const pad = normalizePad(v.pad);
    if (pad) g.pad = pad;
    const align = oneOf(GEO_ALIGNS, v.align);
    if (align) g.align = align;
    for (const k of ["gapX", "gapY"] as const) {
      const l = normalizeLen(v[k], "size");
      if (l) g[k] = l;
    }
    if (Object.keys(g).length) out[r] = g;
  }
  return Object.keys(out).length ? out : undefined;
}

const SIDE_CSS: Record<GeoSide, string> = { t: "padding-top", r: "padding-right", b: "padding-bottom", l: "padding-left" };
const rule = (sel: string, d: string[]): string => (d.length ? `${sel}{${d.map((x) => `${x}!important`).join(";")}}` : "");

function selectors(type: BlockType, id: string, lay: string): Record<GeoRegion, string> {
  return {
    // La sección lleva dentro otros bloques: su marco se señala con su identificador. En los demás, el marco es su único `section`
    // de primer nivel (un `section` escrito dentro de un bloque HTML no cuenta)
    page: type === "section" ? `[data-geo-page="${id}"]` : `${lay} section.container:not(${lay} section section)`,
    content: `${lay} [data-geo="content"]`,
    items: `${lay} ${type === "accordion" || type === "faq" ? '[data-geo="item"]' : '[data-fx="item"]'}`,
    rows: `${lay} [data-geo="row"]`,
    answers: `${lay} [data-geo="answer"]`,
    actions: `${lay} [data-geo="actions"]`,
  };
}

/** ¿Tiene el bloque alguna medida interior propia? Sin ellas su HTML es exactamente el de siempre, sin marcas. */
export const hasGeo = (b: { box?: BlockBoxModel }): boolean => !!b.box && DEVICES.some((d) => !!b.box?.[d]?.geo);
/** Marca de una parte medible (`data-geo`); solo en bloques con medidas interiores. */
export const geoAttr = (b: { box?: BlockBoxModel }, part: "content" | "item" | "pad" | "row" | "actions"): { "data-geo"?: string } => (hasGeo(b) ? { "data-geo": part } : {});

/** CSS de las medidas interiores. `id` ya viene validado por quien llama (`layoutCss`). */
export function innerGeometryCss(type: BlockType, id: string, box: BlockBoxModel | undefined): string {
  const allowed = GEO_BY_TYPE[type];
  if (!box || !allowed) return "";
  const sel = selectors(type, id, `[data-lay="${id}"]`);
  return DEVICES.map((dv: Device) => {
    const geo = box[dv]?.geo;
    if (!geo) return "";
    let css = "";
    for (const r of GEO_REGIONS) {
      const g = geo[r];
      const fields = allowed[r];
      if (!g || !fields) continue;
      const d: string[] = [];
      const pads: string[] = [];
      if (g.maxW && fields.includes("maxW")) d.push(`max-width:${dimCss(g.maxW)}`);
      if (g.minH && fields.includes("minH")) d.push(`min-height:${dimCss(g.minH)}`);
      if (g.pad && fields.includes("pad")) for (const s of GEO_SIDES) if (g.pad[s]) pads.push(`${SIDE_CSS[s]}:${lenCss(g.pad[s]!)}`);
      if (g.align && fields.includes("align")) {
        if (r === "actions") d.push(...(type === "button" ? [`text-align:${g.align}`] : ["align-self:stretch", `justify-content:${g.align === "center" ? "center" : `flex-${g.align}`}`]));
        else d.push(`margin-left:${g.align === "start" ? "0" : "auto"}`, `margin-right:${g.align === "end" ? "0" : "auto"}`);
      }
      if (fields.includes("gap")) {
        if (g.gapX) d.push(`column-gap:${lenCss(g.gapX)}`);
        if (g.gapY) d.push(`row-gap:${lenCss(g.gapY)}`);
      }
      // Al lado del panel, la anchura es la de la columna (no se repite en la lista) y el panel conserva al menos un 30 %
      if (type === "tabs" && r === "actions" && g.maxW && g.maxW.kind !== "kw") {
        const w = `minmax(0,${dimCss(g.maxW)})`;
        const side = `[data-lay="${id}"] [data-geo-side`;
        // Solo donde hay dos columnas (desde 768 px): por debajo la anchura sigue limitando la lista
        css += `@media (min-width:768px){${rule(`${side}="left"]`, [`grid-template-columns:${w} minmax(30%,1fr)`])}${rule(`${side}="right"]`, [`grid-template-columns:minmax(30%,1fr) ${w}`])}${rule(`${side}] [data-geo="actions"]`, ["max-width:none"])}}`;
      }
      // En las pestañas el relleno es el del interior del panel: la foto sigue llegando a los bordes
      if (r === "items" && type === "tabs") {
        const box = `[data-lay="${id}"] [data-tab-box]`;
        css += rule(box, d) + rule(`${box} [data-geo="pad"],${box}[data-geo="pad"]`, pads);
      }
      // En las tarjetas con foto el relleno es el de su texto: la foto sigue llegando a los bordes
      else if (r === "items" && type === "cards") css += rule(sel[r], d) + rule(`${sel[r]} [data-geo="pad"]`, pads);
      else css += rule(sel[r], [...d, ...pads]);
    }
    return css ? `@media ${DEVICE_MEDIA[dv]}{${css}}` : "";
  }).join("");
}
