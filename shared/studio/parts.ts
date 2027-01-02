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
import { DEVICE_MEDIA } from "./responsive";
import { buttonCss, normalizeButton, setButtonProp, type PartButton } from "./buttonStyle";
import { normalizePartBox, partBoxCss, type PartBox, type PartBoxProp } from "./partBox";
import type { Len } from "./lengths";
import { fxCss, imageFxCss, normalizeFx, setFxProp, type PartFx } from "./visualFx";
import { logoBoxCss, normalizeLogoBox, normalizeType, setLogoProp, setTypeProp, typeCss, type LogoBox, type PartType, type TypeValue } from "./typography";

export const PART_ALIGN = ["left", "center", "right"] as const;
export const PART_SIZE = ["s", "m", "l", "xl"] as const;
/** Colores del tema que una parte puede enlazar (siguen a la paleta del sitio si ésta cambia) */
export const PART_TOKENS = ["primary", "secondary", "accent", "foreground", "muted-foreground", "background", "card", "border"] as const;

export type PartAlign = (typeof PART_ALIGN)[number];
export type PartSize = (typeof PART_SIZE)[number];
/** Ajustes de tipografía, forma y fondo de una parte: listas cerradas, nunca CSS libre. */
export const PART_ENUMS = {
  weight: ["normal", "medium", "bold"],
  leading: ["tight", "normal", "loose"],
  tracking: ["normal", "wide"],
  radius: ["none", "s", "m", "l", "full"],
  fit: ["cover", "contain"],
  pad: ["s", "m", "l"],
  /** Velo oscuro sobre la imagen de fondo de una portada o diapositiva */
  veil: ["none", "soft", "medium", "strong"],
} as const;
export const PART_FLAGS = ["italic", "upper", "underline", "lift"] as const;
export type PartEnumProp = keyof typeof PART_ENUMS;
export type PartFlag = (typeof PART_FLAGS)[number];
export interface PartExtras {
  weight?: (typeof PART_ENUMS.weight)[number];
  leading?: (typeof PART_ENUMS.leading)[number];
  tracking?: (typeof PART_ENUMS.tracking)[number];
  radius?: (typeof PART_ENUMS.radius)[number];
  fit?: (typeof PART_ENUMS.fit)[number];
  pad?: (typeof PART_ENUMS.pad)[number];
  veil?: (typeof PART_ENUMS.veil)[number];
  italic?: true;
  upper?: true;
  underline?: true;
  /** Efecto al pasar el ratón o enfocar: el botón se eleva un poco */
  lift?: true;
  /** Segundo color del fondo de un icono: con él, el fondo es un degradado del primero a este */
  bg2?: string;
  /** Fondo de un botón: `#rrggbb` o un color del tema */
  bg?: string;
  /** Estados al pasar el ratón o enfocar con el teclado (mismo criterio de color que el base) */
  hoverBg?: string;
  hoverColor?: string;
}
export interface PartDeviceStyle { align?: PartAlign; size?: PartSize; /** Tipografía exacta (opcional; sustituye a los predefinidos) */ type?: PartType; /** Medidas exactas del logotipo (solo partes de logo) */ logo?: LogoBox; /** Sombra, transformación y subrayado de enlaces exactos */ fx?: PartFx; /** Botón exacto: variante, radio, borde, relleno y ancho */ button?: PartButton; /** Anchura, altura y márgenes propios de la parte */ box?: PartBox }
/** `color`: `#rrggbb` o el nombre de un color del tema. Los valores de `tablet` y `mobile` sustituyen a los base en ese dispositivo. */
export interface PartStyle extends PartDeviceStyle, PartExtras {
  color?: string;
  hidden?: true;
  /**
   * La pone el editor al cambiar esta parte. Activa lo que antes no existía (partes interiores de pestañas y ventajas, color del
   * icono, botón quitado sin marco, color al pasar el ratón sobre un color propio). Lo guardado sin ella se publica como siempre.
   */
  v?: 2;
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
  const type = normalizeType(r.type);
  if (type) out.type = type;
  const logo = normalizeLogoBox(r.logo);
  if (logo) out.logo = logo;
  const fx = normalizeFx(r.fx, isPartColor);
  if (fx) out.fx = fx;
  const button = normalizeButton(r.button, isPartColor);
  if (button) out.button = button;
  const box = normalizePartBox(r.box);
  if (box) out.box = box;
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
    if (isPartColor(r.bg)) p.bg = r.bg;
    if (isPartColor(r.bg2)) p.bg2 = r.bg2;
    if (isPartColor(r.hoverBg)) p.hoverBg = r.hoverBg;
    if (isPartColor(r.hoverColor)) p.hoverColor = r.hoverColor;
    if (r.hidden === true) p.hidden = true;
    for (const f of PART_FLAGS) if (r[f] === true) p[f] = true;
    for (const k of Object.keys(PART_ENUMS) as PartEnumProp[]) {
      const v = oneOf(PART_ENUMS[k] as readonly string[], r[k]);
      if (v) (p as Record<string, unknown>)[k] = v;
    }
    const tablet = normalizeDevice(r.tablet);
    const mobile = normalizeDevice(r.mobile);
    if (tablet) p.tablet = tablet;
    if (mobile) p.mobile = mobile;
    if (Object.keys(p).length) out[key] = r.v === 2 ? { ...p, v: 2 } : p;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Valor propio en un dispositivo, o el heredado (tableta y móvil heredan del base). */
export function partValue(p: PartStyle | undefined, prop: "align" | "size", device: Device): { value: PartAlign | PartSize | undefined; own: boolean } {
  const own = device === "desktop" ? undefined : p?.[device]?.[prop];
  return own ? { value: own, own: true } : { value: p?.[prop], own: false };
}

export type PartKind = "text" | "button" | "image" | "icon" | "logo";
/** Partes interiores que estos bloques no pintaban como partes: solo cuentan desde que se editan (`PartStyle.v`) */
const INNER_PARTS: Record<string, RegExp> = {
  tabs: /^items\.\d{1,2}\.(label|title|text|bullets|badge|imageUrl|linkLabel)$/,
  features: /^items\.\d{1,2}\.(icon|imageUrl|linkLabel)$/,
};
export const isInnerPart = (blockType: string | undefined, key: string): boolean => !!INNER_PARTS[blockType ?? ""]?.test(key);
/** ¿Parte interior sin editar? Entonces ni lleva clave en la página ni se le aplica lo que hubiera guardado. */
export const partIdle = (block: { type?: string; parts?: PartStyles }, key: string): boolean => isInnerPart(block.type, key) && block.parts?.[key]?.v !== 2;

/** Qué clase de parte es, por el nombre de su campo: decide los controles y a qué elemento va el CSS. */
export function partKind(key: string): PartKind {
  const field = key.split(".").pop() ?? key;
  if (key === "headerLogo") return "logo";
  if (key === "headerCta") return "button";
  if (/^(imageUrl|photoUrl|backImageUrl)$/.test(field)) return "image";
  if (/^(iconUrl|backIconUrl|icon)$/.test(field)) return "icon";
  if (/^((button\d?|backButton)Label|linkLabel)$/.test(field)) return "button";
  return "text";
}

const WEIGHT = { normal: 400, medium: 500, bold: 700 } as const;
const LEADING = { tight: 1.1, normal: 1.5, loose: 1.8 } as const;
const RADIUS = { none: "0", s: "0.375rem", m: "0.75rem", l: "1.5rem", full: "9999px" } as const;
const PAD = { s: "0.375rem 0.875rem", m: "0.625rem 1.25rem", l: "0.875rem 1.75rem" } as const;
const VEIL = { none: "transparent", soft: "rgb(0 0 0 / .2)", medium: "rgb(0 0 0 / .45)", strong: "rgb(0 0 0 / .65)" } as const;
/** Tamaños de texto de una parte (rem), para quien los traslade a la tipografía de un bloque */
export const PART_SIZE_REM = SIZE;
const LOGO_SIZE: Record<PartSize, number> = { s: 2.25, m: 3, l: 4, xl: 6 };
const ICON_SIZE: Record<PartSize, number> = { s: 2, m: 3.5, l: 5, xl: 7 };

export function partCss(block: Pick<PageBlock, "id"> & { parts?: PartStyles }): string {
  if (!block.parts || !SAFE_ID.test(block.id)) return "";
  return partCssWith(block.parts, (key) => ({ sel: `[data-qr="${block.id}"] [data-part="${key}"]`, btn: `[data-qr="${block.id}"] a:has(>[data-part="${key}"])`, veil: `[data-qr="${block.id}"] [data-veil="${key}"]` }));
}

/** Lo mismo para partes que no son de un bloque (cabecera y pie): quien llama dice a qué elementos se aplica cada clave. */
export function partCssWith(parts: PartStyles, resolve: (key: string) => { sel: string; btn?: string; veil?: string } | null): string {
  const byDevice: Record<Device, string> = { desktop: "", tablet: "", mobile: "" };
  let base = "";
  for (const [key, p] of Object.entries(parts)) {
    if (!PART_KEY_RE.test(key)) continue;
    const res = resolve(key);
    if (!res) continue;
    const sel = res.sel;
    // Sin la marca de edición, el CSS es exactamente el de antes de que existieran estas partes
    const kind = p.v !== 2 && /(^|\.)(icon|linkLabel)$/.test(key) ? "text" : partKind(key);
    // Enlace interior (ventaja, pestaña): la tipografía va al propio enlace, para que su flecha y su subrayado acompañen al texto
    const link = kind === "button" && /(^|\.)linkLabel$/.test(key) && !!res.btn;
    const tsel = link ? res.btn! : sel;
    // Un botón quitado no deja su marco vacío (la marca la pinta `Txt` en lugar del texto)
    if (p.v === 2 && p.hidden && kind === "button" && res.btn?.includes("[data-part=")) base += `${res.btn.split("[data-part=").join("[data-part-gone=")}{display:none!important}`;
    if (p.color) base += kind === "text" || kind === "button" || (kind === "icon" && p.v === 2) ? `${tsel}{color:${partColorCss(p.color)}!important}` : "";
    if (p.v === 2 && p.bg && kind === "icon") base += `${sel}{background-color:${partColorCss(p.bg)}!important${p.bg2 ? `;background-image:linear-gradient(135deg,${partColorCss(p.bg)},${partColorCss(p.bg2)})!important` : ""}}`;
    if (kind === "text" || kind === "button") {
      let t = "";
      if (p.weight) t += `font-weight:${WEIGHT[p.weight]}!important;`;
      if (p.italic) t += "font-style:italic!important;";
      if (p.upper) t += "text-transform:uppercase!important;";
      if (p.underline) t += "text-decoration:underline!important;";
      if (p.leading) t += `line-height:${LEADING[p.leading]}!important;`;
      if (p.tracking === "wide") t += "letter-spacing:0.08em!important;";
      if (t) base += `${tsel}{${t}}`;
    }
    if (kind === "button") {
      const btn = res.btn ?? sel;
      let b = "";
      if (p.bg) b += `background-color:${partColorCss(p.bg)}!important;border-color:${partColorCss(p.bg)}!important;`;
      if (p.radius) b += `border-radius:${RADIUS[p.radius]}!important;`;
      if (p.pad) b += `padding:${PAD[p.pad]}!important;`;
      if (b) base += `${btn}{${b}}`;
      // Estados: al pasar el ratón y al enfocar con el teclado se ven igual
      let h = "";
      if (p.hoverBg) h += `background-color:${partColorCss(p.hoverBg)}!important;border-color:${partColorCss(p.hoverBg)}!important;`;
      if (p.hoverColor) h += `color:${partColorCss(p.hoverColor)}!important;`;
      if (p.lift) h += "transform:translateY(-2px);box-shadow:0 6px 16px rgb(0 0 0 / .18);";
      if (h) base += `${btn}:is(:hover,:focus-visible){${h}}${btn}{transition:background-color .2s,color .2s,transform .2s,box-shadow .2s}`;
      // Con color propio, el del texto taparía el de «al pasar el ratón»
      if (p.v === 2 && p.hoverColor && p.color && res.btn?.includes("[data-part=") && !link) base += `${btn}:is(:hover,:focus-visible)>[data-part="${key}"]{color:${partColorCss(p.hoverColor)}!important}`;
    } else if (kind === "text" && p.hoverColor) {
      base += `${sel}:is(:hover,:focus-visible){color:${partColorCss(p.hoverColor)}!important}`;
    }
    if (kind === "image" || kind === "icon") {
      let i = "";
      if (p.radius) i += `border-radius:${RADIUS[p.radius]}!important;overflow:hidden;`;
      if (i) base += `${sel}{${i}}`;
      if (p.fit) base += `${sel},${sel} img{object-fit:${p.fit}!important}`;
      if (p.veil && res.veil) base += `${res.veil}{background:${VEIL[p.veil]}!important}`;
    }
    // Icono de serie o dibujado (no una imagen): la parte es su marco y el dibujo crece con él
    const glyph = kind === "icon" && /(^|\.)icon$/.test(key);
    const rule = (d: PartDeviceStyle, big: number) => {
      let css = "";
      if (d.size && kind === "logo") css += `height:${LOGO_SIZE[d.size]}rem!important;width:auto!important;max-height:none!important;`;
      else if (d.size && kind === "icon") css += `width:${ICON_SIZE[d.size]}rem!important;height:${ICON_SIZE[d.size]}rem!important;`;
      else if (d.size && kind !== "image") css += `font-size:${SIZE[d.size][big]}rem!important;${p.leading ? "" : "line-height:1.2!important;"}`;
      if (d.align) {
        const self = d.align === "left" ? "flex-start" : d.align === "right" ? "flex-end" : "center";
        const ml = d.align === "left" ? "0" : "auto";
        const mr = d.align === "right" ? "0" : "auto";
        if (kind === "icon") css += glyph ? "display:flex!important;" : "display:block!important;";
        if (link) css += "display:flex!important;width:fit-content!important;";
        css += `text-align:${d.align}!important;align-self:${self}!important;margin-left:${ml}!important;margin-right:${mr}!important;`;
      }
      return css ? `${tsel}{${css}}${glyph && d.size ? `${sel}>*{width:55%!important;height:55%!important}` : ""}` : "";
    };
    // El ajuste base vale en todos los dispositivos; el de tableta o móvil lo sustituye solo ahí
    for (const d of DEVICES) {
      const own = d === "desktop" ? {} : (p[d] ?? {});
      const merged: PartDeviceStyle = { align: own.align ?? p.align, size: own.size ?? p.size };
      byDevice[d] += rule(merged, d === "desktop" ? 1 : 0);
      // Tipografía exacta: la del dispositivo sustituye a la base, propiedad a propiedad
      {
        const f = fxCss({ ...(p.fx ?? {}), ...(own.fx ?? {}) }, kind === "text", partColorCss);
        if (f.own) byDevice[d] += `${tsel}{${f.own}}`;
        if (kind === "image") {
          const im = imageFxCss({ ...(p.fx?.image ?? {}), ...(own.fx?.image ?? {}) });
          if (im.box) byDevice[d] += `${sel}{${im.box}}`;
          if (im.fit) byDevice[d] += `${sel},${sel} img{${im.fit}}`;
        }
        if (f.links) byDevice[d] += `${sel},${sel} a{${f.links}}`;
        if (f.linksHover) byDevice[d] += `${sel}:is(:hover,:focus-visible),${sel} a:is(:hover,:focus-visible){${f.linksHover}}`;
      }
      if (kind === "button") {
        const bc = buttonCss({ ...(p.button ?? {}), ...(own.button ?? {}) }, partColorCss);
        if (bc) byDevice[d] += `${res.btn ?? sel}{${bc}}`;
      }
      if (kind === "logo") {
        const l = logoBoxCss({ ...(p.logo ?? {}), ...(own.logo ?? {}) });
        if (l) byDevice[d] += `${sel}{${l}}`;
      }
      if (kind === "text" || kind === "button") {
        const t = typeCss({ ...(p.type ?? {}), ...(own.type ?? {}) });
        if (t) byDevice[d] += `${tsel}{${t}}`;
      }
      // Medidas y márgenes propios: van los últimos para que manden sobre la alineación
      if (kind !== "logo" && (p.box || own.box)) byDevice[d] += partBoxCss(kind === "button" ? res.btn ?? sel : sel, { ...(p.box ?? {}), ...(own.box ?? {}) }, kind === "image" || kind === "icon");
    }
  }
  return base + DEVICES.map((d) => (byDevice[d] ? `@media ${DEVICE_MEDIA[d]}{${byDevice[d]}}` : "")).join("");
}

/** Nombre legible de una parte para la ruta y las acciones («Titular», «Subtítulo»…) */
const PART_NAMES: Record<string, string> = {
  imageUrl: "Imagen", photoUrl: "Foto", iconUrl: "Icono", backImageUrl: "Imagen del reverso", backIconUrl: "Icono del reverso",
  title: "Titular", subtitle: "Subtítulo", titleHighlight: "Línea destacada del titular", eyebrow: "Antetítulo", text: "Texto", intro: "Introducción",
  buttonLabel: "Botón", button2Label: "Segundo botón", backButtonLabel: "Botón del reverso", label: "Texto", caption: "Pie de foto", badge: "Etiqueta",
  crumbs: "Migas de pan", meta: "Datos clave", price: "Precio", priceLabel: "Antes del precio", priceNote: "Aclaración del precio", name: "Nombre", description: "Descripción",
  headerLogo: "Logotipo de la cabecera", headerNav: "Navegación de la cabecera", headerPhone: "Teléfono de la cabecera", headerCta: "Botón de la cabecera",
  footerLinks: "Enlaces del pie", footerContact: "Contacto del pie",
  linkLabel: "Botón o enlace", icon: "Icono", bullets: "Puntos destacados",
  period: "Periodo", backTitle: "Título del reverso", backText: "Texto del reverso",
};
const ITEM_NAMES: Record<string, string> = { slides: "Diapositiva", items: "Elemento", plans: "Plan", images: "Imagen", fields: "Campo", questions: "Pregunta", steps: "Paso" };
const BLOCK_ITEM_NAMES: Partial<Record<string, string>> = { cards: "Tarjeta", features: "Ventaja", stats: "Cifra", faq: "Pregunta", timeline: "Paso", tabs: "Pestaña", accordion: "Apartado", testimonials: "Testimonio", button_group: "Botón" };

/** Nombre propio de una parte en un tipo de bloque concreto */
const BLOCK_PART_NAMES: Partial<Record<string, Record<string, string>>> = { tabs: { label: "Nombre de la pestaña" } };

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
  const part = BLOCK_PART_NAMES[blockType]?.[field] ?? PART_NAMES[field] ?? "Texto";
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
    if (v && !v.align && !v.size && !v.type && !v.logo && !v.fx && !v.button && !v.box) delete out[d];
  }
  for (const k of Object.keys(out) as Array<keyof PartStyle>) if (out[k] === undefined) delete out[k];
  return Object.keys(out).length ? out : undefined;
};

