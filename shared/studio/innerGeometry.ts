/**
 * Medidas INTERIORES de un bloque por dispositivo (BE-24, BE-28, BE-34). `box` ya fija la caja exterior del bloque; esto fija las partes
 * que quedan dentro de ella y que hasta ahora solo tenían la medida de serie (p. ej. los 768 px de un acordeón o los 56 px de sus filas):
 *  - page:    el marco del bloque (ancho máximo, márgenes interiores por lado y colocación);
 *  - content: la caja del contenido o la rejilla de tarjetas (ancho máximo, colocación y separaciones);
 *  - items:   cada tarjeta o apartado (ancho máximo, altura mínima y relleno);
 *  - rows:    la fila visible de un acordeón o de unas preguntas (altura mínima y relleno);
 *  - actions: la fila de botones (colocación y separaciones).
 * Y los CAMPOS de los formularios (a medida y comerciales), señalados por su elemento, sin marcas en el HTML:
 *  - fields:  campos de una línea y desplegables (alto, letra, radio y borde; letra, radio y borde valen también para el texto largo);
 *  - areas:   texto largo (alto);
 *  - labels:  etiquetas y textos de casillas (letra);
 *  - checks:  casillas y botones de opción (tamaño).
 *
 * Propiedad OPCIONAL `geo` de cada dispositivo de `block.box`: viaja con ella al guardar, publicar, copiar y restablecer. Solo números
 * acotados y listas cerradas. Las alturas son MÍNIMAS a propósito: el texto nunca se corta ni se sale de su caja.
 */
import type { BlockType, Device } from "../pageBlocks";
import { DEVICES } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";
import { dimCss, normalizeDim, type BlockBoxModel, type Dim } from "./boxModel";
import { isObj, lenCss, num, oneOf, normalizeLen, type Len } from "./lengths";

export const GEO_FORM_REGIONS = ["fields", "areas", "labels", "checks"] as const;
type FormRegion = (typeof GEO_FORM_REGIONS)[number];
export const GEO_REGIONS = ["page", "content", "items", "rows", "answers", "actions", ...GEO_FORM_REGIONS] as const;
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
  /** Campos de formulario: alto, tamaño de letra, tamaño de la casilla, radio de las esquinas y grosor del borde */
  h?: Len;
  font?: Len;
  size?: Len;
  radius?: Len;
  border?: Len;
}
export type InnerGeometry = Partial<Record<GeoRegion, GeoSpec>>;
export type GeoField = "maxW" | "minH" | "pad" | "align" | "gap" | "h" | "font" | "size" | "edge";

export const GEO_FORM_UNITS = ["px", "rem"] as const;
type FormUnit = (typeof GEO_FORM_UNITS)[number];
const FORM_KEYS = ["h", "font", "size", "radius", "border"] as const;
type FormKey = (typeof FORM_KEYS)[number];
type Bounds = Record<FormUnit, readonly [number, number]>;
/**
 * [suelo, tope] por unidad. Al guardar solo se aplica el tope: el suelo se aplica al pintar, para que escribir «48» no salte
 * al suelo al teclear el «4».
 */
const FORM_BOUNDS: Record<Exclude<FormKey, "h">, Bounds> = {
  font: { px: [10, 32], rem: [0.625, 2] },
  size: { px: [12, 48], rem: [0.75, 3] },
  radius: { px: [0, 40], rem: [0, 2.5] },
  border: { px: [0, 6], rem: [0, 0.4] },
};
const HEIGHT_BOUNDS: Partial<Record<FormRegion, Bounds>> = { fields: { px: [24, 96], rem: [1.5, 6] }, areas: { px: [48, 600], rem: [3, 37.5] } };
/** Qué medidas de formulario guarda cada parte */
const REGION_KEYS: Record<FormRegion, readonly FormKey[]> = { fields: ["h", "font", "radius", "border"], areas: ["h"], labels: ["font"], checks: ["size"] };
const boundsOf = (region: string, k: FormKey): Bounds | undefined => (!REGION_KEYS[region as FormRegion]?.includes(k) ? undefined : k === "h" ? HEIGHT_BOUNDS[region as FormRegion] : FORM_BOUNDS[k]);

