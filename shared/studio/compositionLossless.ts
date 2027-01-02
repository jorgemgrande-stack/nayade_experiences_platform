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
import { createBlock, PAGE_LIMITS, SECTION_MAX_DEPTH, type BlockOf, type CardItem, type FeatureItem, type PageBlock, type SectionLayout } from "../pageBlocks";
import type { BgLayer } from "./layers";
import type { BlockLink } from "./blockLink";
import { countBlocks } from "./tree";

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
export interface ConversionNote { code: "carousel" | "horizontal" | "blockField" | "itemField" | "badgeState" | "parts" | "componentDef" | "componentInst" | "overlayIcon" | "rowsLook" | "header" | "rows"; /** Tarjeta o ventaja (desde 1) */ n?: number; /** Nombre del campo */ field?: string }

/** Motivo por el que no se convierte. */
export type ConversionReason = { code: "flip" | "empty" | "type" | "limit" | "depth"; /** Bloques que ocuparía la composición, los que tiene la página, el total resultante y el límite */ after?: number; current?: number; total?: number; limit?: number };

export interface CompositionPlan {
  /** Bloques que sustituyen al original (nunca vacío si `ok`) */
  blocks: PageBlock[];
  /** Lo que no tiene destino exacto en la composición (vacío = conversión sin pérdidas) */
  losses: ConversionNote[];
  /** Avisos que no son pérdidas (cambia la forma, no el contenido) */
  notes: ConversionNote[];
}

const ITEM_KEYS_MAPPED = new Set(["app", "imageUrl", "imageAlt", "title", "text", "buttonLabel", "buttonUrl", "imageFocus", "badge", "meta", "priceLabel", "price", "priceNote", "button2Label", "button2Url", "iconUrl", "iconSvg", "overlayColor", "overlayOpacity", "linkUrl", "linkNew", "linkLabel", "badgeState", "eyebrow"]);
const BLOCK_DATA_MAPPED = new Set(["title", "intro", "layout", "columns", "variant", "cardRadius", "cardShadow", "cardBorder", "cardRatio", "cardAlign", "cardLinkAll", "cardOrientation", "items"]);

function itemLink(c: CardItem, linkAll: boolean): BlockLink | undefined {
  if (has(c.linkUrl)) return { url: c.linkUrl, ...(c.linkNew === "new" ? { newTab: true as const } : {}), ...(has(c.linkLabel) ? { label: c.linkLabel } : {}) };
  if (linkAll && has(c.buttonUrl)) return { url: c.buttonUrl };
  return undefined;
}