function withPart<T extends WithParts>(block: T, key: string, next: PartStyle | undefined): T {
  const parts = { ...(block.parts ?? {}) };
  const { v: _v, ...own } = next ?? {};
  // Editar una parte la pasa al comportamiento actual; las demás del bloque siguen como estaban
  const marks = isInnerPart((block as { type?: string }).type, key) || /(Label|icon|iconUrl|IconUrl)$/.test(key);
  if (Object.keys(own).length) parts[key] = marks ? { ...own, v: 2 } : own;
  else delete parts[key];
  const { parts: _old, ...rest } = block;
  return (Object.keys(parts).length ? { ...rest, parts } : rest) as T;
}

/** ¿Está quitada de verdad? Un «quitada» guardado en una parte interior sin editar no se aplica: en la página se ve. */
export const partHidden = (block: WithParts & { type?: string }, key: string): boolean => !!block.parts?.[key]?.hidden && !partIdle(block, key);

/** Ajustes de los que parte una edición: cambiar el color de una parte que se ve no puede hacerla desaparecer por un «quitada» dormido. */
function currentPart(block: WithParts, key: string): PartStyle {
  const { hidden, ...style } = block.parts?.[key] ?? {};
  return hidden && partHidden(block, key) ? { ...style, hidden } : style;
}

