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
const CARRIED_KEYS = ["style", "responsive", "space", "layers", "divider", "group", "effects", "label", "interact", "typo", "look", "pos", "box", "vec", "anim", "locked", "bx", "link", "fit", "vis"] as const;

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
const RADIUS: Record<string, "0" | "s" | "m" | "l"> = { auto: "l", none: "0", s: "s", l: "l" };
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

const ITEM_KEYS_MAPPED = new Set(["app", "imageUrl", "imageAlt", "title", "text", "buttonLabel", "buttonUrl", "imageFocus", "badge", "meta", "priceLabel", "price", "priceNote", "button2Label", "button2Url", "iconUrl", "iconSvg", "overlayColor", "overlayOpacity", "linkUrl", "linkNew", "linkLabel", "badgeState"]);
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
  if (has(c.title) || has(c.badge)) kids.push(heading(c.title ?? "", c.badge ?? "", "h3", align));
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

  const base = section("1", [kids.length ? kids : [textBlock("<p></p>")]], { gap: "s", valign: "top" });
  const card = base as unknown as Record<string, unknown>;
  const style: Record<string, unknown> = {
    ...((base as unknown as { style?: Record<string, unknown> }).style ?? {}),
    border: BORDER[d.cardBorder ?? "auto"] ?? "thin",
    radius: RADIUS[d.cardRadius ?? "auto"] ?? "l",
    shadow: SHADOW[d.cardShadow ?? "auto"] ?? "s",
    ...(overlay ? { tone: "light", minHeight: "custom", minHeightPx: 352 } : {}),
    ...(c.app?.text ? { tone: c.app.text } : {}),
    padTop: "m", padBottom: "m", padX: "m",
  };
  card.style = style;
  if (layers.length) card.layers = layers;
  if (c.app?.look) card.look = { base: JSON.parse(JSON.stringify(c.app.look)) };
  const link = itemLink(c, d.cardLinkAll === "on");
  if (link) card.link = link;
  void notes;
  return card as unknown as PageBlock;
}

/** Ocupaciones de una rejilla de 12 para `n` columnas de `perRow` por fila (filas automáticas). */
const spansFor = (n: number, perRow: number): string => Array.from({ length: n }, () => String(Math.floor(12 / perRow))).join("-");
const LAYOUT_BY_COLS = (n: number): SectionLayout => (n <= 1 ? "1" : n === 2 ? "1-1" : n === 3 ? "1-1-1" : n === 4 ? "1-1-1-1" : n === 5 ? "1-1-1-1-1" : n === 6 ? "1-1-1-1-1-1" : n === 7 ? "1-1-1-1-1-1-1" : "1-1-1-1-1-1-1-1");

