/**
 * Elephant Studio (cierre de fidelidad, BE-26/BE-32): «Convertir en composición» SIN PÉRDIDAS.
 *
 * Una tarjeta (o ventaja) deja de ser una fila de un módulo cerrado y pasa a ser una sección propia con bloques libres dentro:
 *  - su apariencia (fondo multicapa, borde, radio, sombra, opacidad, tono del texto) va a la propia sección de la tarjeta;
 *  - su enlace de toda la tarjeta, al enlace de componente de esa sección;
 *  - etiqueta + título pasan a un mismo titular (antetítulo + título), y los datos clave, el precio, los textos y los botones, a bloques propios;
 *  - los ajustes del bloque original (estilo, capas, aspecto, interacciones, visibilidad por dispositivo, ancla, enlace…) pasan a la rejilla.
 * Todo lo que no tenga destino exacto se enumera en `losses` ANTES de convertir: la conversión no se aplica en silencio con pérdidas.
 * Es una operación pura: el bloque original no se modifica y los identificadores son nuevos.
 */
import { createBlock, DEFAULT_BLOCK_STYLE, PAGE_LIMITS, SECTION_MAX_DEPTH, type BlockOf, type CardItem, type FeatureItem, type PageBlock, type SectionLayout } from "../pageBlocks";
import type { BgLayer } from "./layers";
import type { BlockLink } from "./blockLink";
import { countBlocks } from "./tree";
import { normalizeParts, PART_SIZE_REM, partHidden, partIdle, type PartStyle, type PartStyles } from "./parts";
import { OVERLAY_SPOTS, type OverlaySpot } from "./overlaySpot";
import { cleanAnchor } from "./anchors";
import { TAB_PARTS } from "./tabParts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const paragraphs = (s: string): string => s.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
const has = (s: unknown): s is string => typeof s === "string" && s.trim() !== "";

/** Claves de un bloque que se trasladan tal cual a la rejilla que lo sustituye. */
const CARRIED_KEYS = ["style", "responsive", "space", "layers", "divider", "group", "effects", "label", "interact", "typo", "look", "pos", "box", "vec", "anim", "locked", "bx", "link", "fit", "vis", "unclip", "padInBox"] as const;