/** Cambia el color de la parte (`undefined` la devuelve al heredado). */
export function setPartColor<T extends WithParts>(block: T, key: string, color: string | undefined): T {
  return withPart(block, key, clean({ ...currentPart(block, key), color }));
}

/** Grosores que se ofrecen con un clic al editar una parte. */
export const PART_WEIGHT_PRESETS = [300, 400, 500, 600, 650, 700, 800] as const;

/** Grosor que se ve en un dispositivo: el exacto de ese tamaño, el exacto base o el predefinido antiguo. */
export function partWeight(p: PartStyle | undefined, device: Device): number | undefined {
  const own = device === "desktop" ? undefined : p?.[device]?.type?.fontWeight;
  return own ?? p?.type?.fontWeight ?? (p?.weight ? WEIGHT[p.weight] : undefined);
}

/**
 * Pone el grosor (100-900, con intermedios como 650) en el dispositivo activo. En escritorio sustituye también al
 * predefinido antiguo (Normal, Medio, Negrita), para que quede un solo valor. `undefined` lo devuelve al heredado.
 */
export function setPartWeight<T extends WithParts>(block: T, key: string, device: Device, value: number | undefined): T {
  const next = setPartType(block, key, device, "fontWeight", value);
  return device === "desktop" && currentPart(next, key).weight ? setPartExtra(next, key, "weight", undefined) : next;
}