/** Sección de una tarjeta con TODO lo que lleva (diseños «Foto arriba» y «Contenido sobre la foto»). */
function cardSection(b: BlockOf<"cards">, c: CardItem, i: number, losses: ConversionNote[], notes: ConversionNote[]): PageBlock {
  const d = b.data;
  const overlay = d.variant === "overlay";
  const centered = overlay || d.cardAlign === "center";
  const align = centered ? ("center" as const) : ("left" as const);
  const kids: PageBlock[] = [];
  if (!overlay && has(c.imageUrl)) {
    kids.push(createBlock("image", { url: c.imageUrl, alt: c.imageAlt ?? "", ...(has(c.imageAlt) ? {} : { decorative: "on" as const }), ratio: RATIO[d.cardRatio ?? "auto"], ratioMobile: RATIO[d.cardRatio ?? "auto"], focusY: FOCUS_Y[c.imageFocus ?? "center"] ?? "50" }) as PageBlock);
  }
  if (overlay && (has(c.iconUrl) || has(c.iconSvg))) losses.push({ code: "overlayIcon", n: i + 1 });
  if (overlay && has(c.iconSvg)) kids.push(createBlock("icon", { icon: "star", svg: c.iconSvg, label: "", alt: "", size: "m", align: "center", shape: "none", color: "text" }) as PageBlock);
  else if (overlay && has(c.iconUrl)) kids.push(createBlock("image", { url: c.iconUrl, alt: "", decorative: "on", shape: "default" }) as PageBlock);
  // El antetítulo propio manda sobre el título; si además hay etiqueta de la foto, se conserva como texto aparte
  if (has(c.eyebrow) && has(c.badge)) kids.push(textBlock(paragraphs(c.badge as string), align));
  if (has(c.title) || has(c.badge) || has(c.eyebrow)) kids.push(heading(c.title ?? "", (has(c.eyebrow) ? c.eyebrow : c.badge) ?? "", "h3", align));
  if (has(c.meta)) kids.push(textBlock(paragraphs(c.meta), align));
  if (has(c.text)) kids.push(textBlock(paragraphs(c.text), align));
  if (has(c.price)) {
    kids.push(textBlock([has(c.priceLabel) ? `<p>${esc(c.priceLabel)}</p>` : "", `<p><strong>${esc(c.price)}</strong></p>`, has(c.priceNote) ? `<p>${esc(c.priceNote)}</p>` : ""].join(""), align));
  }
  const two = has(c.button2Label) && has(c.button2Url);
  if (has(c.buttonLabel) && has(c.buttonUrl)) kids.push(buttonBlock(c.buttonLabel, c.buttonUrl, two ? "primary" : "outline", align));
  if (two) kids.push(buttonBlock(c.button2Label as string, c.button2Url as string, "outline", align));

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

  const bleed = !overlay && has(c.imageUrl);
  // Sin foto, el módulo pinta un recuadro de relleno que no tiene bloque equivalente
  if (!overlay && !has(c.imageUrl)) losses.push({ code: "itemField", n: i + 1, field: "imageUrl" });
  for (const k of kids) {
    if (k.type === "heading") typography(k, "title", { size: 18, line: 28, weight: 600 });
    if (k.type === "text" && !overlay) typography(k, "body", { size: 14, line: 20, color: "muted-foreground" });
  }
  const base = section("1", [kids.length ? kids : [textBlock("<p></p>")]], { gap: "s", valign: "top" });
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
  if (overlay) cardBox(card, measures(b, 20));
  else stackCard(card as unknown as PageBlock, kids.map((block, k) => ({ block, gap: k === 0 ? 0 : block.type === "button" ? 12 : 8, text: block.type === "text" })), measures(b, 20), bleed);
  if (layers.length) card.layers = layers;
  const look = cardSurface(c.app?.look, !overlay && !layers.length, d.cardBorder === "strong", String(style.radius));
  if (look) card.look = look;
  const link = itemLink(c, d.cardLinkAll === "on");
  if (link) card.link = link;
  void notes;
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
function headerBlocks(title: string, intro: string): PageBlock[] {
  if (!has(title) && !has(intro)) return [];
  // El subtítulo del titular admite 300 caracteres: una introducción más larga va ENTERA en un texto propio, sin recortar
  if (has(intro) && intro.length > SUBTITLE_MAX) return [heading(title, "", "h2", "center", ""), textBlock(paragraphs(intro), "center")];
  return [heading(title, "", "h2", "center", intro ?? "")];
}

function nonDefaultParts(b: PageBlock, losses: ConversionNote[]): void {
  const parts = (b as unknown as { parts?: Record<string, unknown> }).parts;
  if (parts && Object.keys(parts).length) losses.push({ code: "parts" });
  const comp = (b as unknown as { comp?: { def?: unknown; inst?: unknown } }).comp;
  if (comp?.def) losses.push({ code: "componentDef" });
  // Valores, filas y variante de una instancia de componente: no existen en los bloques libres
  if (comp?.inst && typeof comp.inst === "object" && Object.keys(comp.inst as object).length) losses.push({ code: "componentInst" });
}

function cardsPlan(b: BlockOf<"cards">, first: boolean): CompositionPlan | { reason: ConversionReason } {
  const d = b.data;
  const losses: ConversionNote[] = [];
  const notes: ConversionNote[] = [];
  if (d.variant === "flip") return { reason: { code: "flip" } };
  if (!d.items.length) return { reason: { code: "empty" } };
  if (d.layout === "carousel") losses.push({ code: "carousel" });
  if (d.cardOrientation === "horizontal") losses.push({ code: "horizontal" });
  for (const k of Object.keys(d)) if (!BLOCK_DATA_MAPPED.has(k) && (d as unknown as Record<string, unknown>)[k] !== undefined && (d as unknown as Record<string, unknown>)[k] !== "") losses.push({ code: "blockField", field: k });
  nonDefaultParts(b, losses);
  const cards = d.items.map((c, i) => cardSection(b, c, i, losses, notes));
  const perRow = Number(d.columns) || 3;
  const header = headerBlocks(d.title, d.intro);
  const rows = grid(cards, perRow, measures(b, 20));
  const mine0 = clone(boxOf(rows[0]));
  rows[0] = reapplyBox(carryBlockProps(b, rows[0]), mine0);
  shareRowStyle(b, rows);
  if (rows.length > 1) {
    notes.push({ code: "rows" });
    if (hasOwnBackground(b)) losses.push({ code: "rowsLook" });
  }
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  moduleFrame(b, header, rows, first);
  return { blocks: [...header, ...rows].map((x, k) => (k === 0 && x === rows[0] ? x : carryVisibility(b, x))), losses, notes };
}

function featureSection(b: BlockOf<"features">, f: FeatureItem, i: number, losses: ConversionNote[]): PageBlock {
  const kids: PageBlock[] = [];
  const rowsVariant = b.data.variant === "rows";
  const shape = b.data.iconShape ?? (rowsVariant ? "circle" : "auto");
  // Medidas del icono del módulo: recuadro, dibujo y esquinas, como campos propios y editables del bloque «Icono»
  const preset = b.data.iconSize === "s" ? [36, 16] : b.data.iconSize === "m" || (rowsVariant && !b.data.iconSize) ? [48, 24] : b.data.iconSize === "l" ? [64, 32] : [44, 20];
  const iconData = {
    icon: f.icon || "star", ...(f.svg ? { svg: f.svg } : {}), label: "", alt: "", size: "m", align: "left", shape: shape === "none" ? "none" : "circle", color: "brand",
    boxPx: b.data.iconBoxPx || String(preset[0]), glyphPx: b.data.iconGlyphPx || String(preset[1]), radiusPx: b.data.iconRadiusPx || (shape === "circle" ? "999" : shape === "none" ? "0" : "12"),
  };
  const image = has(f.imageUrl);
  if (image) kids.push(createBlock("image", { url: f.imageUrl!, alt: f.imageAlt ?? "", ...(has(f.imageAlt) ? {} : { decorative: "on" as const }), ...(rowsVariant ? {} : { ratio: "4-3" as const, ratioMobile: "4-3" as const }) }) as PageBlock);
  else kids.push(createBlock("icon", iconData as never) as PageBlock);
  if (has(f.title) || has(f.eyebrow)) { const t = heading(f.title ?? "", f.eyebrow ?? "", "h3", "left"); typography(t, "title", { size: 18, line: 28, weight: 600 }); kids.push(t); }
  if (has(f.text)) { const t = textBlock(paragraphs(f.text)); typography(t, "body", rowsVariant ? { size: 15, line: 24, color: "muted-foreground" } : { size: 14, line: 20, color: "muted-foreground" }); kids.push(t); }
  if (has(f.linkLabel) && has(f.linkUrl)) kids.push(buttonBlock(f.linkLabel, f.linkUrl, "outline", "left"));
  const iconGap = b.data.iconGap === "s" ? 8 : b.data.iconGap === "l" ? 24 : 16;
  const pieces = kids.map((block, k) => ({ block, gap: k === 0 ? 0 : k === 1 ? (image ? 20 : iconGap) : block.type === "button" ? 12 : 8, text: block.type === "text" }));
  for (const [k, v] of Object.entries(f)) {
    if (["app", "icon", "svg", "title", "text", "linkLabel", "linkUrl", "imageUrl", "imageAlt", "eyebrow"].includes(k)) continue;
    if (v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  }
  const sec = section("1", [kids.length ? kids : [textBlock("<p></p>")]], { gap: "s", valign: "top" }) as unknown as Record<string, unknown>;
  const layers = f.app?.layers?.length ? (JSON.parse(JSON.stringify(f.app.layers)) as BgLayer[]) : [];
  const cardLike = b.data.variant !== "rows";
  sec.style = { ...((sec.style as Record<string, unknown>) ?? {}), ...(cardLike ? { border: "thin", radius: "l", shadow: "s" } : {}), ...(f.app?.text ? { tone: f.app.text } : {}) };
  if (cardLike) (sec.style as Record<string, unknown>).radius = "m";
  // La variante en filas no tiene tarjeta: sin relleno propio
  stackCard(sec as unknown as PageBlock, pieces, measures(b, cardLike ? 24 : 0), image && cardLike);
  if (layers.length) sec.layers = layers;
  const look = cardSurface(f.app?.look, cardLike && !layers.length, false, "m");
  if (look) sec.look = look;
  return sec as unknown as PageBlock;
}

function featuresPlan(b: BlockOf<"features">, first: boolean): CompositionPlan | { reason: ConversionReason } {
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = [];
  const notes: ConversionNote[] = [];
  nonDefaultParts(b, losses);
  // Ajustes del módulo de Ventajas sin bloque equivalente: se avisan, no se pierden en silencio
  const FEATURE_DEFAULT: Record<string, string> = { variant: "cards", iconShape: "auto", iconSize: "auto", iconGap: "auto" };
  for (const k of ["variant", "iconColor", "iconBg"] as const) {
    const v = (d as unknown as Record<string, unknown>)[k];
    if (v !== undefined && v !== "" && v !== null && v !== FEATURE_DEFAULT[k]) losses.push({ code: "blockField", field: k });
  }
  const cards = d.items.map((f, i) => featureSection(b, f, i, losses));
  const rows = grid(cards, Number(d.columns) || 3, measures(b, 24));
  const mine0 = clone(boxOf(rows[0]));
  rows[0] = reapplyBox(carryBlockProps(b, rows[0]), mine0);
  shareRowStyle(b, rows);
  if (rows.length > 1) {
    notes.push({ code: "rows" });
    if (hasOwnBackground(b)) losses.push({ code: "rowsLook" });
  }
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  const header = headerBlocks(d.title, d.intro);
  moduleFrame(b, header, rows, first);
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

const TAB_KEYS_MAPPED = new Set(["title", "intro", "items", "layout", "selector"]);
const TAB_ITEM_MAPPED = new Set(["label", "title", "text", "bullets", "imageUrl", "imageAlt", "linkLabel", "linkUrl"]);

/**
 * Selector de una pestaña: un texto pulsable (el bloque entero es el botón, también con el teclado) con la línea de la pestaña en
 * «Apariencia» (estado «seleccionado») y el color del texto en sus reacciones. Todo se edita desde el inspector.
 */
function tabSelector(label: string, i: number, key: string): PageBlock {
  const block = textBlock(paragraphs(label)) as unknown as Record<string, unknown>;
  const piece = block as unknown as PageBlock;
  typography(piece, "body", { size: 14, line: 20, weight: 600, color: "muted-foreground" });
  padOf(piece, () => ({ t: px(12), r: px(16), b: px(10), l: px(16) }));
  trimParagraph(piece);
  const line = (color: string, alpha?: number) => ({ bottom: { w: 2, style: "solid", color, ...(alpha === undefined ? {} : { alpha }) } });
  block.look = { base: { border: line("primary", 0) } };
  // 99 y no 100: el guardado omite la opacidad de serie (100) y la reacción heredaría la 0 de la base (línea invisible)
  const on = { typo: { body: { color: "foreground" } }, look: { base: { border: line("primary", 99) } } };
  block.interact = {
    on: [{ id: `sel${i + 1}`, on: "click" as const, do: [{ kind: "setState" as const, key, value: String(i) }] }],
    react: [...(i === 0 ? [{ key, is: "", ...on }] : []), { key, is: String(i), ...on }],
  };
  return piece;
}

/** Sección de una columna sin márgenes propios, para agrupar y limitar el ancho como el módulo. */
function frameSection(blocks: PageBlock[], maxWidth: number): PageBlock {
  const s = section("1", [blocks], { gap: "none", valign: "top", vspace: "none" });
  const box = boxOf(s);
  for (const d of DEVS) (box[d] ??= {}).contentMax = { kind: "len", len: px(maxWidth) };
  return s;
}

function tabsPlan(b: BlockOf<"tabs">, first: boolean, nested: boolean): CompositionPlan | { reason: ConversionReason } {
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = [];
  const notes: ConversionNote[] = [];
  nonDefaultParts(b, losses);
  if (d.layout && d.layout !== "top") losses.push({ code: "blockField", field: "layout" });
  unmappedFields(d, TAB_KEYS_MAPPED, { selectorAlign: "start", selectorFallback: "auto", transition: "none", numbered: "off", deepLink: "off", activeMark: "none" }, losses);
  d.items.forEach((t, i) => {
    for (const [k, v] of Object.entries(t)) if (!TAB_ITEM_MAPPED.has(k) && v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  });
  const stateKey = `tabs-${b.id.replace(/[^a-z0-9]/gi, "").slice(-8) || "x"}`.toLowerCase();
  const st = ((b as unknown as { style?: Record<string, unknown> }).style ?? {}) as Record<string, unknown>;
  const rowsOfSelectors: PageBlock[] = [];
  if (d.selector !== "hide") {
    const row = section(LAYOUT_BY_COLS(Math.min(8, d.items.length)), d.items.slice(0, 8).map((t, i) => [tabSelector(t.label || `${i + 1}`, i, stateKey)]), { gap: "none", valign: "stretch", vspace: "none" });
    // Cada pestaña con su ancho natural y la línea inferior de la lista, como el módulo
    const box = boxOf(row);
    for (const dev of DEVS) (box[dev] ??= {}).cols = { display: "flex", wrap: true, gapX: px(4), gapY: px(4) };
    if (!nested) padOf(row, () => ({ t: px(0), b: px(0) }));
    (row as unknown as { look: unknown }).look = { base: { border: { bottom: { w: 1, style: "solid", color: "border" } } } };
    // Más de ocho pestañas no caben en una sección: el resto se añade debajo
    for (let i = 8; i < d.items.length; i++) losses.push({ code: "itemField", n: i + 1, field: "label" });
    rowsOfSelectors.push(row);
  }
  const panels = d.items.map((t, i) => {
    const kids: PageBlock[] = [];
    const pieces: { block: PageBlock; gap: number; text?: boolean }[] = [];
    const add = (block: PageBlock, text = false) => { pieces.push({ block, gap: kids.length ? 12 : 0, text }); kids.push(block); };
    if (has(t.imageUrl)) add(createBlock("image", { url: t.imageUrl, alt: t.imageAlt ?? "", ...(has(t.imageAlt) ? {} : { decorative: "on" as const }) }) as PageBlock);
    if (has(t.title)) { const h = heading(t.title, "", "h3", "left"); typography(h, "title", { size: 24, mobileSize: 20, line: 1.33, unit: "n", weight: 600 }); add(h); }
    if (has(t.text)) { const x = textBlock(paragraphs(t.text)); typography(x, "body", { size: 16, line: 24, color: "muted-foreground" }); add(x, true); }
    const bullets = (t.bullets ?? "").split(/\n/).map((x) => x.trim()).filter(Boolean);
    if (bullets.length) { const x = textBlock(`<ul>${bullets.map((v) => `<li>${esc(v)}</li>`).join("")}</ul>`); typography(x, "body", { size: 14, line: 20 }); add(x, true); }
    if (has(t.linkLabel) && has(t.linkUrl)) {
      const link = buttonBlock(t.linkLabel, t.linkUrl, "outline", "left") as unknown as { data: Record<string, unknown> };
      link.data.variant = "link";
      link.data.bx = { devices: { desktop: { fontSize: px(14), weight: 600, border: { w: { b: 0 } } } } };
      // El enlace no admite relleno vertical propio: su separación va en el margen
      const piece = link as unknown as PageBlock;
      const first = kids.length === 0;
      add(piece);
      pieces[pieces.length - 1].gap = 0;
      if (!first) (piece as unknown as { space: unknown }).space = { desktop: { mt: px(8) }, tablet: { mt: px(8) }, mobile: { mt: px(8) } };
    }
    const card = section("1", [kids.length ? kids : [textBlock("<p></p>")]], { gap: "none", valign: "top" }) as unknown as Record<string, unknown>;
    card.style = { ...((card.style as Record<string, unknown>) ?? {}), border: "thin", radius: "m", shadow: "s" };
    card.look = { base: { fill: { kind: "solid", color: "card", alpha: 60 }, radius: { tl: 16, tr: 16, br: 16, bl: 16 } } };
    const m = measures(b, 24);
    m.mobile.pad = { t: px(20), r: px(20), b: px(20), l: px(20) };
    stackCard(card as unknown as PageBlock, pieces, m, false);
    const react = [
      ...(i > 0 ? [{ key: stateKey, is: "", hidden: true }] : []),
      ...d.items.flatMap((_, j) => (j === i ? [] : [{ key: stateKey, is: String(j), hidden: true }])),
    ];
    // Dentro de otra sección no cabe un nivel más: el panel queda sin el marco que limita el ancho
    const panel = (nested ? card : frameSection([card as unknown as PageBlock], 768)) as unknown as Record<string, unknown>;
    panel.interact = { react };
    const below = (dev: Dev) => 20 + (unset(st.padBottom) ? (dev === "mobile" ? 32 : 40) : 0);
    // Anidado, el panel es la propia tarjeta (su relleno es el del interior): la separación va en el margen
    if (nested) panel.space = Object.fromEntries(DEVS.map((dev) => [dev, { mt: px(20), mb: px(below(dev)) }]));
    else padOf(panel as unknown as PageBlock, (dev) => ({ t: px(20), b: px(below(dev)) }));
    return panel as unknown as PageBlock;
  });
  const list = rowsOfSelectors.length && !nested ? [frameSection(rowsOfSelectors, 768)] : rowsOfSelectors;
  const header = headerBlocks(d.title, d.intro ?? "");
  if (header.length) {
    moduleFrame(b, header, [], first);
    const desk = (dev: Dev) => (dev === "mobile" ? 32 : 40);
    header.forEach((h, k) => {
      const box = boxOf(h);
      for (const dev of DEVS) {
        const pad = (box[dev] as { geo: { page: { pad: Record<string, unknown> } } }).geo.page.pad;
        if (k === 0 && unset(st.padTop)) pad.t = px(desk(dev));
        if (k === header.length - 1) pad.b = px(has(d.intro) ? 4 : 0);
      }
    });
  }
  const body = [...list, ...panels];
  body[0] = carryBlockProps(b, body[0]);
  // Solo el selector y los paneles heredan el espaciado del módulo; el interactuar de los propios paneles se conserva
  const panelInteract = panels.map((p) => (p as unknown as { interact?: unknown }).interact);
  shareRowStyle(b, body);
  panels.forEach((p, i) => { (p as unknown as { interact?: unknown }).interact = panelInteract[i]; });
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  return { blocks: [...header, ...body].map((x) => (x === body[0] ? x : carryVisibility(b, x))), losses, notes };
}

const ACC_KEYS_MAPPED = new Set(["title", "items", "firstOpen"]);
function accordionPlan(b: BlockOf<"accordion">): CompositionPlan | { reason: ConversionReason } {
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = [];
  const notes: ConversionNote[] = [];
  nonDefaultParts(b, losses);
  unmappedFields(d, ACC_KEYS_MAPPED, { exclusive: "off", deepLink: "off", toggleAll: "off", showCount: "off" }, losses);
  d.items.forEach((it, i) => {
    for (const [k, v] of Object.entries(it)) if (!["title", "text"].includes(k) && v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  });
  const base = `acc-${b.id.replace(/[^a-z0-9]/gi, "").slice(-8) || "x"}`.toLowerCase();
  const rows = d.items.map((it, i) => {
    const key = `${base}-${i}`;
    const openByDefault = d.firstOpen === "on" && i === 0;
    const head = { ...(heading(it.title, "", "h3", "left") as PageBlock), interact: { on: [{ id: `tg${i + 1}`, on: "click" as const, do: [{ kind: "toggleState" as const, key, value: openByDefault ? "c" : "o", value2: openByDefault ? "o" : "c" }] }] } } as unknown as PageBlock;
    // El summary de serie usa 1rem/1.5 y peso medio. Un h3 sin estilo pasa a 24/32.
    // No anteponer esos valores a tipografía personalizada que hereda la composición.
    if (!b.typo || !Object.keys(b.typo).length) {
      typography(head, "title", { size: 16, line: 24, weight: 500 });
    }
    const body = { ...(textBlock(paragraphs(it.text)) as PageBlock), interact: { react: openByDefault ? [{ key, is: "c", hidden: true }] : [{ key, is: "", hidden: true }, { key, is: "c", hidden: true }] } } as unknown as PageBlock;
    const sec = section("1", [[head, body]], { gap: "s", valign: "top" }) as unknown as Record<string, unknown>;
    sec.style = { ...((sec.style as Record<string, unknown>) ?? {}), border: "thin", radius: "l", padTop: "s", padBottom: "s", padX: "m" };
    return sec as unknown as PageBlock;
  });
  rows[0] = carryBlockProps(b, rows[0]);
  shareRowStyle(b, rows);
  if (has(d.title)) notes.push({ code: "header" });
  return { blocks: [...headerBlocks(d.title, ""), ...rows].map((x) => (x === rows[0] ? x : carryVisibility(b, x))), losses, notes };
}

/** Plan de conversión sin pérdidas de tarjetas y ventajas (`null`: ese tipo lo resuelve la conversión de siempre). */
export function losslessPlan(block: PageBlock, opts: { /** El módulo lleva el titular principal de la página (H1) */ first?: boolean; /** Está dentro de una sección o ventana */ nested?: boolean } = {}): CompositionPlan | { reason: ConversionReason } | null {
  if (block.type === "cards") return cardsPlan(block, !!opts.first);
  if (block.type === "features") return featuresPlan(block, !!opts.first);
  if (block.type === "tabs") return tabsPlan(block, !!opts.first, !!opts.nested);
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