/** Rejilla de tarjetas: una sección por fila de `perRow` tarjetas; la última fila conserva el ancho de las demás (huecos o ocupación exacta). */
function grid(cards: PageBlock[], perRow: number): PageBlock[] {
  const per = Math.min(8, Math.max(1, Math.floor(perRow) || 1));
  const out: PageBlock[] = [];
  for (let i = 0; i < cards.length; i += per) {
    const slice = cards.slice(i, i + per);
    const cols: PageBlock[][] = slice.map((x) => [x]);
    const partial = slice.length < per;
    // Fila incompleta: ocupación exacta de la rejilla de 12 si es entera; si no, columnas vacías hasta completar la fila
    const exact = partial && per <= 6 && 12 % per === 0;
    if (partial && !exact) while (cols.length < per) cols.push([]);
    out.push(section(LAYOUT_BY_COLS(cols.length), cols, { gap: "m", valign: "stretch", ...(exact ? { spans: spansFor(slice.length, per) } : {}) }));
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

function cardsPlan(b: BlockOf<"cards">): CompositionPlan | { reason: ConversionReason } {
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
  const rows = grid(cards, perRow);
  rows[0] = carryBlockProps(b, rows[0]);
  shareRowStyle(b, rows);
  if (rows.length > 1) {
    notes.push({ code: "rows" });
    if (hasOwnBackground(b)) losses.push({ code: "rowsLook" });
  }
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  return { blocks: [...headerBlocks(d.title, d.intro), ...rows].map((x, k) => (k === 0 && x === rows[0] ? x : carryVisibility(b, x))), losses, notes };
}

function featureSection(b: BlockOf<"features">, f: FeatureItem, i: number, losses: ConversionNote[]): PageBlock {
  const kids: PageBlock[] = [];
  if (has(f.imageUrl)) kids.push(createBlock("image", { url: f.imageUrl, alt: f.imageAlt ?? "", ...(has(f.imageAlt) ? {} : { decorative: "on" as const }) }) as PageBlock);
  else kids.push(createBlock("icon", { icon: f.icon || "star", ...(f.svg ? { svg: f.svg } : {}), label: "", alt: "", size: b.data.iconSize === "s" || b.data.iconSize === "l" ? b.data.iconSize : "m", align: "left", shape: b.data.iconShape === "none" ? "none" : "circle", color: "brand" }) as PageBlock);
  if (has(f.title)) kids.push(heading(f.title, "", "h3", "left"));
  if (has(f.text)) kids.push(textBlock(paragraphs(f.text)));
  if (has(f.linkLabel) && has(f.linkUrl)) kids.push(buttonBlock(f.linkLabel, f.linkUrl, "outline", "left"));
  for (const [k, v] of Object.entries(f)) {
    if (["app", "icon", "svg", "title", "text", "linkLabel", "linkUrl", "imageUrl", "imageAlt"].includes(k)) continue;
    if (v !== undefined && v !== "" && v !== null) losses.push({ code: "itemField", n: i + 1, field: k });
  }
  const sec = section("1", [kids.length ? kids : [textBlock("<p></p>")]], { gap: "s", valign: "top" }) as unknown as Record<string, unknown>;
  const layers = f.app?.layers?.length ? (JSON.parse(JSON.stringify(f.app.layers)) as BgLayer[]) : [];
  const cardLike = b.data.variant !== "rows";
  sec.style = { ...((sec.style as Record<string, unknown>) ?? {}), ...(cardLike ? { border: "thin", radius: "l", shadow: "s" } : {}), ...(f.app?.text ? { tone: f.app.text } : {}), padTop: "s", padBottom: "s", padX: "s" };
  if (layers.length) sec.layers = layers;
  if (f.app?.look) sec.look = { base: JSON.parse(JSON.stringify(f.app.look)) };
  return sec as unknown as PageBlock;
}

function featuresPlan(b: BlockOf<"features">): CompositionPlan | { reason: ConversionReason } {
  const d = b.data;
  if (!d.items.length) return { reason: { code: "empty" } };
  const losses: ConversionNote[] = [];
  const notes: ConversionNote[] = [];
  nonDefaultParts(b, losses);
  // Ajustes del módulo de Ventajas sin bloque equivalente: se avisan, no se pierden en silencio
  const FEATURE_DEFAULT: Record<string, string> = { variant: "cards", iconShape: "auto", iconSize: "auto", iconGap: "auto" };
  for (const k of ["variant", "iconShape", "iconSize", "iconColor", "iconBg", "iconGap"] as const) {
    const v = (d as unknown as Record<string, unknown>)[k];
    if (v !== undefined && v !== "" && v !== null && v !== FEATURE_DEFAULT[k]) losses.push({ code: "blockField", field: k });
  }
  const cards = d.items.map((f, i) => featureSection(b, f, i, losses));
  const rows = grid(cards, Number(d.columns) || 3);
  rows[0] = carryBlockProps(b, rows[0]);
  shareRowStyle(b, rows);
  if (rows.length > 1) {
    notes.push({ code: "rows" });
    if (hasOwnBackground(b)) losses.push({ code: "rowsLook" });
  }
  if (has(d.title) || has(d.intro)) notes.push({ code: "header" });
  return { blocks: [...headerBlocks(d.title, d.intro), ...rows].map((x) => (x === rows[0] ? x : carryVisibility(b, x))), losses, notes };
}

/** Plan de conversión sin pérdidas de tarjetas y ventajas (`null`: ese tipo lo resuelve la conversión de siempre). */
export function losslessPlan(block: PageBlock): CompositionPlan | { reason: ConversionReason } | null {
  if (block.type === "cards") return cardsPlan(block);
  if (block.type === "features") return featuresPlan(block);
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