/** Cambia la alineación o el tamaño para un dispositivo: en escritorio es el valor base de la parte. `undefined` restablece. */
export function setPartDevice<T extends WithParts>(block: T, key: string, device: Device, prop: "align" | "size", value: PartAlign | PartSize | undefined): T {
  const cur = currentPart(block, key);
  const next: PartStyle = device === "desktop" ? { ...cur, [prop]: value } : { ...cur, [device]: { ...(cur[device] ?? {}), [prop]: value } };
  return withPart(block, key, clean(next));
}

/** Cambia una propiedad de la tipografía exacta de la parte en el dispositivo activo (`undefined` la quita). */
export function setPartType<T extends WithParts, K extends keyof PartType>(block: T, key: string, device: Device, prop: K, value: PartType[K] | undefined): T {
  const cur = currentPart(block, key);
  const base = device === "desktop" ? cur.type : cur[device]?.type;
  const type = setTypeProp(base, prop, value);
  const next: PartStyle = device === "desktop" ? { ...cur, type } : { ...cur, [device]: { ...(cur[device] ?? {}), type } };
  return withPart(block, key, clean(next));
}

/** Cambia un ajuste exacto del botón en el dispositivo activo (`undefined` lo quita). */
export function setPartButton<T extends WithParts, K extends keyof PartButton>(block: T, key: string, device: Device, prop: K, value: PartButton[K] | undefined): T {
  const cur = currentPart(block, key);
  const base = device === "desktop" ? cur.button : cur[device]?.button;
  const button = setButtonProp(base, prop, value, isPartColor);
  const next: PartStyle = device === "desktop" ? { ...cur, button } : { ...cur, [device]: { ...(cur[device] ?? {}), button } };
  return withPart(block, key, clean(next));
}

