/**
 * Elephant Studio: ajustes de una PARTE de un bloque (un titular, un subtítulo, el texto de un botón, el título de la
 * diapositiva 2…). La parte se identifica con la misma clave que ya usan los textos editables sobre la página
 * (`title`, `slides.1.title`, `items.0.text`), así que sirve a todos los bloques que pintan sus textos con `Txt`.
 *
 * Precedencia (de menor a mayor): sitio → bloque (`style`, `responsive`) → parte → parte en tableta/móvil.
 * Un ajuste ausente se hereda; «quitar» una parte la oculta sin borrar su texto (se puede recuperar).
 * El CSS sale solo de listas cerradas, de colores #rrggbb o de variables del tema: nunca de texto libre.
 */
import { DEVICES, type Device, type PageBlock } from "../pageBlocks";
import { copySource, itemKey } from "./itemKeys";

export const PART_ALIGN = ["left", "center", "right"] as const;
export const PART_SIZE = ["s", "m", "l", "xl"] as const;
/** Colores del tema que una parte puede enlazar (siguen a la paleta del sitio si ésta cambia) */
export const PART_TOKENS = ["primary", "secondary", "accent", "foreground", "muted-foreground", "background"] as const;

export type PartAlign = (typeof PART_ALIGN)[number];
export type PartSize = (typeof PART_SIZE)[number];
export interface PartDeviceStyle { align?: PartAlign; size?: PartSize }
/** `color`: `#rrggbb` o el nombre de un color del tema. Los valores de `tablet` y `mobile` sustituyen a los base en ese dispositivo. */
export interface PartStyle extends PartDeviceStyle {
  color?: string;
  hidden?: true;
  tablet?: PartDeviceStyle;
  mobile?: PartDeviceStyle;
}
export type PartStyles = Record<string, PartStyle>;

export const PART_KEY_RE = /^[a-zA-Z][a-zA-Z0-9]{0,39}(?:\.\d{1,2}\.[a-zA-Z][a-zA-Z0-9]{0,39})?$/;
export const PARTS_MAX = 120;
const HEX = /^#[0-9a-f]{6}$/i;
const SAFE_ID = /^[a-z0-9-]{1,40}$/i;

/** Tamaños de la parte (rem) en móvil/tableta y en escritorio */
const SIZE: Record<PartSize, [number, number]> = { s: [0.875, 1], m: [1.125, 1.25], l: [1.75, 2.25], xl: [2.25, 3.5] };

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined);

export function isPartColor(v: unknown): v is string {
  return typeof v === "string" && (HEX.test(v) || (PART_TOKENS as readonly string[]).includes(v));
}

export const partColorCss = (c: string) => (HEX.test(c) ? c.toLowerCase() : `var(--${c})`);

function normalizeDevice(raw: unknown): PartDeviceStyle | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const out: PartDeviceStyle = {};
  const align = oneOf(PART_ALIGN, r.align);
  const size = oneOf(PART_SIZE, r.size);
  if (align) out.align = align;
  if (size) out.size = size;
  return Object.keys(out).length ? out : undefined;
}