/** Copia a `to` los ajustes propios de `from` (sin su contenido ni su definición de componente). */
export function carryBlockProps<T extends PageBlock>(from: PageBlock, to: T): T {
  const out = { ...to } as Record<string, unknown>;
  for (const k of CARRIED_KEYS) {
    const v = (from as unknown as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = JSON.parse(JSON.stringify(v));
  }
  return out as unknown as T;
}

/** Tono y espaciado lateral del módulo original se repiten en cada fila; el espaciado vertical, arriba solo en la primera y abajo solo en la última. */
/** El módulo tiene fondo propio (el de «Estilo» —color, degradado, imagen—, capas o «Relleno propio»). */
export function hasOwnBackground(b: PageBlock): boolean {
  const x = b as unknown as { style?: { background?: string }; layers?: unknown[]; look?: unknown };
  return (!!x.style?.background && x.style.background !== "none") || !!(x.layers && x.layers.length) || !!x.look;
}

export function shareRowStyle(from: PageBlock, rows: PageBlock[]): void {
  if (rows.length < 2) return;
  const fs = ((from as unknown as { style?: Record<string, unknown> }).style ?? {}) as Record<string, unknown>;
  rows.forEach((r, k) => {
    const st = { ...(((r as unknown as { style?: Record<string, unknown> }).style) ?? {}) };
    // El tono (claro/oscuro) acompaña al fondo: con fondo propio solo vive en la fila que lo lleva; sin fondo, en todas
    for (const key of ["padX", "width"]) if (fs[key] !== undefined) st[key] = fs[key];
    if (!hasOwnBackground(from) && fs.tone !== undefined) st.tone = fs.tone;
    if (fs.padTop !== undefined && k === 0) st.padTop = fs.padTop;
    if (fs.padBottom !== undefined && k === rows.length - 1) st.padBottom = fs.padBottom;
    if (k > 0 && fs.padTop === undefined) delete st.padTop;
    if (k < rows.length - 1 && fs.padBottom === undefined) delete st.padBottom;
    (r as unknown as { style: Record<string, unknown> }).style = st;
  });
}

/** Visibilidad (dispositivos, fechas programadas, condiciones): se copia a TODA pieza resultante, para que nada oculto o programado quede público. */
export function carryVisibility<T extends PageBlock>(from: PageBlock, to: T): T {
  const out = { ...to } as Record<string, unknown>;
  const f = from as unknown as Record<string, unknown>;
  for (const k of ["vis", "responsive"]) if (f[k] !== undefined) out[k] = JSON.parse(JSON.stringify(f[k]));
  const fs = (f.style ?? {}) as Record<string, unknown>;
  const style = { ...((out.style as Record<string, unknown>) ?? {}) };
  for (const k of ["hideOn", "showFrom", "showUntil"]) if (fs[k] !== undefined) style[k] = JSON.parse(JSON.stringify(fs[k]));
  if (Object.keys(style).length) out.style = style;
  return out as unknown as T;
}

const FOCUS_Y: Record<string, "0" | "20" | "35" | "50" | "65" | "80" | "100"> = { top: "0", upper: "20", center: "50", lower: "80", bottom: "100" };
const FOCUS_PCT: Record<string, number> = { top: 0, upper: 25, center: 50, lower: 75, bottom: 100 };
const RATIO: Record<string, "auto" | "1-1" | "5-4" | "4-3" | "3-2" | "2-1"> = { auto: "4-3", wide: "2-1", square: "1-1", tall: "5-4" };
// «auto» es el de la tarjeta del módulo (16 px = «m»; «l» son 32 px)
const RADIUS: Record<string, "0" | "s" | "m" | "l"> = { auto: "m", none: "0", s: "s", l: "l" };
const SHADOW: Record<string, "none" | "s" | "m" | "l"> = { auto: "s", none: "none", s: "m", l: "l" };
const BORDER: Record<string, "none" | "thin" | "brand"> = { auto: "thin", none: "none", strong: "brand" };

function section(layout: SectionLayout, columns: PageBlock[][], extra: Record<string, unknown> = {}): PageBlock {
  const s = createBlock("section", { layout });
  return { ...s, data: { ...s.data, ...extra, columns: columns.map((blocks) => ({ blocks })) } } as PageBlock;
}

const heading = (title: string, eyebrow: string, level: "h2" | "h3", align: "left" | "center", subtitle = ""): PageBlock =>
  createBlock("heading", { eyebrow, title, subtitle, level, align }) as PageBlock;
const textBlock = (html: string, align: "left" | "center" = "left"): PageBlock => createBlock("text", { title: "", html, align }) as PageBlock;
const buttonBlock = (label: string, url: string, variant: "primary" | "outline", align: "left" | "center"): PageBlock => createBlock("button", { label, url, variant, align }) as PageBlock;

/**
 * Aspecto EFECTIVO de los módulos (Ventajas y Tarjetas), trasladado a propiedades propias y editables de cada bloque:
 * tipografía (`typo`), relleno de cada pieza (`box.geo.page`), margen (`space`) y fondo y borde de la tarjeta (`look`).
 */
type TypoSpec = { size: number; line: number; weight?: number; color?: string; mobileSize?: number; unit?: "n" };
function typography(block: PageBlock, target: "title" | "body", t: TypoSpec): void {
  const line = (v: number) => ({ v, u: t.unit ?? "px" });
  const all = ((block as unknown as { typo?: Record<string, unknown> }).typo ??= {});
  all[target] = {
    fontSize: px(t.size),
    lineHeight: line(t.line),
    ...(t.weight ? { weight: t.weight } : {}),
    ...(t.color ? { color: t.color } : {}),
    ...(t.mobileSize ? { mobile: { fontSize: px(t.mobileSize) } } : {}),
  };
}
type Pads = Partial<Record<(typeof SIDES)[number], AnyLen>>;
/** Relleno propio de una pieza, sin pisar el que ya tuviera. */
function padOf(block: PageBlock, pads: (d: Dev) => Pads): void {
  const box = boxOf(block);
  for (const d of DEVS) {
    const spec = (box[d] ??= {}) as { geo?: { page?: { pad?: Record<string, unknown> } } };
    const pad = (((spec.geo ??= {}).page ??= {}).pad ??= {});
    for (const [side, v] of Object.entries(pads(d))) if (!pad[side] && v) pad[side] = clone(v);
  }
}
/** El último párrafo de un texto enriquecido deja 16 px debajo; el del módulo no: se compensa con un margen editable. */
function trimParagraph(block: PageBlock): void {
  (block as unknown as { space: unknown }).space = { desktop: { mb: px(-16) }, tablet: { mb: px(-16) }, mobile: { mb: px(-16) } };
}
const fullPad = (t: AnyLen, x: { l: AnyLen; r: AnyLen }, b: AnyLen = px(0)): Pads => ({ t, r: x.r, b, l: x.l });
/**
 * Apila las piezas de una tarjeta como el módulo: la separación entre ellas va en el relleno superior de cada una. Con foto arriba, la
 * foto llega a los bordes (la sección sin relleno arriba ni a los lados) y son las demás piezas las que llevan el relleno de la tarjeta.
 */
function stackCard(sec: PageBlock, pieces: { block: PageBlock; gap: number; text?: boolean }[], m: Measures, bleed: boolean): void {
  if (bleed) padOf(sec, () => ({ t: px(0), r: px(0), l: px(0) }));
  cardBox(sec as unknown as Record<string, unknown>, m);
  pieces.forEach(({ block, gap, text }, k) => {
    const image = bleed && k === 0;
    padOf(block, (d) => {
      if (image) return { t: px(0), r: px(0), b: px(0), l: px(0) };
      const zero = { l: px(0), r: px(0) };
      const top = bleed && k === 1 ? m[d].pad.t : px(gap);
      return fullPad(k === 0 ? px(0) : top, bleed ? m[d].pad : zero);
    });
    if (text) trimParagraph(block);
  });
}
/** Fondo y borde de la tarjeta del módulo (colores del tema), editables en «Apariencia». */
function cardSurface(look: unknown, fill: boolean, strong: boolean, radius: string): Record<string, unknown> | undefined {
  const own = (look ? clone(look) : {}) as Record<string, unknown>;
  const r = radius === "l" ? 32 : radius === "s" ? 8 : radius === "0" ? 0 : 16;
  if (fill && !own.radius && r) own.radius = { tl: r, tr: r, br: r, bl: r };
  if (fill && !own.fill) own.fill = { kind: "solid", color: "card" };
  if (strong && !own.border) {
    const edge = { w: 2, style: "solid", color: "foreground", alpha: 30 };
    own.border = { top: edge, right: edge, bottom: edge, left: edge };
  }
  return Object.keys(own).length ? { base: own } : undefined;
}
/** Margen vertical del módulo (56 px, 40 en el móvil) y separación bajo su cabecera (40 / 32). */
const MODULE_PAD: Record<Dev, number> = { desktop: 56, tablet: 56, mobile: 40 };
const HEADER_GAP: Record<Dev, number> = { desktop: 40, tablet: 40, mobile: 32 };
/** Sin margen propio: «0» es el valor de serie que queda al guardar cualquier otro ajuste de «Estilo». */
const unset = (v: unknown): boolean => v === undefined || v === "0";
/** La cabecera y las filas conservan el espaciado y la tipografía del módulo (salvo que tuviera márgenes propios en «Estilo»). */
function moduleFrame(from: PageBlock, header: PageBlock[], rows: PageBlock[], first: boolean): void {
  const st = ((from as unknown as { style?: Record<string, unknown> }).style ?? {}) as Record<string, unknown>;
  const head = header[0];
  if (head) {
    (head.data as { level: string }).level = first ? "h1" : "h2";
    typography(head, "title", { size: first ? 36 : 30, mobileSize: first ? 30 : 24, line: 1.25, unit: "n", weight: 700, ...(first ? { color: "primary" } : {}) });
    const intro = header[1] ?? head;
    typography(intro, "body", { size: 16, line: 24, color: "muted-foreground" });
    if (header[1]) trimParagraph(header[1]);
    header.forEach((h, k) => {
      const box = boxOf(h);
      for (const d of DEVS) {
        const spec = (box[d] ??= {}) as { geo?: { content?: Record<string, unknown> } };
        ((spec.geo ??= {}).content ??= {}).maxW ??= { kind: "len", len: px(672) };
      }
      padOf(h, (d) => ({ t: k === 0 && unset(st.padTop) ? px(MODULE_PAD[d]) : px(k === 0 ? 0 : 12), b: px(k === header.length - 1 ? HEADER_GAP[d] : 0) }));
    });
  } else if (rows[0] && unset(st.padTop)) padOf(rows[0], (d) => ({ t: px(MODULE_PAD[d]) }));
  const last = rows[rows.length - 1];
  if (last && unset(st.padBottom)) padOf(last, (d) => ({ b: px(MODULE_PAD[d]) }));
}

/** Lo que no tiene destino exacto (o un cambio de forma), con código para que el panel lo diga en el idioma de la persona. */
export interface ConversionNote { code: "hiddenParts" | "overlayUnseen" | "flipUnseen" | "headerLook" | "innerMeasure" | "deviceCols" | "blockField" | "itemField" | "badgeState" | "parts" | "componentDef" | "componentInst" | "overlayIcon" | "rowsLook" | "header" | "rows" | "tabBadge"; /** Tarjeta o ventaja (desde 1) */ n?: number; /** Nombre del campo */ field?: string }

/** Motivo por el que no se convierte. */
export type ConversionReason = { code: "empty" | "type" | "limit" | "depth"; /** Bloques que ocuparía la composición, los que tiene la página, el total resultante y el límite */ after?: number; current?: number; total?: number; limit?: number };

export interface CompositionPlan {
  /** Bloques que sustituyen al original (nunca vacío si `ok`) */
  blocks: PageBlock[];
  /** Lo que no tiene destino exacto en la composición (vacío = conversión sin pérdidas) */
  losses: ConversionNote[];
  /** Avisos que no son pérdidas (cambia la forma, no el contenido) */
  notes: ConversionNote[];
}

const ITEM_KEYS_MAPPED = new Set(["app", "imageUrl", "imageAlt", "title", "text", "buttonLabel", "buttonUrl", "imageFocus", "badge", "meta", "priceLabel", "price", "priceNote", "button2Label", "button2Url", "iconUrl", "iconSvg", "overlayColor", "overlayOpacity", "linkUrl", "linkNew", "linkLabel", "badgeState", "eyebrow"]);
const BLOCK_DATA_MAPPED = new Set(["title", "intro", "layout", "columns", "variant", "cardRadius", "cardShadow", "cardBorder", "cardRatio", "cardAlign", "cardLinkAll", "cardOrientation", "items", "columnsTablet", "columnsMobile", "standardIcon", "iconPos", "iconX", "iconY"]);

function itemLink(c: CardItem, linkAll: boolean): BlockLink | undefined {
  if (has(c.linkUrl)) return { url: c.linkUrl, ...(c.linkNew === "new" ? { newTab: true as const } : {}), ...(has(c.linkLabel) ? { label: c.linkLabel } : {}) };
  if (linkAll && has(c.buttonUrl)) return { url: c.buttonUrl };
  return undefined;
}

/**
 * Partes QUITADAS desde el inspector: el módulo no las pinta, así que convertir no las vuelve a publicar. Devuelve el bloque sin su
 * contenido (el original no se toca) y las claves quitadas. El nombre de una pestaña quitado sigue siendo su nombre accesible.
 */
function dropHiddenParts<T extends PageBlock>(b: T): { block: T; gone: Set<string>; lost: boolean } {
  const parts = (b as unknown as { parts?: PartStyles }).parts;
  const gone = new Set(Object.keys(parts ?? {}).filter((k) => partHidden(b as unknown as { type: string; parts?: PartStyles }, k) && !(b.type === "tabs" && k.endsWith(".label"))));
  if (!gone.size) return { block: b, gone, lost: false };
  const copy = JSON.parse(JSON.stringify(b)) as unknown as { data: Record<string, unknown>; parts: PartStyles };
  let lost = false;
  const blank = (o: Record<string, unknown> | undefined, ...fields: string[]) => {
    for (const f of fields) if (o && has(o[f])) { o[f] = ""; lost = true; }
  };
  for (const key of Array.from(gone)) {
    delete copy.parts[key];
    const [list, n, field] = key.split(".");
    if (field === undefined) { blank(copy.data, list); continue; }
    const item = (copy.data[list] as Array<Record<string, unknown>> | undefined)?.[Number(n)];
    if (!item) continue;
    blank(item, field);
    if (field === "iconUrl") blank(item, "iconSvg");
    // La etiqueta y la insignia van sobre la foto: sin ella el módulo tampoco las pinta
    if (b.type === "cards" && field === "imageUrl" && (b.data as { variant?: string }).variant !== "overlay") blank(item, "badge", "badgeState");
    if (b.type === "features" && (field === "icon" || field === "imageUrl")) lost = true;
  }
  if (!Object.keys(copy.parts).length) delete (copy as { parts?: PartStyles }).parts;
  return { block: copy as unknown as T, gone, lost };
}

/**
 * Tipografía propia del módulo sobre las piezas generadas: lo que fijó la persona manda y el valor de serie solo rellena lo que no tiene.
 * «Todo» vale para títulos y texto; el ajuste concreto gana a «Todo».
 */
type TypoVals = Record<string, unknown> & { fontSize?: unknown; lineHeight?: unknown; tablet?: Record<string, unknown>; mobile?: Record<string, unknown> };
function overTypo(serie: TypoVals | undefined, ...own: Array<TypoVals | undefined>): TypoVals | undefined {
  const mine = own.filter((x): x is TypoVals => !!x);
  if (!mine.length) return serie;
  const out: TypoVals = { ...(serie ?? {}) };
  for (const o of mine) {
    for (const d of ["tablet", "mobile"] as const) {
      const dev: Record<string, unknown> = { ...(out[d] ?? {}) };
      for (const k of ["fontSize", "lineHeight"]) if (o[k] !== undefined && o[d]?.[k] === undefined) delete dev[k];
      Object.assign(dev, o[d] ?? {});
      if (Object.keys(dev).length) out[d] = dev;
      else delete out[d];
    }
    const { tablet: _t, mobile: _m, ...base } = o;
    Object.assign(out, clone(base));
  }
  return out;
}
function applyOwnTypo(from: PageBlock, blocks: PageBlock[]): void {
  const own = (from as unknown as { typo?: Record<string, TypoVals> }).typo;
  if (!own || !Object.keys(own).length) return;
  for (const b of blocks) {
    if (b.type === "section") { b.data.columns.forEach((c) => applyOwnTypo(from, c.blocks)); continue; }
    if (b.type !== "heading" && b.type !== "text") continue;
    const x = b as unknown as { typo?: Record<string, TypoVals> };
    const next: Record<string, TypoVals> = { ...(x.typo ?? {}) };
    const set = (k: string, v: TypoVals | undefined) => { if (v) next[k] = v; };
    // Los selectores convertidos de Pestañas son textos: heredan el ajuste de «disparador»
    const trigger = !!(b as unknown as { interact?: { on?: unknown[] } }).interact?.on?.length;
    if (b.type === "heading") set("title", overTypo(next.title, own.all, own.title));
    set("body", overTypo(next.body, own.all, own.body, trigger ? own.trigger : undefined));
    set("link", overTypo(next.link, own.link));
    if (Object.keys(next).length) x.typo = clone(next);
  }
}

/** Botón «sm» de Tarjetas (32 px, 14 px): el bloque «Botón» de serie es bastante mayor. */
const SMALL_BUTTON = {
  desktop: {
    minH: { kind: "len", len: { v: 32, u: "px" } }, w: { kind: "kw", kw: "fit-content" },
    pad: { t: { v: 4, u: "px" }, r: { v: 12, u: "px" }, b: { v: 4, u: "px" }, l: { v: 12, u: "px" } },
    radius: { all: { v: 6, u: "px" } }, fontSize: { v: 14, u: "px" }, weight: 500, lineHeight: 1.43,
  },
};
/** Precisión de un botón generado: la de serie del módulo y, encima, la que la persona fijó en el módulo. */
function buttonPrecisionFrom(from: PageBlock, serie: Record<string, unknown>): Record<string, unknown> {
  const own = (from as unknown as { bx?: { devices?: Record<string, Record<string, unknown>> } & Record<string, unknown> }).bx;
  const base = clone(serie) as { devices?: Record<string, Record<string, unknown>> };
  if (!own) return base;
  const devices = { ...(base.devices ?? {}) };
  for (const [d, spec] of Object.entries(own.devices ?? {})) devices[d] = { ...(devices[d] ?? {}), ...clone(spec) };
  return { ...base, ...clone(own), devices };
}
const withBx = (block: PageBlock, from: PageBlock, serie: Record<string, unknown>): PageBlock => {
  (block.data as unknown as { bx: unknown }).bx = buttonPrecisionFrom(from, serie);
  return block;
};

/** Estilo del módulo que la persona ha cambiado respecto al de serie. */
function ownStyle(b: PageBlock): Record<string, unknown> {
  const st = ((b as unknown as { style?: Record<string, unknown> }).style ?? {}) as Record<string, unknown>;
  const def = DEFAULT_BLOCK_STYLE as unknown as Record<string, unknown>;
  return Object.fromEntries(Object.entries(st).filter(([k, v]) => v !== undefined && (k === "hideOn" ? Array.isArray(v) && v.length > 0 : v !== def[k])));
}
/** El módulo tiene fondo o caja propios (no basta con espaciados, ancla o visibilidad). */
function hasOwnBox(b: PageBlock): boolean {
  const st = ownStyle(b);
  return hasOwnBackground(b) || ["border", "radius", "shadow", "minHeight"].some((k) => k in st);
}
/** «Medidas interiores» del módulo que no tienen destino en la composición: se avisan por parte. */
function innerLosses(b: PageBlock, kept: Record<string, readonly string[]>, losses: ConversionNote[]): void {
  const box = (b as unknown as { box?: Record<string, { geo?: Record<string, Record<string, unknown>> }> }).box ?? {};
  const lost = new Set<string>();
  for (const d of DEVS) for (const [region, spec] of Object.entries(box[d]?.geo ?? {})) {
    for (const field of Object.keys(spec ?? {})) if (!kept[region]?.includes(field)) lost.add(`${region}.${field}`);
  }
  for (const field of Array.from(lost)) losses.push({ code: "innerMeasure", field });
}
/** Ancho máximo del contenido del módulo: pasa al ancho del contenido de cada fila. */
function contentWidth(from: PageBlock, rows: PageBlock[]): void {
  const box = (from as unknown as { box?: Record<string, { geo?: { content?: { maxW?: unknown } } }> }).box ?? {};
  for (const d of DEVS) {
    const maxW = box[d]?.geo?.content?.maxW;
    if (!maxW) continue;
    for (const r of rows) (boxOf(r)[d] ??= {}).contentMax = clone(maxW);
  }
}

/** «Columnas en tableta / en móvil» del módulo: reparto propio de cada fila en ese dispositivo. */
function deviceColumns(d: { columnsTablet?: string; columnsMobile?: string }, rows: PageBlock[], perRow: number, losses: ConversionNote[]): void {
  for (const [device, raw] of [["tablet", d.columnsTablet], ["mobile", d.columnsMobile]] as const) {
    const n = raw && /^[1-6]$/.test(raw) ? Number(raw) : 0;
    if (!n) continue;
    for (const r of rows) {
      const data = r.data as unknown as { columns: unknown[]; devices?: Record<string, { layout: SectionLayout }> };
      data.devices = { ...(data.devices ?? {}), [device]: { layout: LAYOUT_BY_COLS(Math.min(n, data.columns.length)) } };
    }
    // Con varias filas, el módulo reparte todas las tarjetas seguidas: si no cuadran, cada fila deja su hueco
    if (rows.length > 1 && (n > perRow || perRow % n !== 0)) losses.push({ code: "deviceCols", field: device });
  }
}

/** Icono de una tarjeta como el del módulo (56 px): dibujo propio en un bloque «Icono»; archivo de imagen, en un bloque «Imagen». */
const CARD_ICON_PX = 56;
function cardIcon(url: string | undefined, svg: string | undefined): PageBlock | undefined {
  if (has(svg)) return createBlock("icon", { icon: "star", svg, label: "", alt: "", size: "m", align: "center", shape: "none", color: "text", boxPx: String(CARD_ICON_PX), glyphPx: String(CARD_ICON_PX) }) as PageBlock;
  if (!has(url)) return undefined;
  const img = createBlock("image", { url, alt: "", decorative: "on", shape: "default" }) as PageBlock;
  const box = boxOf(img);
  for (const d of DEVS) (box[d] ??= {}).geo = { content: { maxW: { kind: "len", len: px(CARD_ICON_PX) } } };
  return img;
}

/** Posición superpuesta del módulo, trasladada a «Posición y composición» del bloque. `inset`: relleno de la tarjeta que rodea a la columna. */
const SPOT_EDGE = 12;
const spotOf = (v: unknown): OverlaySpot | undefined => ((OVERLAY_SPOTS as readonly string[]).includes(v as string) ? (v as OverlaySpot) : undefined);
function floatBlock(block: PageBlock, spot: OverlaySpot, x: string | undefined, y: string | undefined, width: number, inset: (d: Dev) => number): void {
  const offset = (v: string | undefined) => {
    const n = v && v.trim() ? Number(v.replace(",", ".")) : 0;
    return Number.isFinite(n) ? Math.min(400, Math.max(-400, n)) : 0;
  };
  const [v, h] = spot;
  const dx = offset(x), dy = offset(y);
  (block as unknown as { pos: unknown }).pos = Object.fromEntries(DEVS.map((d) => {
    const edge = SPOT_EDGE - inset(d);
    return [d, {
      mode: "absolute", anchor: spot === "cc" ? "c" : spot, z: 10,
      x: px(h === "l" ? edge + dx : h === "r" ? edge - dx : dx),
      y: px(v === "t" ? edge + dy : v === "b" ? edge - dy : dy),
    }];
  }));
  const box = boxOf(block);
  for (const d of DEVS) (box[d] ??= {}).w = { kind: "len", len: px(width) };
  padOf(block, () => ({ t: px(0), r: px(0), b: px(0), l: px(0) }));
}

const offsetPx = (v: string | undefined): number => {
  const n = v && v.trim() ? Number(v.replace(",", ".")) : 0;
  return Number.isFinite(n) ? Math.min(400, Math.max(-400, n)) : 0;
};
/** Icono sobre la parte baja de la foto: sube con un margen negativo y devuelve el hueco debajo, para que el texto no se mueva. */
function tuckIcon(block: PageBlock, spot: OverlaySpot, x: string | undefined, y: string | undefined): void {
  const h = spot[1];
  const dx = offsetPx(x);
  const mt = Math.min(800, Math.max(-120, -(CARD_ICON_PX + SPOT_EDGE) + offsetPx(y)));
  // La caja del icono se coloca a su lado («Colocación» del bloque) y el borde es su relleno: no depende de la anchura de la tarjeta
  const left = h === "l" ? Math.max(0, SPOT_EDGE + dx) : 0;
  const right = h === "r" ? Math.max(0, SPOT_EDGE - dx) : 0;
  const box = boxOf(block);
  for (const d of DEVS) Object.assign((box[d] ??= {}), { w: { kind: "len", len: px(CARD_ICON_PX + left + right) }, place: h === "l" ? "start" : h === "r" ? "end" : "center" });
  padOf(block, () => ({ t: px(0), b: px(0), l: px(left), r: px(right) }));
  (block as unknown as { space: unknown }).space = Object.fromEntries(DEVS.map((d) => [d, { mt: px(mt), mb: px(Math.max(-120, -(CARD_ICON_PX + mt))) }]));
  (block as unknown as { pos: unknown }).pos = Object.fromEntries(DEVS.map((d) => [d, { mode: "relative", z: 10 }]));
}

/**
 * Estilos por parte (`parts`) del módulo: pasan a la pieza que recibe ese texto. Donde la pieza pinta la misma parte (titular,
 * antetítulo, texto del botón) se copian tal cual; en un texto libre, como tipografía propia. Lo que no cabe se avisa.
 */
interface PartMove { block: PageBlock; used: Set<string>; texts: Array<[PageBlock, PartStyle]> }
const partMove = (block: PageBlock): PartMove => ({ block, used: new Set(), texts: [] });
const TEXT_PROPS = new Set(["v", "color", "weight", "italic", "upper", "underline", "leading", "tracking", "size", "align", "type", "tablet", "mobile"]);
const BOX_PROPS = ["bg", "bg2", "radius", "pad", "lift", "hoverBg", "button"];
function movePart(mv: PartMove, key: string, to: PageBlock, as?: string): void {
  const raw = (mv.block as unknown as { parts?: PartStyles }).parts?.[key];
  if (!raw) return;
  // Una parte interior sin editar no se aplica en el módulo: tampoco hay que trasladarla
  if (partIdle(mv.block as unknown as { type: string; parts?: PartStyles }, key)) { mv.used.add(key); return; }
  const style = normalizeParts({ [key]: raw })?.[key];
  if (!style) return;
  if (as) {
    if (as === "label" && BOX_PROPS.some((k) => k in style)) return;
    const target = to as unknown as { parts?: PartStyles };
    target.parts = { ...(target.parts ?? {}), [as]: clone(style) };
  } else {
    const device = (d: PartStyle["tablet"]) => !d || Object.keys(d).every((k) => k === "size" || k === "type");
    const fluid = [style.type, style.tablet?.type, style.mobile?.type].some((t) => !!t?.fontSize && "min" in t.fontSize);
    if (Object.keys(style).some((k) => !TEXT_PROPS.has(k)) || !device(style.tablet) || !device(style.mobile) || fluid || style.align === "right") return;
    mv.texts.push([to, style]);
  }
  mv.used.add(key);
}
/** Tipografía propia equivalente a los ajustes de una parte, sobre la de serie y la del módulo (lo más concreto gana). */
function applyPartTexts(mv: PartMove): void {
  const values = (p: { size?: PartStyle["size"]; type?: PartStyle["type"] } | undefined, big: 0 | 1): Record<string, unknown> => {
    const t = p?.type;
    return {
      ...(p?.size ? { fontSize: { v: PART_SIZE_REM[p.size][big], u: "rem" } } : {}),
      ...(t?.fontSize && "v" in t.fontSize ? { fontSize: clone(t.fontSize) } : {}),
      ...(t?.lineHeight !== undefined ? { lineHeight: { v: t.lineHeight, u: "n" } } : {}),
      ...(t?.letterSpacing !== undefined ? { letterSpacing: { v: t.letterSpacing, u: "em" } } : {}),
      ...(t?.fontWeight !== undefined ? { weight: t.fontWeight } : {}),
    };
  };
  for (const [block, p] of mv.texts) {
    const x = block as unknown as { typo?: Record<string, TypoVals>; data: { align?: string } };
    const base: TypoVals = {
      ...(p.color ? { color: p.color } : {}),
      ...(p.weight ? { weight: p.weight === "bold" ? 700 : p.weight === "medium" ? 500 : 400 } : {}),
      ...(p.italic ? { fontStyle: "italic" } : {}),
      ...(p.upper ? { transform: "uppercase" } : {}),
      ...(p.underline ? { deco: { line: "underline" } } : {}),
      ...(p.leading ? { lineHeight: { v: p.leading === "tight" ? 1.1 : p.leading === "loose" ? 1.8 : 1.5, u: "n" } } : {}),
      ...(p.tracking === "wide" ? { letterSpacing: { v: 0.08, u: "em" } } : {}),
      ...values(p, 1),
    };
    for (const d of ["tablet", "mobile"] as const) {
      const own = { ...(p.size || p.type ? values(p, 0) : {}), ...values(p[d], 0) };
      if (Object.keys(own).length) base[d] = own;
    }
    const next = overTypo(x.typo?.body, base);
    if (next) x.typo = { ...(x.typo ?? {}), body: next };
    if (p.align) x.data.align = p.align;
  }
}
/** Lo que quede sin destino (o los estilos por parte de «Apariencia») se avisa. */
function partsLoss(mv: PartMove, losses: ConversionNote[]): void {
  applyPartTexts(mv);
  const b = mv.block as unknown as { parts?: Record<string, unknown>; partLooks?: Record<string, unknown> };
  if (Object.keys(b.parts ?? {}).some((k) => !mv.used.has(k)) || (b.partLooks && Object.keys(b.partLooks).length)) losses.push({ code: "parts" });
}

/** Tarjeta de varias columnas (anverso y reverso, o foto a un lado): la foto llega a los bordes y cada columna lleva su relleno. */
function padColumns(sec: PageBlock, columns: PageBlock[][], m: Measures, media: Set<PageBlock>, gapOf: (block: PageBlock) => number): void {
  const zero = () => ({ t: px(0), r: px(0), b: px(0), l: px(0) });
  padOf(sec, zero);
  cardBox(sec as unknown as Record<string, unknown>, m);
  for (const column of columns) {
    column.forEach((block, k) => {
      padOf(block, (d) => {
        if (media.has(block)) return zero();
        const first = k === 0 || (k === 1 && media.has(column[0]));
        return { t: first ? m[d].pad.t : px(gapOf(block)), r: m[d].pad.r, b: k === column.length - 1 ? m[d].pad.b : px(0), l: m[d].pad.l };
      });
      if (block.type === "text") trimParagraph(block);
    });
  }
}

/**
 * Sustituye la foto (primer bloque de la tarjeta, ya sin relleno) por un contenedor con la foto y el icono superpuesto: el icono se
 * ancla a ese contenedor, que mide lo que la foto, así que cae donde en el módulo a cualquier anchura.
 */
function layerOverPhoto(card: PageBlock, icon: PageBlock, spot: OverlaySpot, x: string | undefined, y: string | undefined): void {
  const kids = (card as unknown as { data: { columns: { blocks: PageBlock[] }[] } }).data.columns[0].blocks;
  const photo = kids[0];
  const wrap = section("1", [[photo, icon]], { gap: "none", valign: "top", vspace: "none" }) as unknown as Record<string, unknown>;
  wrap.style = { ...((wrap.style as Record<string, unknown>) ?? {}), padTop: "0", padBottom: "0", padX: "0" };
  // El relleno nulo de la foto pasa a valer también para el contenedor que la sustituye
  padOf(wrap as unknown as PageBlock, () => ({ t: px(0), r: px(0), b: px(0), l: px(0) }));
  floatBlock(icon, spot, x, y, CARD_ICON_PX, () => 0);
  kids[0] = wrap as unknown as PageBlock;
}

/** Sección de una tarjeta con TODO lo que lleva (diseños «Foto arriba», «Contenido sobre la foto» y «Anverso y reverso»). */
function cardSection(b: BlockOf<"cards">, item: CardItem, i: number, losses: ConversionNote[], gone: Set<string>, priced: boolean, mv: PartMove, canLayer: boolean): PageBlock {
  const part = (block: PageBlock, field: string, to?: string) => movePart(mv, `items.${i}.${field}`, block, to);
  const d = b.data;
  const overlay = d.variant === "overlay";
  const flip = d.variant === "flip";
  // «Texto sobre la foto» y el anverso de una tarjeta giratoria no pintan etiqueta, datos ni precio: no pueden aparecer al convertir
  if ((overlay || flip) && [item.badge, item.meta, item.price, item.priceLabel, item.priceNote].some(has)) losses.push({ code: overlay ? "overlayUnseen" : "flipUnseen", n: i + 1 });
  const c: CardItem = overlay || flip ? { ...item, badge: "", meta: "", price: "", priceLabel: "", priceNote: "" } : item;
  if (overlay && has(c.imageUrl) && has(c.imageAlt)) losses.push({ code: "itemField", n: i + 1, field: "imageAlt" });
  const centered = overlay || flip || d.cardAlign === "center";
  const align = centered ? ("center" as const) : ("left" as const);
  const ratio = flip ? ("4-3" as const) : RATIO[d.cardRatio ?? "auto"];
  const photo = (url: string, alt: string | undefined, focus: string | undefined) =>
    createBlock("image", { url, alt: alt ?? "", ...(has(alt) ? {} : { decorative: "on" as const }), ratio, ratioMobile: ratio, focusY: FOCUS_Y[focus ?? "center"] ?? "50" }) as PageBlock;
  const kids: PageBlock[] = [];
  const media = new Set<PageBlock>();
  if (!overlay && has(c.imageUrl)) kids.push(photo(c.imageUrl, c.imageAlt, c.imageFocus));
  // Sin foto, el módulo deja un recuadro con su proporción: el bloque «Imagen» lo reserva
  else if (!overlay && !flip && !gone.has(`items.${i}.imageUrl`)) kids.push(createBlock("image", { url: "", alt: "", decorative: "on", emptySlot: "on", ratio, ratioMobile: ratio }) as PageBlock);
  kids.forEach((k) => media.add(k));
  const horizontal = !overlay && !flip && d.cardOrientation === "horizontal" && media.size > 0;

  // Icono: el módulo lo pinta sobre la foto y en las caras; en «Foto arriba», solo si se activó o tiene posición propia
  const spot = flip ? undefined : spotOf(d.iconPos);
  const icon = overlay || flip || d.standardIcon === "on" || spot ? cardIcon(c.iconUrl, c.iconSvg) : undefined;
  // En «Foto arriba» los puntos de arriba caen igual sobre la foto; con la foto a un lado, su columna es la de la foto
  const floating = icon && spot && (overlay || horizontal || spot[0] === "t") ? icon : undefined;
  // En «Foto arriba», los puntos de abajo: el icono va tras la foto y sube sobre ella con márgenes (valen con cualquier altura de foto)
  const tucked = icon && spot && !floating && !overlay && !flip && spot[0] === "b" && media.size > 0 ? icon : undefined;
  // En «Foto arriba», los puntos centrales: foto e icono comparten un contenedor propio (si cabe otro nivel de secciones)
  const layered = icon && spot && !floating && !overlay && !flip && spot[0] === "c" && media.size > 0 && canLayer ? icon : undefined;
  if (icon && !floating && !tucked && !layered) {
    kids.push(icon);
    if (spot || (overlay && !has(c.iconSvg))) losses.push({ code: "overlayIcon", n: i + 1 });
  }
  // El antetítulo propio manda sobre el título; si además hay etiqueta de la foto, se conserva como texto aparte
  const copy = (value: string, field: string) => { const t = textBlock(paragraphs(value), align); part(t, field); kids.push(t); };
  if (has(c.eyebrow) && has(c.badge)) copy(c.badge as string, "badge");
  const label = (has(c.eyebrow) ? c.eyebrow : c.badge) ?? "";
  const labelField = has(c.eyebrow) ? "eyebrow" : "badge";
  // Con el título quitado no queda un titular vacío
  if (gone.has(`items.${i}.title`) && has(label)) copy(label, labelField);
  else if (has(c.title) || has(label)) {
    const h = heading(c.title ?? "", label, "h3", align);
    part(h, "title", "title");
    if (has(label)) part(h, labelField, "eyebrow");
    kids.push(h);
  }
  if (has(c.meta)) copy(c.meta, "meta");
  if (has(c.text)) copy(c.text, "text");
  // Precio como en el módulo: rótulo y aclaración pequeños, y el importe grande, cada uno en su texto
  const priceParts: PageBlock[] = [];
  if (priced && !overlay && !flip) {
    const piece = (value: string, field: string, size: number, line: number, strong: boolean) => {
      const t = textBlock(paragraphs(value), align);
      part(t, field);
      typography(t, "body", { size, line, ...(strong ? { weight: 600, color: "foreground" } : { color: "muted-foreground" }) });
      priceParts.push(t);
      kids.push(t);
    };
    if (has(c.priceLabel)) piece(c.priceLabel, "priceLabel", 12, 16, false);
    if (has(c.price)) piece(c.price, "price", 24, 32, true);
    if (has(c.priceNote)) piece(c.priceNote, "priceNote", 12, 16, false);
  }
  const two = has(c.button2Label) && has(c.button2Url);
  const small = (labelText: string, url: string, variant: "primary" | "outline", field: string) => {
    const btn = withBx(buttonBlock(labelText, url, variant, align), b, { devices: SMALL_BUTTON });
    part(btn, field, "label");
    return btn;
  };
  if (has(c.buttonLabel) && has(c.buttonUrl)) kids.push(small(c.buttonLabel, c.buttonUrl, two || flip ? "primary" : "outline", "buttonLabel"));
  if (two) kids.push(small(c.button2Label as string, c.button2Url as string, "outline", "button2Label"));

  // Reverso: foto, icono, título, texto y botón propios
  const back: PageBlock[] = [];
  if (flip) {
    if (has(c.backImageUrl)) { const img = photo(c.backImageUrl, c.backImageAlt, undefined); media.add(img); back.push(img); }
    const backIcon = cardIcon(c.backIconUrl, c.backIconSvg);
    if (backIcon) back.push(backIcon);
    if (has(c.backTitle)) { const h = heading(c.backTitle, "", "h3", align); part(h, "backTitle", "title"); back.push(h); }
    if (has(c.backText)) { const t = textBlock(paragraphs(c.backText), align); part(t, "backText"); back.push(t); }
    if (has(c.backButtonLabel) && has(c.backButtonUrl)) back.push(small(c.backButtonLabel, c.backButtonUrl, "primary", "backButtonLabel"));
    if (!back.length) back.push(textBlock("<p></p>"));
  }

  // Campos del elemento sin destino
  for (const [k, v] of Object.entries(c)) {
    if (ITEM_KEYS_MAPPED.has(k) || k.startsWith("back")) continue;
    if (v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  }
  if (has(c.badgeState)) losses.push({ code: "badgeState", n: i + 1 });

  const layers: BgLayer[] = [];
  if (overlay) {
    if (has(c.imageUrl)) layers.push({ kind: "image", url: c.imageUrl, fit: "cover", posX: 50, posY: FOCUS_PCT[c.imageFocus ?? "center"] ?? 50, opacity: 100, blend: "normal" });
    const col = /^#[0-9a-f]{6}$/i.test(c.overlayColor ?? "") ? (c.overlayColor as string) : "#000000";
    const op = Number(c.overlayOpacity);
    layers.push({ kind: "color", color: col, opacity: Number.isFinite(op) && c.overlayOpacity !== "" ? Math.min(100, Math.max(0, op)) : 60, blend: "normal" });
  }
  if (c.app?.layers?.length) layers.push(...(JSON.parse(JSON.stringify(c.app.layers)) as BgLayer[]));

  const bleed = !overlay && !flip && media.size > 0;
  for (const k of [...kids, ...back]) {
    if (k.type === "heading") typography(k, "title", { size: 18, line: 28, weight: 600 });
    if (k.type === "text" && !overlay && !priceParts.includes(k)) typography(k, "body", { size: 14, line: 20, color: "muted-foreground" });
  }
  if (!kids.length) kids.push(textBlock("<p></p>"));
  const columns = flip ? [kids, back] : horizontal ? [kids.filter((k) => media.has(k)), kids.filter((k) => !media.has(k))] : [kids];
  const base = section(flip ? "1-1" : horizontal ? "2-3" : "1", columns, horizontal ? { gap: "none", valign: "stretch" } : { gap: "s", valign: "top", ...(flip ? { composition: "flip" } : {}) });
  const card = base as unknown as Record<string, unknown>;
  const style: Record<string, unknown> = {
    ...((base as unknown as { style?: Record<string, unknown> }).style ?? {}),
    border: BORDER[d.cardBorder ?? "auto"] ?? "thin",
    radius: RADIUS[d.cardRadius ?? "auto"] ?? "l",
    shadow: SHADOW[d.cardShadow ?? "auto"] ?? "s",
    ...(overlay ? { tone: "light", minHeight: "custom", minHeightPx: 352 } : {}),
    ...(c.app?.text ? { tone: c.app.text } : {}),
    padTop: "0", padBottom: "0", padX: "0",
  };
  card.style = style;
  const m = measures(b, 20);
  const gapOf = (block: PageBlock) => (block === priceParts[0] ? 24 : priceParts.includes(block) ? 0 : block.type === "button" ? 12 : 8);
  if (overlay) cardBox(card, m);
  else if (flip || horizontal) padColumns(base, columns, m, media, gapOf);
  else stackCard(base, kids.map((block, k) => ({ block, gap: k === 0 ? 0 : gapOf(block), text: block.type === "text" })), m, bleed);
  if (tucked && spot) {
    tuckIcon(tucked, spot, d.iconX, d.iconY);
    (base as unknown as { data: { columns: { blocks: PageBlock[] }[] } }).data.columns[0].blocks.splice(1, 0, tucked);
  }
  if (floating && spot) {
    floatBlock(floating, spot, d.iconX, d.iconY, CARD_ICON_PX, (dev) => (overlay ? m[dev].pad.l.v : 0));
    (base as unknown as { data: { columns: { blocks: PageBlock[] }[] } }).data.columns[0].blocks.push(floating);
  }
  if (layered && spot) layerOverPhoto(base, layered, spot, d.iconX, d.iconY);
  if (layers.length) card.layers = layers;
  const look = cardSurface(c.app?.look, !overlay && !layers.length, d.cardBorder === "strong", String(style.radius));
  if (look) card.look = look;
  const link = itemLink(c, d.cardLinkAll === "on");
  if (link) card.link = link;
  return card as unknown as PageBlock;
}

/**
 * Medidas EFECTIVAS del módulo de origen por dispositivo (H75-02): lo que la persona fijó en `box.<dispositivo>.geo` (separación de la rejilla en
 * `content`; relleno, anchura máxima y altura mínima de cada tarjeta en `items`), con decimales y unidades tal cual; si no hay valor propio, el de serie del módulo.
 */
const DEVS = ["desktop", "tablet", "mobile"] as const;
type Dev = (typeof DEVS)[number];
const SIDES = ["t", "r", "b", "l"] as const;
type AnyLen = { v: number; u: string };
const px = (v: number): AnyLen => ({ v, u: "px" });
interface Meas { gapX: AnyLen; gapY: AnyLen; pad: Record<(typeof SIDES)[number], AnyLen>; minH?: unknown; maxW?: unknown }
type Measures = Record<Dev, Meas>;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isLen = (v: unknown): v is AnyLen => !!v && typeof v === "object" && typeof (v as AnyLen).v === "number" && typeof (v as AnyLen).u === "string";
/** Separación de serie de la rejilla (móvil 20, resto 24) y relleno de serie de la tarjeta (Tarjetas 20, Ventajas 24). */
function measures(b: PageBlock, defPad: number): Measures {
  const box = ((b as unknown as { box?: Record<string, { geo?: { content?: Record<string, unknown>; items?: Record<string, unknown> } }> }).box ?? {});
  const out = {} as Measures;
  for (const d of DEVS) {
    const g = box[d]?.geo ?? {};
    const gap = d === "mobile" ? 20 : 24;
    const ip = (g.items?.pad ?? {}) as Record<string, unknown>;
    const pad = {} as Meas["pad"];
    for (const side of SIDES) pad[side] = isLen(ip[side]) ? clone(ip[side] as AnyLen) : px(defPad);
    out[d] = {
      gapX: isLen(g.content?.gapX) ? clone(g.content!.gapX as AnyLen) : px(gap),
      gapY: isLen(g.content?.gapY) ? clone(g.content!.gapY as AnyLen) : px(gap),
      pad,
      ...(g.items?.minH ? { minH: clone(g.items.minH) } : {}),
      ...(g.items?.maxW ? { maxW: clone(g.items.maxW) } : {}),
    };
  }
  return out;
}
type BoxMap = Record<string, Record<string, unknown>>;
const boxOf = (block: PageBlock): BoxMap => ((block as unknown as { box?: BoxMap }).box ??= {});
/** Rejilla: separaciones horizontal y vertical exactas. */
function gridBox(row: PageBlock, m: Measures): void {
  const box = boxOf(row);
  for (const d of DEVS) {
    const spec = (box[d] ??= {}) as { cols?: Record<string, unknown> };
    const cols = (spec.cols ??= {});
    if (!cols.gapX) cols.gapX = clone(m[d].gapX);
    if (!cols.gapY) cols.gapY = clone(m[d].gapY);
  }
}
/** Tarjeta: relleno por lado, anchura máxima y altura mínima exactos; el relleno de serie del bloque se pasa a 0 para no sumarse. */
function cardBox(sec: Record<string, unknown>, m: Measures): void {
  const st = (sec.style ??= {}) as Record<string, unknown>;
  st.padTop = "0"; st.padBottom = "0"; st.padX = "0";
  const box = boxOf(sec as unknown as PageBlock);
  for (const d of DEVS) {
    const spec = (box[d] ??= {}) as Record<string, unknown> & { geo?: { page?: { pad?: Record<string, unknown> } } };
    const pad = (((spec.geo ??= {}).page ??= {}).pad ??= {});
    for (const side of SIDES) if (!pad[side]) pad[side] = clone(m[d].pad[side]);
    if (m[d].minH && !spec.minH) spec.minH = clone(m[d].minH);
    if (m[d].maxW && !spec.maxW) spec.maxW = clone(m[d].maxW);
  }
}
/**
 * El `box` del módulo viaja a la primera fila (`carryBlockProps`), pero sus partes `content` e `items` ya están traducidas a las filas y tarjetas:
 * se quitan del `box` trasladado (una sección no las tiene) y se devuelven a la fila las medidas calculadas, sin pisar las propias de la persona.
 */
function reapplyBox(first: PageBlock, mine: BoxMap | undefined): PageBlock {
  const box = ((first as unknown as { box?: BoxMap }).box ?? {}) as BoxMap;
  for (const d of Object.keys(box)) {
    const geo = (box[d] as { geo?: Record<string, unknown> }).geo;
    if (geo) { delete geo.content; delete geo.items; if (!Object.keys(geo).length) delete (box[d] as { geo?: unknown }).geo; }
  }
  for (const d of DEVS) {
    const src = mine?.[d] as { cols?: Record<string, unknown>; geo?: { page?: { pad?: Record<string, unknown> } } } | undefined;
    if (!src) continue;
    const spec = (box[d] ??= {}) as { cols?: Record<string, unknown>; geo?: { page?: { pad?: Record<string, unknown> } } };
    if (src.cols) { const cols = (spec.cols ??= {}); for (const k of Object.keys(src.cols)) if (!cols[k]) cols[k] = clone(src.cols[k]); }
    if (src.geo?.page?.pad) { const pad = (((spec.geo ??= {}).page ??= {}).pad ??= {}); for (const k of Object.keys(src.geo.page.pad)) if (!pad[k]) pad[k] = clone(src.geo.page.pad[k]); }
  }
  (first as unknown as { box?: BoxMap }).box = box;
  return first;
}

/** Fondo o caja propios con varias piezas: una sección que las envuelve recibe todos los ajustes del módulo. */
function wrapAll(from: PageBlock, pieces: PageBlock[], data: Record<string, unknown> = {}): PageBlock {
  const wrap = carryBlockProps(from, section("1", [pieces], { gap: "none", valign: "top", vspace: "none", ...data }));
  // Las medidas interiores y la tipografía ya están en las piezas
  for (const spec of Object.values((wrap as unknown as { box?: Record<string, { geo?: Record<string, unknown> }> }).box ?? {})) {
    delete spec.geo?.content;
    delete spec.geo?.items;
  }
  delete (wrap as unknown as { typo?: unknown }).typo;
  return wrap;
}

/**
 * «Presentación: Carrusel» de Tarjetas: una sección en modo carrusel con una tarjeta por diapositiva. Hasta ocho, una columna por
 * tarjeta; con más, una sola columna y «Diapositivas: cada módulo de la columna» (una sección no admite más de ocho columnas).
 */
const CAROUSEL_COLUMNS = 8;
function cardCarousel(d: BlockOf<"cards">["data"], cards: PageBlock[], perRow: number): PageBlock {
  const own = (v: string | undefined, fallback: number) => (v && /^[1-6]$/.test(v) ? v : String(fallback));
  const many = cards.length > CAROUSEL_COLUMNS;
  return section(many ? "1" : LAYOUT_BY_COLS(cards.length), many ? [cards] : cards.map((x) => [x]), {
    composition: "carousel", vspace: "none", ...(many ? { carSlides: "blocks" } : {}),
    carViewDesktop: String(perRow), carViewTablet: own(d.columnsTablet, Math.min(2, perRow)), carViewMobile: own(d.columnsMobile, 1),
  });
}

/** Ocupaciones de una rejilla de 12 para `n` columnas de `perRow` por fila (filas automáticas). */
const spansFor = (n: number, perRow: number): string => Array.from({ length: n }, () => String(Math.floor(12 / perRow))).join("-");
const LAYOUT_BY_COLS = (n: number): SectionLayout => (n <= 1 ? "1" : n === 2 ? "1-1" : n === 3 ? "1-1-1" : n === 4 ? "1-1-1-1" : n === 5 ? "1-1-1-1-1" : n === 6 ? "1-1-1-1-1-1" : n === 7 ? "1-1-1-1-1-1-1" : "1-1-1-1-1-1-1-1");

/** Rejilla de tarjetas: una sección por fila de `perRow` tarjetas; la última fila conserva el ancho de las demás (huecos o ocupación exacta). */
function grid(cards: PageBlock[], perRow: number, m: Measures): PageBlock[] {
  const per = Math.min(8, Math.max(1, Math.floor(perRow) || 1));
  const out: PageBlock[] = [];
  for (let i = 0; i < cards.length; i += per) {
    const slice = cards.slice(i, i + per);
    const cols: PageBlock[][] = slice.map((x) => [x]);
    const partial = slice.length < per;
    // Fila incompleta: ocupación exacta de la rejilla de 12 si es entera; si no, columnas vacías hasta completar la fila
    const exact = partial && per <= 6 && 12 % per === 0;
    if (partial && !exact) while (cols.length < per) cols.push([]);
    const row = section(LAYOUT_BY_COLS(cols.length), cols, { gap: "m", valign: "stretch", vspace: "none", ...(exact ? { spans: spansFor(slice.length, per) } : {}) });
    gridBox(row, m);
    // Hueco vertical entre filas = la separación de la rejilla original (abajo de cada fila, salvo la última)
    if (i + per < cards.length) {
      const box = (row as unknown as { box: Record<string, { geo?: { page?: { pad?: Record<string, unknown> } } }> }).box;
      for (const d of DEVS) {
        const spec = (box[d] ??= {});
        const pad = ((spec.geo ??= {}).page ??= {}).pad ??= {};
        if (!pad.b) pad.b = clone(m[d].gapY);
      }
    }
    out.push(row);
  }
  return out.length ? out : [section("1", [[]])];
}

const SUBTITLE_MAX = 300;
function headerBlocks(title: string, intro: string, mv: PartMove): PageBlock[] {
  if (!has(title) && !has(intro)) return [];
  // El subtítulo del titular admite 300 caracteres: una introducción más larga va ENTERA en un texto propio, sin recortar
  const long = has(intro) && intro.length > SUBTITLE_MAX;
  const head = heading(title, "", "h2", "center", long ? "" : intro ?? "");
  movePart(mv, "title", head, "title");
  if (!long) { movePart(mv, "intro", head, "subtitle"); return [head]; }
  const text = textBlock(paragraphs(intro), "center");
  movePart(mv, "intro", text);
  return [head, text];
}

function componentLosses(b: PageBlock, losses: ConversionNote[]): void {
  const comp = (b as unknown as { comp?: { def?: unknown; inst?: unknown } }).comp;
  if (comp?.def) losses.push({ code: "componentDef" });
  // Valores, filas y variante de una instancia de componente: no existen en los bloques libres
  if (comp?.inst && typeof comp.inst === "object" && Object.keys(comp.inst as object).length) losses.push({ code: "componentInst" });
}

function cardsPlan(original: BlockOf<"cards">, first: boolean, nested: boolean): CompositionPlan | { reason: ConversionReason } {
  const { block: b, gone, lost } = dropHiddenParts(original);
  const d = b.data;
  const losses: ConversionNote[] = lost ? [{ code: "hiddenParts" }] : [];
  const notes: ConversionNote[] = [];
  if (!d.items.length) return { reason: { code: "empty" } };
  const carousel = d.layout === "carousel";
  for (const k of Object.keys(d)) if (!BLOCK_DATA_MAPPED.has(k) && (d as unknown as Record<string, unknown>)[k] !== undefined && (d as unknown as Record<string, unknown>)[k] !== "") losses.push({ code: "blockField", field: k });
  componentLosses(b, losses);
  const mv = partMove(b);
  const perRow = Number(d.columns) || 3;
  // Con fondo o caja propios y varias piezas, una sección lo envuelve todo: se sabe antes porque gasta un nivel de anidación
  const rowCount = carousel ? 1 : Math.ceil(d.items.length / Math.min(8, Math.max(1, Math.floor(perRow) || 1)));
  const wrap = !nested && (has(d.title) || has(d.intro) ? 1 : 0) + rowCount > 1 && hasOwnBox(b);
  const cards = d.items.map((c, i) => cardSection(b, c, i, losses, gone, has(original.data.items[i].price), mv, !nested && !wrap));
  innerLosses(b, { content: ["gapX", "gapY", "maxW"], items: ["pad", "minH", "maxW"] }, losses);
  const header = headerBlocks(d.title, d.intro, mv);
  const rows = carousel ? [cardCarousel(d, cards, perRow)] : grid(cards, perRow, measures(b, 20));
  if (!wrap) {
    const mine0 = clone(boxOf(rows[0]));
    rows[0] = reapplyBox(carryBlockProps(b, rows[0]), mine0);
    shareRowStyle(b, rows);
  }
  contentWidth(b, rows);
  if (!carousel) deviceColumns(d, rows, perRow, losses);
  if (rows.length > 1) {
    notes.push({ code: "rows" });
    if (!wrap && hasOwnBackground(b)) losses.push({ code: "rowsLook" });
  }
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  if (!wrap && header.length && hasOwnBox(b)) losses.push({ code: "headerLook" });
  moduleFrame(b, header, rows, first);
  applyOwnTypo(b, [...header, ...rows]);
  partsLoss(mv, losses);
  if (wrap) return { blocks: [wrapAll(b, [...header, ...rows])], losses, notes };
  return { blocks: [...header, ...rows].map((x, k) => (k === 0 && x === rows[0] ? x : carryVisibility(b, x))), losses, notes };
}

/** Ajustes propios de un icono concreto («Estilo» de esa parte) que el bloque «Icono» puede repetir tal cual. */
const ICON_PART_KEYS = new Set(["v", "color", "bg", "bg2", "radius", "size"]);
const ICON_PART_RADIUS: Record<string, string> = { none: "0", s: "6", m: "12", l: "24", full: "999" };
const ICON_PART_BOX: Record<string, number> = { s: 32, m: 56, l: 80, xl: 112 };
/** Campos del bloque «Icono» equivalentes a la parte. Si algo no cabe (colores del tema, alineación, tableta o móvil…), queda sin usar y se avisa. */
function iconPartData(mv: PartMove, key: string): Record<string, string> {
  const raw = (mv.block as unknown as { parts?: PartStyles }).parts?.[key];
  if (!raw) return {};
  if (partIdle(mv.block as unknown as { type: string; parts?: PartStyles }, key)) { mv.used.add(key); return {}; }
  const style = normalizeParts({ [key]: raw })?.[key];
  if (!style || Object.keys(style).some((k) => !ICON_PART_KEYS.has(k))) return {};
  if ([style.color, style.bg, style.bg2].some((c) => c !== undefined && !c.startsWith("#"))) return {};
  mv.used.add(key);
  const box = style.size ? ICON_PART_BOX[style.size] : 0;
  return {
    ...(style.color ? { glyphColor: style.color } : {}),
    ...(style.bg ? { boxColor: style.bg, ...(style.bg2 ? { boxColor2: style.bg2 } : {}) } : {}),
    ...(style.radius ? { radiusPx: ICON_PART_RADIUS[style.radius] } : {}),
    ...(box ? { boxPx: String(box), glyphPx: String(Math.round(box * 0.55)) } : {}),
  };
}

function featureSection(b: BlockOf<"features">, f: FeatureItem, i: number, losses: ConversionNote[], gone: Set<string>, mv: PartMove): PageBlock {
  const kids: PageBlock[] = [];
  const part = (block: PageBlock, field: string, to?: string) => movePart(mv, `items.${i}.${field}`, block, to);
  const rowsVariant = b.data.variant === "rows";
  const shape = b.data.iconShape ?? (rowsVariant ? "circle" : "auto");
  // Medidas del icono del módulo: recuadro, dibujo y esquinas, como campos propios y editables del bloque «Icono»
  const preset = b.data.iconSize === "s" ? [36, 16] : b.data.iconSize === "m" || (rowsVariant && !b.data.iconSize) ? [48, 24] : b.data.iconSize === "l" ? [64, 32] : [44, 20];
  const iconData = {
    icon: f.icon || "star", ...(f.svg ? { svg: f.svg } : {}), label: "", alt: "", size: "m", align: "left", shape: shape === "none" ? "none" : "circle", color: "brand",
    boxPx: b.data.iconBoxPx || String(preset[0]), glyphPx: b.data.iconGlyphPx || String(preset[1]), radiusPx: b.data.iconRadiusPx || (shape === "circle" ? "999" : shape === "none" ? "0" : "12"),
    ...(b.data.iconColor ? { glyphColor: b.data.iconColor } : {}), ...(b.data.iconBg && shape !== "none" ? { boxColor: b.data.iconBg } : {}),
    ...(f.hoverIcon ? { hoverIcon: f.hoverIcon } : {}),
    ...(f.hoverSvg ? { hoverSvg: f.hoverSvg } : {}),
  };
  const ownIcon = () => iconPartData(mv, `items.${i}.icon`);
  // Foto o icono quitados: el módulo no pinta ninguno de los dos
  const noMedia = gone.has(`items.${i}.icon`) && !has(f.imageUrl) || gone.has(`items.${i}.imageUrl`);
  const image = has(f.imageUrl) && !noMedia;
  // Con posición propia, el módulo pinta el icono superpuesto y, si la hay, también la foto
  const spot = spotOf(b.data.iconPos);
  const floating = spot && !gone.has(`items.${i}.icon`) ? (createBlock("icon", Object.assign(iconData, ownIcon()) as never) as PageBlock) : undefined;
  if (noMedia || (spot && !image)) { /* nada */ }
  else if (image) kids.push(createBlock("image", { url: f.imageUrl!, alt: f.imageAlt ?? "", ...(has(f.imageAlt) ? {} : { decorative: "on" as const }), ...(rowsVariant ? {} : { ratio: "4-3" as const, ratioMobile: "4-3" as const }) }) as PageBlock);
  else kids.push(createBlock("icon", Object.assign(iconData, ownIcon()) as never) as PageBlock);
  if (has(f.title) || has(f.eyebrow)) { const t = heading(f.title ?? "", f.eyebrow ?? "", "h3", "left"); typography(t, "title", { size: 18, line: 28, weight: 600 }); part(t, "title", "title"); part(t, "eyebrow", "eyebrow"); kids.push(t); }
  if (has(f.text)) { const t = textBlock(paragraphs(f.text)); part(t, "text"); typography(t, "body", rowsVariant ? { size: 15, line: 24, color: "muted-foreground" } : { size: 14, line: 20, color: "muted-foreground" }); kids.push(t); }
  // En el módulo es un enlace de texto subrayado, no un botón
  if (has(f.linkLabel) && has(f.linkUrl)) {
    const link = buttonBlock(f.linkLabel, f.linkUrl, "outline", "left");
    (link.data as unknown as { variant: string }).variant = "link";
    part(link, "linkLabel", "label");
    kids.push(withBx(link, b, { devices: { desktop: { fontSize: px(14), weight: 600, decoration: "underline", border: { w: { b: 0 } } } } }));
  }
  // «Debajo del texto»: el icono o la foto cierran la pieza. A los lados no tiene equivalente (se avisa en el plan)
  if (b.data.iconPlace === "bottom" && !spot && !image && !noMedia) kids.push(kids.shift()!);
  // A un lado: el icono se ancla a su esquina y el texto deja su hueco (no hace falta otro nivel de columnas)
  const side = !spot && !image && !noMedia && (b.data.iconPlace === "left" || b.data.iconPlace === "right") ? b.data.iconPlace : undefined;
  const beside = side && kids.length > 1 ? kids.shift() : undefined;
  const iconGap = b.data.iconGap === "s" ? 8 : b.data.iconGap === "l" ? 24 : 16;
  const pieces = kids.map((block, k) => ({ block, gap: k === 0 ? 0 : k === 1 && !noMedia && !beside ? (image ? 20 : iconGap) : block.type === "button" ? 12 : 8, text: block.type === "text" }));
  for (const [k, v] of Object.entries(f)) {
    if (["app", "icon", "svg", "title", "text", "linkLabel", "linkUrl", "imageUrl", "imageAlt", "eyebrow", "hoverIcon", "hoverSvg"].includes(k)) continue;
    if (v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  }
  const sec = section("1", [kids.length ? kids : [textBlock("<p></p>")]], { gap: "s", valign: "top" }) as unknown as Record<string, unknown>;
  const layers = f.app?.layers?.length ? (JSON.parse(JSON.stringify(f.app.layers)) as BgLayer[]) : [];
  const cardLike = b.data.variant !== "rows";
  sec.style = { ...((sec.style as Record<string, unknown>) ?? {}), ...(cardLike ? { border: "thin", radius: "l", shadow: "s" } : {}), ...(f.app?.text ? { tone: f.app.text } : {}) };
  if (cardLike) (sec.style as Record<string, unknown>).radius = "m";
  // La variante en filas no tiene tarjeta: sin relleno propio
  const m = measures(b, cardLike ? 24 : 0);
  stackCard(sec as unknown as PageBlock, pieces, m, image && cardLike);
  if (beside && side) {
    const width = Number(iconData.boxPx) || 44;
    const room = width + (b.data.iconGap === "s" ? 12 : b.data.iconGap === "l" ? 32 : 20);
    for (const { block } of pieces) {
      const box = boxOf(block);
      for (const dev of DEVS) {
        const pad = (box[dev] as { geo: { page: { pad: Record<string, AnyLen> } } }).geo.page.pad;
        const edge = side === "left" ? "l" : "r";
        pad[edge] = px((pad[edge]?.v ?? 0) + room);
      }
    }
    (beside as unknown as { pos: unknown }).pos = Object.fromEntries(DEVS.map((dev) => [dev, { mode: "absolute", anchor: side === "left" ? "tl" : "tr", x: px(0), y: px(0), z: 10 }]));
    const box = boxOf(beside);
    for (const dev of DEVS) (box[dev] ??= {}).w = { kind: "len", len: px(width) };
    padOf(beside, () => ({ t: px(0), r: px(0), b: px(0), l: px(0) }));
    (sec as unknown as { data: { columns: { blocks: PageBlock[] }[] } }).data.columns[0].blocks.unshift(beside);
  }
  if (floating && spot) {
    floatBlock(floating, spot, b.data.iconX, b.data.iconY, Number(iconData.boxPx) || 44, (dev) => (image && cardLike ? 0 : m[dev].pad.l.v));
    (sec as unknown as { data: { columns: { blocks: PageBlock[] }[] } }).data.columns[0].blocks.push(floating);
  }
  if (layers.length) sec.layers = layers;
  const look = cardSurface(f.app?.look, cardLike && !layers.length, false, "m");
  if (look) sec.look = look;
  return sec as unknown as PageBlock;
}

function featuresPlan(original: BlockOf<"features">, first: boolean, nested: boolean): CompositionPlan | { reason: ConversionReason } {
  const { block: b, gone, lost } = dropHiddenParts(original);
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = lost ? [{ code: "hiddenParts" }] : [];
  const notes: ConversionNote[] = [];
  componentLosses(b, losses);
  const mv = partMove(b);
  // Ajustes del módulo de Ventajas sin bloque equivalente: se avisan, no se pierden en silencio
  const FEATURE_DEFAULT: Record<string, string> = { variant: "cards", iconShape: "auto", iconSize: "auto", iconGap: "auto" };
  innerLosses(b, { content: ["gapX", "gapY", "maxW"], items: ["pad", "minH", "maxW"] }, losses);
  const v = (d as unknown as Record<string, unknown>).variant;
  if (v !== undefined && v !== "" && v !== null && v !== FEATURE_DEFAULT.variant) losses.push({ code: "blockField", field: "variant" });
  const cards = d.items.map((f, i) => featureSection(b, f, i, losses, gone, mv));
  const rows = grid(cards, Number(d.columns) || 3, measures(b, 24));
  const header = headerBlocks(d.title, d.intro, mv);
  const wrap = !nested && header.length + rows.length > 1 && hasOwnBox(b);
  if (!wrap) {
    const mine0 = clone(boxOf(rows[0]));
    rows[0] = reapplyBox(carryBlockProps(b, rows[0]), mine0);
    shareRowStyle(b, rows);
  }
  contentWidth(b, rows);
  deviceColumns(d, rows, Number(d.columns) || 3, losses);
  if (rows.length > 1) {
    notes.push({ code: "rows" });
    if (!wrap && hasOwnBackground(b)) losses.push({ code: "rowsLook" });
  }
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  if (!wrap && header.length && hasOwnBox(b)) losses.push({ code: "headerLook" });
  moduleFrame(b, header, rows, first);
  applyOwnTypo(b, [...header, ...rows]);
  partsLoss(mv, losses);
  if (wrap) return { blocks: [wrapAll(b, [...header, ...rows])], losses, notes };
  return { blocks: [...header, ...rows].map((x) => (x === rows[0] ? x : carryVisibility(b, x))), losses, notes };
}


const CARD_PANEL_STYLE = { border: "thin", radius: "l", shadow: "s", padTop: "m", padBottom: "m", padX: "m" } as const;

/** Ajustes del módulo de Pestañas / Apartados sin bloque equivalente: se avisan, no se pierden en silencio. */
function unmappedFields(d: object, mapped: Set<string>, defaults: Record<string, unknown>, losses: ConversionNote[]): void {
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
    if (mapped.has(k) || v === undefined || v === "" || v === null) continue;
    if (k in defaults && defaults[k] === v) continue;
    losses.push({ code: "blockField", field: k });
  }
}

const TAB_KEYS_MAPPED = new Set(["title", "intro", "items", "layout", "selector", "selectorAlign", "selectorStyle", "selectorBarColor", "deepLink", "panelOrder", "numbered", "numberSize", "numberRadius", "activeMark"]);
const TAB_ITEM_MAPPED = new Set(["label", "title", "text", "bullets", "imageUrl", "imageAlt", "linkLabel", "linkUrl", "anchor", "order", "panelLayout", "badge"]);
const TAB_POSITION: Record<string, "top" | "left" | "bottom" | "right"> = { top: "top", side: "left", bottom: "bottom", right: "right" };

/** Orden pedido del interior de una pestaña (las partes que falten, al final), como en el módulo. */
function tabOrder(v: string | undefined): string[] {
  const all = TAB_PARTS.map((p) => p.value as string);
  const given = (v ?? "").split(",").filter((x, i, a) => all.includes(x) && a.indexOf(x) === i);
  return [...given, ...all.filter((x) => !given.includes(x))];
}

/**
 * «Pestañas»: una sección en modo «Pestañas» con un contenedor por pestaña (su primer bloque es la pestaña y el resto, el panel).
 * Conserva la semántica (lista de pestañas y paneles), el teclado, la posición del selector, su estilo y los enlaces directos.
 */
function tabsPlan(original: BlockOf<"tabs">, first: boolean): CompositionPlan | { reason: ConversionReason } {
  const { block: b, lost } = dropHiddenParts(original);
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = lost ? [{ code: "hiddenParts" }] : [];
  const notes: ConversionNote[] = [];
  componentLosses(b, losses);
  const mv = partMove(b);
  innerLosses(b, { content: ["maxW"] }, losses);
  // Un selector oculto (las pestañas las elegía otro elemento) no tiene equivalente: la composición lo muestra para no dejar paneles sin acceso
  if (d.selector === "hide") losses.push({ code: "blockField", field: "selector" });
  unmappedFields(d, TAB_KEYS_MAPPED, { selectorFallback: "auto", transition: "none", numbered: "off", activeMark: "none", mobileSelector: "wrap" }, losses);
  d.items.forEach((t, i) => {
    for (const [k, v] of Object.entries(t)) if (!TAB_ITEM_MAPPED.has(k) && v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  });
  const position = TAB_POSITION[d.layout ?? "top"] ?? "top";
  const side = position === "left" || position === "right";
  const typo = (b as unknown as { typo?: Record<string, TypoVals> }).typo;
  const st = ((b as unknown as { style?: Record<string, unknown> }).style ?? {}) as Record<string, unknown>;
  const labels: PageBlock[] = [];
  const items = d.items.map((t, i) => {
    const part = (block: PageBlock, field: string, to?: string) => movePart(mv, `items.${i}.${field}`, block, to);
    // El color lo pone la propia pestaña (seleccionada o no); el texto lo hereda
    const label = textBlock(paragraphs(t.label || `${i + 1}`), "left");
    typography(label, "body", side ? { size: 16, line: 24, weight: 600 } : { size: 14, line: 20, weight: 600 });
    part(label, "label");
    trimParagraph(label);
    labels.push(label);
    const byKey: Record<string, { block: PageBlock; text?: boolean }> = {};
    if (has(t.imageUrl)) byKey.image = { block: createBlock("image", { url: t.imageUrl, alt: t.imageAlt ?? "", ...(has(t.imageAlt) ? {} : { decorative: "on" as const }) }) as PageBlock };
    if (has(t.title)) { const h = heading(t.title, "", "h3", "left"); typography(h, "title", { size: 24, mobileSize: 20, line: 1.33, unit: "n", weight: 600 }); part(h, "title", "title"); byKey.title = { block: h }; }
    if (has(t.text)) { const x = textBlock(paragraphs(t.text)); typography(x, "body", { size: 16, line: 24, color: "muted-foreground" }); part(x, "text"); byKey.text = { block: x, text: true }; }
    const bullets = (t.bullets ?? "").split(/\n/).map((x) => x.trim()).filter(Boolean);
    if (bullets.length) { const x = textBlock(`<ul>${bullets.map((v) => `<li>${esc(v)}</li>`).join("")}</ul>`); typography(x, "body", { size: 14, line: 20 }); part(x, "bullets"); byKey.bullets = { block: x, text: true }; }
    // La etiqueta pasa como texto destacado; el recuadro redondeado del módulo no se reproduce (se avisa)
    if (has(t.badge)) { const x = textBlock(paragraphs(t.badge ?? "")); typography(x, "body", { size: 12, line: 16, weight: 600, color: "primary" }); part(x, "badge"); byKey.badge = { block: x, text: true }; losses.push({ code: "tabBadge", n: i + 1 }); }
    if (has(t.linkLabel) && has(t.linkUrl)) {
      const link = buttonBlock(t.linkLabel, t.linkUrl, "outline", "left") as unknown as { data: Record<string, unknown> };
      link.data.variant = "link";
      link.data.bx = { devices: { desktop: { fontSize: px(14), weight: 600, border: { w: { b: 0 } } } } };
      part(link as unknown as PageBlock, "linkLabel", "label");
      byKey.link = { block: link as unknown as PageBlock };
    }
    const order = tabOrder(t.order || d.panelOrder);
    const ordered = order.flatMap((k) => (byKey[k] ? [{ ...byKey[k], key: k }] : []));
    // «La imagen al lado del texto»: dos columnas; la pestaña va siempre al principio de la primera
    const beside = t.panelLayout === "side" && !!byKey.image && ordered.length > 1;
    const image = ordered.filter((x) => x.key === "image");
    const rest = ordered.filter((x) => x.key !== "image");
    const [left, right]: Array<typeof ordered> = !beside ? [ordered, []] : order.indexOf("image") <= order.indexOf("text") ? [image, rest] : [rest, image];
    const columns = beside ? [[label, ...left.map((x) => x.block)], right.map((x) => x.block)] : [[label, ...left.map((x) => x.block)]];
    const card = section(beside ? "1-1" : "1", columns, { gap: beside ? "m" : "none", valign: beside ? "center" : "top", vspace: "none" }) as unknown as Record<string, unknown>;
    const anchor = cleanAnchor(t.anchor);
    card.style = { ...((card.style as Record<string, unknown>) ?? {}), border: "thin", radius: "m", shadow: "s", ...(anchor ? { anchor } : {}) };
    card.look = { base: { fill: { kind: "solid", color: "card", alpha: 60 }, radius: { tl: 16, tr: 16, br: 16, bl: 16 } } };
    const m = measures(b, 24);
    m.mobile.pad = { t: px(20), r: px(20), b: px(20), l: px(20) };
    const pieces = [left, right].flatMap((list) => list.map((x, k) => ({ block: x.block, text: x.text, gap: k === 0 ? 0 : 12 })));
    stackCard(card as unknown as PageBlock, pieces, m, false);
    return card as unknown as PageBlock;
  });
  const header = headerBlocks(d.title, d.intro ?? "", mv);
  const edge = (dev: Dev) => (dev === "mobile" ? 32 : 40);
  if (header.length) {
    moduleFrame(b, header, [], first);
    header.forEach((h, k) => {
      const box = boxOf(h);
      for (const dev of DEVS) {
        const pad = (box[dev] as { geo: { page: { pad: Record<string, unknown> } } }).geo.page.pad;
        if (k === 0 && unset(st.padTop)) pad.t = px(edge(dev));
        if (k === header.length - 1) pad.b = px(has(d.intro) ? 24 : 20);
      }
    });
  }
  applyOwnTypo(b, [...header, ...items]);
  // El ajuste de «disparador» del módulo es el de las pestañas
  if (typo?.trigger) {
    for (const label of labels) {
      const x = label as unknown as { typo: Record<string, TypoVals> };
      x.typo = { ...x.typo, body: overTypo(x.typo.body, typo.trigger)! };
    }
  }
  partsLoss(mv, losses);
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  const opt = { tabsAlign: d.selectorAlign, tabsStyle: d.selectorStyle, tabsBarColor: d.selectorBarColor, tabsDeepLink: d.deepLink === "on" ? "on" : undefined,
    ...(d.numbered === "on" ? { tabsNumbered: "on", tabsNumberSize: d.numberSize, tabsNumberRadius: d.numberRadius } : {}), tabsMark: d.activeMark === "arrow" ? "arrow" : undefined };
  const settings = Object.fromEntries(Object.entries(opt).filter(([, v]) => v !== undefined && v !== ""));
  const wrap = wrapAll(b, [...header, ...items], { gap: "none", vspace: "none", composition: "tabs", tabsPosition: position, ...settings });
  padOf(wrap, (dev) => ({ ...(!header.length && unset(st.padTop) ? { t: px(edge(dev)) } : {}), ...(unset(st.padBottom) ? { b: px(edge(dev)) } : {}) }));
  contentWidth(b, [wrap]);
  const box = boxOf(wrap);
  for (const dev of DEVS) (box[dev] ??= {}).contentMax ??= { kind: "len", len: px(side ? 1152 : 768) };
  return { blocks: [wrap], losses, notes };
}

const ACC_KEYS_MAPPED = new Set(["title", "items", "firstOpen", "exclusive", "deepLink", "toggleAll", "showCount", "marker", "markerColor", "frame", "lineColor"]);
/**
 * «Apartados»: una sección en modo «Desplegables» con el título y un contenedor por apartado (su titular y su texto). Conserva el
 * desplegable de verdad (teclado y estado anunciado), la apertura exclusiva, «Abrir/Cerrar todo», el contador y los enlaces directos.
 */
function accordionPlan(original: BlockOf<"accordion">): CompositionPlan | { reason: ConversionReason } {
  const { block: b, gone, lost } = dropHiddenParts(original);
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = lost ? [{ code: "hiddenParts" }] : [];
  const notes: ConversionNote[] = [];
  componentLosses(b, losses);
  const mv = partMove(b);
  innerLosses(b, { content: ["maxW"], items: ["pad"] }, losses);
  unmappedFields(d, ACC_KEYS_MAPPED, {}, losses);
  d.items.forEach((it, i) => {
    for (const [k, v] of Object.entries(it)) if (!["title", "text", "anchor"].includes(k) && v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  });
  const typo = (b as unknown as { typo?: Record<string, TypoVals> }).typo;
  const header = headerBlocks(d.title, "", mv);
  // «Marco de la lista»: una tarjeta con separadores (de serie), solo separadores o una caja por apartado, en «Apariencia» de cada uno
  const frame = d.frame ?? "card";
  const line = { w: 1, style: "solid", color: d.lineColor || "border" };
  const lastItem = d.items.length - 1;
  const heads: PageBlock[] = [];
  const items = d.items.map((it, i) => {
    // Un título quitado deja solo un signo, para que el apartado se pueda seguir abriendo
    const head = heading(gone.has(`items.${i}.title`) ? "+" : it.title, "", "h3", "left");
    // El summary de serie usa 1rem/1.5 y peso medio. Un h3 sin estilo pasa a 24/32.
    typography(head, "title", { size: 16, line: 24, weight: 500 });
    movePart(mv, `items.${i}.title`, head, "title");
    heads.push(head);
    const answer = has(it.text) ? textBlock(paragraphs(it.text)) : undefined;
    if (answer) movePart(mv, `items.${i}.text`, answer);
    const sec = section("1", [answer ? [head, answer] : [head]], { gap: "s", valign: "top" }) as unknown as Record<string, unknown>;
    const anchor = cleanAnchor(it.anchor);
    const boxed = frame === "boxes" && !d.lineColor;
    sec.style = { ...((sec.style as Record<string, unknown>) ?? {}), ...(boxed ? { border: "thin", radius: "l" } : {}), padTop: "s", padBottom: "s", padX: "m", ...(anchor ? { anchor } : {}) };
    const fill = { kind: "solid", color: "card" };
    const corner = (on: boolean) => (on ? 16 : 0);
    const border = frame === "boxes" ? { top: line, right: line, bottom: line, left: line }
      : frame === "card" ? { top: line, right: line, left: line, ...(i === lastItem ? { bottom: line } : {}) }
      : i > 0 ? { top: line } : undefined;
    const radius = frame === "boxes" ? { tl: 16, tr: 16, br: 16, bl: 16 }
      : frame === "card" ? { tl: corner(i === 0), tr: corner(i === 0), br: corner(i === lastItem), bl: corner(i === lastItem) } : undefined;
    const look = { ...(frame === "lines" ? {} : { fill }), ...(radius ? { radius } : {}), ...(border && !boxed ? { border } : {}) };
    if (Object.keys(look).length) sec.look = { base: look };
    // Relleno propio de cada apartado («Medidas interiores»)
    const itemPad = (dev: Dev) => (b as unknown as { box?: Record<string, { geo?: { items?: { pad?: Pads } } }> }).box?.[dev]?.geo?.items?.pad;
    if (DEVS.some(itemPad)) padOf(sec as unknown as PageBlock, (dev) => itemPad(dev) ?? {});
    return sec as unknown as PageBlock;
  });
  applyOwnTypo(b, [...header, ...items]);
  // El ajuste de «disparador» no alcanza a un titular: se le pasa como propio
  if (typo?.trigger) {
    for (const head of heads) {
      const x = head as unknown as { typo: Record<string, TypoVals> };
      x.typo = { ...x.typo, title: overTypo(x.typo.title, typo.trigger)! };
    }
  }
  partsLoss(mv, losses);
  if (has(d.title)) notes.push({ code: "header" });
  // Sin separación entre apartados (la lista es una), el título conserva la suya
  if (frame !== "boxes" && header[0]) (header[0] as unknown as { space: unknown }).space = Object.fromEntries(DEVS.map((dev) => [dev, { mb: px(24) }]));
  const opt = (v: unknown) => (v === "on" ? "on" : undefined);
  const settings = Object.fromEntries(Object.entries({
    composition: "disclosure", discFirstOpen: opt(d.firstOpen), discExclusive: opt(d.exclusive), discDeepLink: opt(d.deepLink),
    discToggleAll: opt(d.toggleAll), discCount: opt(d.showCount), discMarker: d.marker, discMarkerColor: d.markerColor,
  }).filter(([, v]) => v !== undefined && v !== ""));
  const wrap = wrapAll(b, [...header, ...items], { gap: frame === "boxes" ? "s" : "none", vspace: "normal", ...settings });
  contentWidth(b, [wrap]);
  const box = boxOf(wrap);
  for (const dev of DEVS) (box[dev] ??= {}).contentMax ??= { kind: "len", len: px(768) };
  return { blocks: [wrap], losses, notes };
}

/** Plan de conversión sin pérdidas de tarjetas y ventajas (`null`: ese tipo lo resuelve la conversión de siempre). */
export function losslessPlan(block: PageBlock, opts: { /** El módulo lleva el titular principal de la página (H1) */ first?: boolean; /** Está dentro de una sección o ventana */ nested?: boolean } = {}): CompositionPlan | { reason: ConversionReason } | null {
  if (block.type === "cards") return cardsPlan(block, !!opts.first, !!opts.nested);
  if (block.type === "features") return featuresPlan(block, !!opts.first, !!opts.nested);
  if (block.type === "tabs") return tabsPlan(block, !!opts.first);
  if (block.type === "accordion") return accordionPlan(block);
  return null;
}

export type ConversionCheck =
  | { ok: true; blocks: PageBlock[]; losses: ConversionNote[]; notes: ConversionNote[]; added: number; total: number }
  | { ok: false; reason: ConversionReason };

/** Cuántos bloques ocuparía la página tras la conversión y si cabe (antes de tocar nada). */
/** Niveles de secciones anidadas que contiene una lista de bloques (una sección sola = 1). */
export function sectionNesting(list: readonly PageBlock[]): number {
  let max = 0;
  for (const b of list) {
    if (b.type === "section" || b.type === "modal") {
      const inner = Math.max(0, ...b.data.columns.map((c) => sectionNesting(c.blocks)));
      max = Math.max(max, (b.type === "section" ? 1 : 0) + inner);
    }
  }
  return max;
}

export function checkConversion(pageBlocks: readonly PageBlock[], plan: CompositionPlan | { reason: ConversionReason }, replaced: PageBlock, limit: number = PAGE_LIMITS.blocks, ancestors = 0): ConversionCheck {
  if ("reason" in plan) return { ok: false, reason: plan.reason };
  // El servidor solo admite SECTION_MAX_DEPTH niveles de secciones/ventanas anidados: una composición que no cabe a esa profundidad no se podría guardar
  if (ancestors + sectionNesting(plan.blocks) > SECTION_MAX_DEPTH) return { ok: false, reason: { code: "depth" } };
  const current = countBlocks(pageBlocks as PageBlock[]);
  const before = countBlocks([replaced]);
  const after = countBlocks(plan.blocks);
  const total = current - before + after;
  if (total > limit) return { ok: false, reason: { code: "limit", after, current, total, limit } };
  return { ok: true, blocks: plan.blocks, losses: plan.losses, notes: plan.notes, added: after - before, total };
}