const PAGE: GeoField[] = ["maxW", "pad", "align"];
const BOX: GeoField[] = ["maxW", "align"];
const GRID: GeoField[] = ["maxW", "align", "gap"];
const ITEMS: GeoField[] = ["maxW", "minH", "pad"];
const ACTIONS: GeoField[] = ["align", "gap"];
const FIELDS: GeoField[] = ["h", "font", "edge"];
const form = { fields: FIELDS, areas: ["h"] as GeoField[], labels: ["font"] as GeoField[], checks: ["size"] as GeoField[] };
const oneLine = { fields: FIELDS, labels: form.labels, checks: form.checks };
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
  newsletter: { page: PAGE, content: BOX, ...oneLine },
  trial_signup: { page: PAGE, content: BOX, ...oneLine },
  // El cotizador y el configurador no tienen marco medible: solo los campos (los suyos y los de la solicitud de presupuesto)
  quote: form,
  configurator: form,
  button: { page: PAGE, actions: ["align"] },
  accordion: list,
  faq: list,
  cards: { ...cards, actions: ACTIONS },
  features: cards,
  stats: cards,
  pricing: cards,
  testimonials: cards,
  // Con marco propio y contenido a todo su ancho
  contact_form: { page: PAGE, ...form }, form: { page: PAGE, ...form },
  gallery: page, carousel: page, map: page, pricebox: page, logos: page, icon: page, button_group: page,
  // Pestañas: el conjunto, la tira o lista del selector (su anchura es la de la columna cuando va al lado), cada botón y el panel
  tabs: { page: PAGE, content: GRID, items: ["minH", "pad", "gap"], rows: ["minH", "pad"], actions: ["maxW", "align", "gap"] },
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