export function normalizeParts(raw: unknown): PartStyles | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: PartStyles = {};
  for (const [key, v] of Object.entries(raw as Record<string, unknown>).slice(0, PARTS_MAX)) {
    if (!PART_KEY_RE.test(key) || !v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const p: PartStyle = { ...(normalizeDevice(r) ?? {}) };
    if (isPartColor(r.color)) p.color = r.color;
    if (r.hidden === true) p.hidden = true;
    const tablet = normalizeDevice(r.tablet);
    const mobile = normalizeDevice(r.mobile);
    if (tablet) p.tablet = tablet;
    if (mobile) p.mobile = mobile;
    if (Object.keys(p).length) out[key] = p;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Valor propio en un dispositivo, o el heredado (tableta y móvil heredan del base). */
export function partValue(p: PartStyle | undefined, prop: "align" | "size", device: Device): { value: PartAlign | PartSize | undefined; own: boolean } {
  const own = device === "desktop" ? undefined : p?.[device]?.[prop];
  return own ? { value: own, own: true } : { value: p?.[prop], own: false };
}

export function partCss(block: Pick<PageBlock, "id"> & { parts?: PartStyles }): string {
  if (!block.parts || !SAFE_ID.test(block.id)) return "";
  const byDevice: Record<Device, string> = { desktop: "", tablet: "", mobile: "" };
  let base = "";
  for (const [key, p] of Object.entries(block.parts)) {
    if (!PART_KEY_RE.test(key)) continue;
    const sel = `[data-qr="${block.id}"] [data-part="${key}"]`;
    if (p.color) base += `${sel}{color:${partColorCss(p.color)}!important}`;
    const rule = (d: PartDeviceStyle, big: number) => {
      let css = "";
      if (d.size) css += `font-size:${SIZE[d.size][big]}rem!important;line-height:1.2!important;`;
      if (d.align) {
        const self = d.align === "left" ? "flex-start" : d.align === "right" ? "flex-end" : "center";
        const ml = d.align === "left" ? "0" : "auto";
        const mr = d.align === "right" ? "0" : "auto";
        css += `text-align:${d.align}!important;align-self:${self}!important;margin-left:${ml}!important;margin-right:${mr}!important;`;
      }
      return css ? `${sel}{${css}}` : "";
    };
    // El ajuste base vale en todos los dispositivos; el de tableta o móvil lo sustituye solo ahí
    for (const d of DEVICES) {
      const own = d === "desktop" ? {} : (p[d] ?? {});
      const merged: PartDeviceStyle = { align: own.align ?? p.align, size: own.size ?? p.size };
      byDevice[d] += rule(merged, d === "desktop" ? 1 : 0);
    }
  }
  const media: Record<Device, string> = { desktop: "(min-width:1024px)", tablet: "(min-width:768px) and (max-width:1023.98px)", mobile: "(max-width:767.98px)" };
  return base + DEVICES.map((d) => (byDevice[d] ? `@media ${media[d]}{${byDevice[d]}}` : "")).join("");
}

/** Nombre legible de una parte para la ruta y las acciones («Titular», «Subtítulo»…) */
const PART_NAMES: Record<string, string> = {
  title: "Titular", subtitle: "Subtítulo", titleHighlight: "Línea destacada del titular", eyebrow: "Antetítulo", text: "Texto", intro: "Introducción",
  buttonLabel: "Botón", button2Label: "Segundo botón", backButtonLabel: "Botón del reverso", label: "Texto", caption: "Pie de foto", badge: "Etiqueta",
  meta: "Datos clave", price: "Precio", priceLabel: "Antes del precio", priceNote: "Aclaración del precio", name: "Nombre", description: "Descripción",
  period: "Periodo", backTitle: "Título del reverso", backText: "Texto del reverso",
};
const ITEM_NAMES: Record<string, string> = { slides: "Diapositiva", items: "Elemento", plans: "Plan", images: "Imagen", fields: "Campo", questions: "Pregunta", steps: "Paso" };
const BLOCK_ITEM_NAMES: Partial<Record<string, string>> = { cards: "Tarjeta", features: "Ventaja", stats: "Cifra", faq: "Pregunta", timeline: "Paso", tabs: "Pestaña", accordion: "Apartado", testimonials: "Testimonio", button_group: "Botón" };

export interface PartPath {
  /** Nombre del elemento repetido («Diapositiva 2»), si la parte está dentro de uno */
  item: string | null;
  itemIndex: number | null;
  /** Nombre de la parte («Titular») */
  part: string;
}

export function partPath(blockType: string, key: string): PartPath {
  const m = /^([a-zA-Z0-9]+)\.(\d+)\.([a-zA-Z0-9]+)$/.exec(key);
  const field = m ? m[3] : key;
  const part = PART_NAMES[field] ?? "Texto";
  if (!m) return { item: null, itemIndex: null, part };
  const n = Number(m[2]);
  const noun = BLOCK_ITEM_NAMES[blockType] ?? ITEM_NAMES[m[1]] ?? "Elemento";
  return { item: `${noun} ${n + 1}`, itemIndex: n, part };
}

// ─── Cambios sobre las partes (editor) ───────────────────────────────────────

type WithParts = { parts?: PartStyles };

const clean = (p: PartStyle): PartStyle | undefined => {
  const out: PartStyle = { ...p };
  for (const d of ["tablet", "mobile"] as const) {
    const v = out[d];
    if (v && !v.align && !v.size) delete out[d];
  }
  for (const k of ["color", "align", "size", "hidden"] as const) if (out[k] === undefined) delete out[k];
  return Object.keys(out).length ? out : undefined;
};

function withPart<T extends WithParts>(block: T, key: string, next: PartStyle | undefined): T {
  const parts = { ...(block.parts ?? {}) };
  if (next) parts[key] = next;
  else delete parts[key];
  const { parts: _old, ...rest } = block;
  return (Object.keys(parts).length ? { ...rest, parts } : rest) as T;
}

/** Cambia el color de la parte (`undefined` la devuelve al heredado). */
export function setPartColor<T extends WithParts>(block: T, key: string, color: string | undefined): T {
  return withPart(block, key, clean({ ...(block.parts?.[key] ?? {}), color }));
}

/** Cambia la alineación o el tamaño para un dispositivo: en escritorio es el valor base de la parte. `undefined` restablece. */
export function setPartDevice<T extends WithParts>(block: T, key: string, device: Device, prop: "align" | "size", value: PartAlign | PartSize | undefined): T {
  const cur = block.parts?.[key] ?? {};
  const next: PartStyle = device === "desktop" ? { ...cur, [prop]: value } : { ...cur, [device]: { ...(cur[device] ?? {}), [prop]: value } };
  return withPart(block, key, clean(next));
}

/** Quita la parte (oculta, conservando su texto) o la recupera. */
export function setPartHidden<T extends WithParts>(block: T, key: string, hidden: boolean): T {
  return withPart(block, key, clean({ ...(block.parts?.[key] ?? {}), hidden: hidden ? true : undefined }));
}

/** Devuelve todo el estilo propio de la parte al heredado (no la recupera si estaba quitada). */
export function resetPartStyle<T extends WithParts>(block: T, key: string): T {
  return withPart(block, key, clean(block.parts?.[key]?.hidden ? { hidden: true } : {}));
}

export const hiddenParts = (block: WithParts): string[] => Object.entries(block.parts ?? {}).filter(([, p]) => p.hidden).map(([k]) => k);

/** Partes de texto de un bloque con contenido (más las quitadas), en orden de lectura: las que se listan en Estructura. */
export function blockParts(block: { data: unknown } & WithParts): string[] {
  const data = block.data as Record<string, unknown>;
  const out: string[] = [];
  const ok = (field: string, v: unknown) => typeof v === "string" && !!PART_NAMES[field];
  for (const [k, v] of Object.entries(data)) {
    if (ok(k, v) && ((v as string).trim() || block.parts?.[k]?.hidden)) out.push(k);
    else if (Array.isArray(v) && v.length <= 99) {
      v.forEach((item, i) => {
        if (!item || typeof item !== "object") return;
        for (const [f, fv] of Object.entries(item as Record<string, unknown>)) {
          const key = `${k}.${i}.${f}`;
          if (ok(f, fv) && PART_KEY_RE.test(key) && ((fv as string).trim() || block.parts?.[key]?.hidden)) out.push(key);
        }
      });
    }
  }
  return out;
}

// ─── Los ajustes siguen a su elemento ────────────────────────────────────────

/**
 * Los ajustes de una parte de un elemento repetido se guardan con su posición (`slides.1.title`: así se leen las páginas
 * ya guardadas). Para que sigan al elemento y no a la posición, cada cambio de la lista (mover, quitar, duplicar) reescribe
 * esas claves comparando las listas por la identidad de cada elemento (`itemKey`). Devuelve las mismas `parts` si nada cambia.
 */
export function reindexListParts(parts: PartStyles | undefined, listKey: string, oldList: object[], newList: object[]): PartStyles | undefined {
  if (!parts) return parts;
  const prefix = listKey + ".";
  const oldKeys = oldList.map(itemKey);
  const newKeys = newList.map(itemKey);
  if (oldKeys.length === newKeys.length && oldKeys.every((k, i) => k === newKeys[i])) return parts;
  const out: PartStyles = {};
  const own: Array<[string, string, PartStyle]> = [];
  for (const [key, p] of Object.entries(parts)) {
    const m = key.startsWith(prefix) ? /^\.?(\d+)\.(.+)$/.exec(key.slice(listKey.length)) : null;
    if (!m) { out[key] = p; continue; }
    own.push([m[1], m[2], p]);
  }
  const byOldIndex = new Map<number, Array<[string, PartStyle]>>();
  for (const [i, field, p] of own) {
    const list = byOldIndex.get(Number(i)) ?? [];
    list.push([field, p]);
    byOldIndex.set(Number(i), list);
  }
  newList.forEach((item, j) => {
    let from = oldKeys.indexOf(newKeys[j]);
    if (from < 0) {
      const src = copySource(item);
      from = src ? oldKeys.indexOf(itemKey(src)) : -1;
    }
    for (const [field, p] of byOldIndex.get(from) ?? []) {
      const key = `${listKey}.${j}.${field}`;
      if (PART_KEY_RE.test(key)) out[key] = p;
    }
  });
  return Object.keys(out).length ? out : undefined;
}

// ─── Copiar y pegar estilo ───────────────────────────────────────────────────

/** Estilo de todas las partes de un elemento repetido (por nombre de campo), sin el contenido ni lo quitado. */
export type StyleClip = Record<string, PartStyle>;

const split = (key: string) => /^([a-zA-Z0-9]+)\.(\d+)\.([a-zA-Z0-9]+)$/.exec(key);

export function copyItemStyle(block: WithParts, listKey: string, index: number): StyleClip {
  const clip: StyleClip = {};
  for (const [key, p] of Object.entries(block.parts ?? {})) {
    const m = split(key);
    if (!m || m[1] !== listKey || Number(m[2]) !== index) continue;
    const { hidden: _h, ...style } = p;
    if (Object.keys(style).length) clip[m[3]] = style;
  }
  return clip;
}

/** Aplica el estilo copiado a otro elemento: el texto y los enlaces de destino no se tocan. */
export function pasteItemStyle<T extends WithParts>(block: T, listKey: string, index: number, clip: StyleClip): T {
  let next = block;
  for (const [field, style] of Object.entries(clip)) {
    const key = `${listKey}.${index}.${field}`;
    if (!PART_KEY_RE.test(key)) continue;
    const cur = next.parts?.[key];
    next = withPart(next, key, clean({ ...style, ...(cur?.hidden ? { hidden: true as const } : {}) }));
  }
  return next;
}