/** Cambia sombra, transformación o subrayado exactos de la parte en el dispositivo activo (`undefined` lo quita). */
export function setPartFx<T extends WithParts, K extends keyof PartFx>(block: T, key: string, device: Device, prop: K, value: PartFx[K] | undefined): T {
  const cur = currentPart(block, key);
  const base = device === "desktop" ? cur.fx : cur[device]?.fx;
  const fx = setFxProp(base, prop, value, isPartColor);
  const next: PartStyle = device === "desktop" ? { ...cur, fx } : { ...cur, [device]: { ...(cur[device] ?? {}), fx } };
  return withPart(block, key, clean(next));
}

/** Cambia el alto o el ancho máximo exactos del logotipo en el dispositivo activo (`undefined` lo quita). */
export function setPartLogo<T extends WithParts>(block: T, key: string, device: Device, prop: keyof LogoBox, value: TypeValue | undefined): T {
  const cur = currentPart(block, key);
  const base = device === "desktop" ? cur.logo : cur[device]?.logo;
  const logo = setLogoProp(base, prop, value);
  const next: PartStyle = device === "desktop" ? { ...cur, logo } : { ...cur, [device]: { ...(cur[device] ?? {}), logo } };
  return withPart(block, key, clean(next));
}

/** Cambia la anchura, la altura o un margen de la parte en el dispositivo activo (`undefined` lo quita). */
export function setPartBox<T extends WithParts>(block: T, key: string, device: Device, prop: PartBoxProp, value: Len | undefined): T {
  const cur = currentPart(block, key);
  const base = device === "desktop" ? cur.box : cur[device]?.box;
  const box = normalizePartBox({ ...(base ?? {}), [prop]: value });
  const next: PartStyle = device === "desktop" ? { ...cur, box } : { ...cur, [device]: { ...(cur[device] ?? {}), box } };
  return withPart(block, key, clean(next));
}