function normalizeFormLen(raw: unknown, bounds: Bounds | undefined): Len | undefined {
  const u = isObj(raw) ? oneOf(GEO_FORM_UNITS, raw.u) : undefined;
  const v = bounds && u && isObj(raw) ? num(raw.v, 0, bounds[u][1]) : undefined;
  return u && v !== undefined ? { v, u } : undefined;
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
    for (const k of FORM_KEYS) {
      const l = normalizeFormLen(v[k], boundsOf(r, k));
      if (l) g[k] = l;
    }
    if (Object.keys(g).length) out[r] = g;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Pestañas (026): separación entre el selector y el panel («Conjunto de pestañas») y entre la imagen y el texto o las partes del
 * panel («Panel de contenido»). La horizontal actúa cuando van al lado; la vertical, cuando van uno encima de otro.
 */
function tabsGapCss(region: "content" | "items", g: GeoSpec, lay: string): string {
  const x = g.gapX ? lenCss(g.gapX) : undefined;
  const y = g.gapY ? lenCss(g.gapY) : undefined;
  const both = [...(x ? [`column-gap:${x}`] : []), ...(y ? [`row-gap:${y}`] : [])];
  if (region === "content") {
    const wrap = `${lay} [data-geo="content"]>div`;
    let css = rule(wrap, both);
    if (y) {
      // Selector arriba o abajo: no hay rejilla, el hueco es el relleno del panel por el lado del selector
      const plain = `${wrap}:not([data-geo-side])`;
      css += rule(`${plain}>[role="tablist"]+div>[role="tabpanel"]`, [`padding-top:${y}`]);
      css += rule(`${plain}>div:has(+[role="tablist"])>[role="tabpanel"]`, [`padding-bottom:${y}`]);
    }
    return css;
  }
  const box = `${lay} [data-tab-box]`;
  let css = rule(`${box} [data-geo="pad"],${box}[data-geo="pad"]`, both);
  if (y) css += rule(`${box} [data-side="rest"]`, [`row-gap:${y}`]) + rule(`${box} .space-y-3>*:not(:last-child)`, ["margin-top:0", `margin-bottom:${y}`]);
  return css;
}

const SIDE_CSS: Record<GeoSide, string> = { t: "padding-top", r: "padding-right", b: "padding-bottom", l: "padding-left" };
const rule = (sel: string, d: string[]): string => (d.length ? `${sel}{${d.map((x) => `${x}!important`).join(";")}}` : "");

function selectors(type: BlockType, id: string, lay: string): Record<Exclude<GeoRegion, FormRegion>, string> {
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

/** Reglas de los campos de un formulario. Los selectores van al elemento real: valen para el formulario a medida y los comerciales. */
function formCss(region: FormRegion, fields: GeoField[], g: GeoSpec, lay: string): string {
  const px = (k: FormKey): string | undefined => {
    const l = g[k];
    const b = boundsOf(region, k);
    return l && b ? lenCss({ v: Math.max(l.v, b[l.u as FormUnit][0]), u: l.u }) : undefined;
  };
  const list = (...s: string[]) => s.map((x) => `${lay} ${x}`).join(",");
  const line = 'input:not([type="checkbox"],[type="radio"],[type="file"],[type="hidden"],[type="range"],[type="color"],[tabindex="-1"])';
  let css = "";
  if (region === "fields") {
    const h = fields.includes("h") ? px("h") : undefined;
    if (h) css += rule(list(line, "select"), [`height:${h}`, `min-height:${h}`]);
    const d: string[] = [];
    if (fields.includes("font") && g.font) d.push(`font-size:${px("font")}`);
    if (fields.includes("edge") && g.radius) d.push(`border-radius:${px("radius")}`);
    if (fields.includes("edge") && g.border) d.push(`border-width:${px("border")}`);
    css += rule(list(line, "select", "textarea"), d);
  } else if (region === "areas") {
    const h = fields.includes("h") ? px("h") : undefined;
    if (h) css += rule(list("textarea"), [`height:${h}`, `min-height:${h}`]);
  } else if (region === "labels") {
    if (fields.includes("font") && g.font) css += rule(list("label"), [`font-size:${px("font")}`]);
  } else {
    const s = fields.includes("size") ? px("size") : undefined;
    if (s) {
      css += rule(list('input[type="checkbox"]:not([aria-hidden])', 'input[type="radio"]', '[data-slot="checkbox"]'), [`width:${s}`, `height:${s}`, `min-width:${s}`]);
      css += rule(list('[data-slot="checkbox-indicator"] svg'), ["width:85%", "height:85%"]);
    }
  }
  return css;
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
      if (r === "fields" || r === "areas" || r === "labels" || r === "checks") {
        css += formCss(r, fields, g, `[data-lay="${id}"]`);
        continue;
      }
      const d: string[] = [];
      const pads: string[] = [];
      if (g.maxW && fields.includes("maxW")) d.push(`max-width:${dimCss(g.maxW)}`);
      if (g.minH && fields.includes("minH")) d.push(`min-height:${dimCss(g.minH)}`);
      if (g.pad && fields.includes("pad")) for (const s of GEO_SIDES) if (g.pad[s]) pads.push(`${SIDE_CSS[s]}:${lenCss(g.pad[s]!)}`);
      if (g.align && fields.includes("align")) {
        if (r === "actions") d.push(...(type === "button" ? [`text-align:${g.align}`] : ["align-self:stretch", `justify-content:${g.align === "center" ? "center" : `flex-${g.align}`}`]));
        else d.push(`margin-left:${g.align === "start" ? "0" : "auto"}`, `margin-right:${g.align === "end" ? "0" : "auto"}`);
      }
      if (type === "tabs" && (r === "content" || r === "items")) css += tabsGapCss(r, g, `[data-lay="${id}"]`);
      else if (fields.includes("gap")) {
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