/** Cambia un ajuste de tipografía, forma o fondo de la parte (`undefined` lo devuelve al heredado). */
export function setPartExtra<T extends WithParts>(block: T, key: string, prop: PartEnumProp | PartFlag | "bg" | "bg2" | "hoverBg" | "hoverColor", value: string | boolean | undefined): T {
  const v = value === false ? undefined : value;
  const next = { ...currentPart(block, key), [prop]: v === true ? true : v };
  // Sin fondo no hay degradado: el segundo color no queda guardado para reaparecer después
  if (prop === "bg" && v === undefined) delete next.bg2;
  return withPart(block, key, clean(next));
}

/** Quita la parte (oculta, conservando su texto) o la recupera. */
export function setPartHidden<T extends WithParts>(block: T, key: string, hidden: boolean): T {
  return withPart(block, key, clean({ ...currentPart(block, key), hidden: hidden ? true : undefined }));
}

/** Devuelve todo el estilo propio de la parte al heredado (no la recupera si estaba quitada). */
export function resetPartStyle<T extends WithParts>(block: T, key: string): T {
  return withPart(block, key, clean(partHidden(block, key) ? { hidden: true } : {}));
}

export const hiddenParts = (block: WithParts & { type?: string }): string[] => Object.keys(block.parts ?? {}).filter((k) => partHidden(block, k));

/** Partes de texto de un bloque con contenido (más las quitadas), en orden de lectura: las que se listan en Estructura. */
/** Bloques que pintan sus imágenes e iconos como partes seleccionables (el resto los trata su inspector de bloque) */
const MEDIA_PART_BLOCKS = new Set(["cards", "hero", "slideshow", "features", "tabs"]);
/** Campos que solo son una parte en estos bloques (en otros el mismo nombre es un ajuste o un texto accesible) */
const SCOPED_PARTS: Record<string, readonly string[]> = { linkLabel: ["features", "tabs"], icon: ["features"], bullets: ["tabs"] };
/** Dibujo vectorial propio de cada icono: el campo que lo guarda (sustituye a la imagen o al icono de serie) */
export const ICON_SVG_FIELD: Record<string, string> = { icon: "svg", iconUrl: "iconSvg", backIconUrl: "backIconSvg" };
/** Destino de cada botón o enlace interior: el campo que guarda su dirección */
const LINK_FIELD: Record<string, string> = { buttonLabel: "buttonUrl", button2Label: "button2Url", backButtonLabel: "backButtonUrl", linkLabel: "linkUrl" };
const sibling = (key: string, map: Record<string, string>): string | null => {
  const at = key.lastIndexOf(".") + 1;
  const to = map[key.slice(at)];
  return to ? key.slice(0, at) + to : null;
};
export const partSvgKey = (key: string): string | null => sibling(key, ICON_SVG_FIELD);
export const partLinkKey = (key: string): string | null => sibling(key, LINK_FIELD);

export function blockParts(block: { data: unknown; type?: string } & WithParts): string[] {
  const data = block.data as Record<string, unknown>;
  const out: string[] = [];
  const media = MEDIA_PART_BLOCKS.has(block.type ?? "");
  const ok = (field: string, v: unknown) => typeof v === "string" && !!PART_NAMES[field] && (!SCOPED_PARTS[field] || SCOPED_PARTS[field].includes(block.type ?? "")) && (media || (partKind(field) !== "image" && partKind(field) !== "icon"));
  for (const [k, v] of Object.entries(data)) {
    if (ok(k, v) && ((v as string).trim() || partHidden(block, k))) out.push(k);
    else if (Array.isArray(v) && v.length <= 99) {
      v.forEach((item, i) => {
        if (!item || typeof item !== "object") return;
        for (const [f, fv] of Object.entries(item as Record<string, unknown>)) {
          const key = `${k}.${i}.${f}`;
          const it = item as Record<string, unknown>;
          // Lo que no se pinta no se lista: un enlace sin destino o el icono de una ventaja con foto
          if ((f === "linkLabel" && !it.linkUrl) || (f === "icon" && it.imageUrl)) continue;
          const drawn = partKind(f) === "icon" && !!it[ICON_SVG_FIELD[f]];
          if (ok(f, fv) && PART_KEY_RE.test(key) && ((fv as string).trim() || drawn || partHidden(block, key))) out.push(key);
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
    next = withPart(next, key, clean({ ...style, ...(partHidden(next, key) ? { hidden: true as const } : {}) }));
  }
  return next;
}
