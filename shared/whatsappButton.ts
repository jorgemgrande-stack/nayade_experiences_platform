/**
 * Botón flotante de WhatsApp de la web pública (lógica pura: la usan el cliente, el servidor y las pruebas).
 *
 *  - single (Náyade, `neutralSite` falso): el número y el texto de siempre, sin cambios.
 *  - multi: el WhatsApp que la empresa configuró expresamente (`brand_whatsapp` → `public.getTheme` →
 *    `contact.whatsapp`), en formato internacional. Nunca su teléfono fijo ni el número de otra empresa: sin un
 *    WhatsApp válido no hay botón.
 *  - Sin tema (cargando o error): sin botón, para no mostrar un número que quizá no sea el suyo.
 */

import { sanitizeSvg, SVG_LIMITS } from "./studio/svgSafe";

export const WHATSAPP_ICON_SVG_MAX = SVG_LIMITS.chars;
export const LEGACY_WHATSAPP_PHONE = "34639576627";
export const LEGACY_WHATSAPP_URL =
  "https://wa.me/34639576627?text=Hola%20Nayade%20Experiences%2C%20me%20gustar%C3%ADa%20recibir%20informaci%C3%B3n";

/**
 * Número de WhatsApp en formato internacional (solo cifras, como lo pide wa.me) o null si no sirve:
 *  - Con prefijo (`+` o `00`): de 8 a 15 cifras. Si es de España (34), tiene que ser un móvil (6 o 7).
 *  - Sin prefijo: solo un móvil español de 9 cifras (6 o 7), al que se añade el 34; o el mismo con el 34 delante.
 *  - Un fijo (9 u 8), un número corto o cualquier otra cosa: null (en wa.me sería un enlace roto).
 */
export function normalizeWhatsapp(v: string | undefined | null): string | null {
  const raw = (v ?? "").trim();
  if (!raw || /[^\d\s().+-]/.test(raw)) return null;
  const international = /^(\+|00)/.test(raw);
  const digits = raw.replace(/^\+/, "").replace(/[\s().-]/g, "").replace(/^00/, "");
  if (!/^\d+$/.test(digits)) return null;
  const spanishMobile = /^34[67]\d{8}$/;
  if (international) {
    if (digits.startsWith("34")) return spanishMobile.test(digits) ? digits : null;
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
  }
  if (/^[67]\d{8}$/.test(digits)) return `34${digits}`;
  return spanishMobile.test(digits) ? digits : null;
}

/**
 * Configuración del botón por empresa (17/11/2026), en el ajuste `whatsapp_button` (JSON). El número es el WhatsApp de
 * la empresa (`brand_whatsapp`, el mismo de «Primeros pasos»). Sin ajuste: activo si hay número, a la derecha y con el
 * texto de siempre (como hasta ahora).
 */
export const WHATSAPP_BUTTON_SETTING = "whatsapp_button";
export const WHATSAPP_POSITIONS = ["right", "left"] as const;
export type WhatsappPosition = (typeof WHATSAPP_POSITIONS)[number];
export const WHATSAPP_MESSAGE_MAX = 300;
/** El mismo formato de idioma que la web multidioma (shared/i18n.ts): hasta dos subetiquetas (`zh-hant-tw`). */
export const WHATSAPP_LOCALE_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/;
export const WHATSAPP_MODES = ["number", "link"] as const;
export const WHATSAPP_SHAPES = ["circle", "pill", "bubble"] as const;
export const WHATSAPP_SIZES = ["s", "m", "l"] as const;
export const WHATSAPP_CORNERS = ["round", "soft"] as const;
export const WHATSAPP_SCOPES = ["all", "include", "exclude"] as const;
export const WHATSAPP_DEVICES = ["desktop", "tablet", "mobile"] as const;
export const WHATSAPP_LABEL_MAX = 30;
export const WHATSAPP_GREETING_MAX = 120;
export const WHATSAPP_OFFSET_MAX = 200;
export const WHATSAPP_PAGES_MAX = 200;
export const WHATSAPP_LINK_MAX = 500;
export const WHATSAPP_GREEN = "#25d366";
export interface WhatsappButtonConfig {
  enabled: boolean;
  position: WhatsappPosition;
  /** Mensaje inicial por idioma de la página (código: `es`, `de`…); el visitante decide si lo envía. */
  messages: Record<string, string>;
  /** Destino: el número de la empresa o un enlace directo oficial de WhatsApp. */
  mode: (typeof WHATSAPP_MODES)[number];
  link: string;
  shape: (typeof WHATSAPP_SHAPES)[number];
  size: (typeof WHATSAPP_SIZES)[number];
  corners: (typeof WHATSAPP_CORNERS)[number];
  /** Color del botón (#rrggbb) o "" para el verde de WhatsApp. */
  color: string;
  /** Icono propio (SVG saneado por lista blanca); ausente = el de WhatsApp. */
  iconSvg?: string;
  /** Texto visible de la píldora y saludo del globo, por idioma. */
  labels: Record<string, string>;
  greetings: Record<string, string>;
  /** Separación de los bordes en píxeles (tableta y ordenador / móvil). */
  offsetX: number;
  offsetY: number;
  mobileOffsetX: number;
  mobileOffsetY: number;
  /** En qué páginas: todas, solo las de `pages` o todas menos esas (rutas públicas, p. ej. `/contacto`). */
  scope: (typeof WHATSAPP_SCOPES)[number];
  /** Páginas elegidas, por su id (estable aunque cambie la dirección). */
  pageIds: number[];
  /** Rutas vigentes de esas páginas: las calcula el servidor al servir la web; no se guardan. */
  pages: string[];
  /** Dispositivos en los que no se muestra. */
  hideOn: Array<(typeof WHATSAPP_DEVICES)[number]>;
}
export const DEFAULT_WHATSAPP_BUTTON: WhatsappButtonConfig = {
  enabled: true, position: "right", messages: {},
  mode: "number", link: "", shape: "circle", size: "m", corners: "round", color: "", labels: {}, greetings: {},
  offsetX: 24, offsetY: 24, mobileOffsetX: 18, mobileOffsetY: 18, scope: "all", pageIds: [], pages: [], hideOn: [],
};

/**
 * Enlace directo oficial de WhatsApp: `wa.me/<número>`, `wa.me/message/<código>`, `wa.me/qr/<código>` o
 * `api.whatsapp.com/send?phone=…`, siempre por https. Cualquier otro destino: null.
 */
export function normalizeWhatsappLink(v: string | null | undefined): string | null {
  const raw = (v ?? "").trim();
  if (!raw || raw.length > WHATSAPP_LINK_MAX || /\s/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash) return null;
  if (u.hostname === "wa.me") return /^\/(\d{8,15}|message\/[A-Za-z0-9]{6,40}|qr\/[A-Za-z0-9]{6,40})\/?$/.test(u.pathname) ? u.toString() : null;
  if (u.hostname === "api.whatsapp.com") return u.pathname.replace(/\/$/, "") === "/send" && /^\d{8,15}$/.test(u.searchParams.get("phone") ?? "") ? u.toString() : null;
  return null;
}

/** ¿Admite el enlace un mensaje inicial? Los enlaces cortos de empresa llevan el suyo dentro de WhatsApp. */
export function whatsappLinkAcceptsText(link: string): boolean {
  const u = new URL(link);
  return u.hostname === "api.whatsapp.com" || /^\/\d+\/?$/.test(u.pathname);
}

/**
 * Destino en modo enlace: si el enlace ya lleva un mensaje (`text=`), manda el suyo y no se duplica; si no lo lleva y
 * el enlace lo admite, se añade el mensaje configurado para el idioma.
 */
export function whatsappLinkUrl(link: string, message: string | null): string {
  if (!message || !whatsappLinkAcceptsText(link) || new URL(link).searchParams.has("text")) return link;
  return `${link}${link.includes("?") ? "&" : "?"}text=${encodeURIComponent(message)}`;
}

const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : d);

function localeTexts(v: unknown, max: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === "object") {
    for (const [k, m] of Object.entries(v as Record<string, unknown>)) {
      const key = k.trim().toLowerCase();
      if (WHATSAPP_LOCALE_RE.test(key) && typeof m === "string" && m.trim()) out[key] = m.trim().slice(0, max);
    }
  }
  return out;
}

/** Ruta pública comparable: sin consulta, sin barra final y en minúsculas. */
export function whatsappPath(path: string | null | undefined): string {
  return ((path ?? "").split(/[?#]/)[0] ?? "").replace(/^\/pagina\//i, "/").replace(/\/+$/, "").toLowerCase() || "/";
}

/** ¿Se muestra en esta página? Sin ruta conocida y con alcance limitado, solo en «todas menos». */
export function whatsappOnPage(config: Pick<WhatsappButtonConfig, "scope" | "pages">, path: string | null | undefined): boolean {
  if (config.scope === "all") return true;
  const listed = config.pages.map(whatsappPath).includes(whatsappPath(path));
  return config.scope === "include" ? listed : !listed;
}

/** Color del icono y del texto sobre el botón: blanco salvo en fondos claros (contraste). */
export function whatsappForeground(color: string): "#ffffff" | "#111111" {
  // El verde de WhatsApp conserva su icono blanco de siempre
  if (!/^#[0-9a-f]{6}$/i.test(color) || color.toLowerCase() === WHATSAPP_GREEN) return "#ffffff";
  const lin = (i: number) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return (1.05 / (l + 0.05)) >= ((l + 0.05) / 0.0556) ? "#ffffff" : "#111111";
}

/** Lectura defensiva del ajuste (dato guardado: nunca se confía en su forma). */
export function parseWhatsappButtonConfig(raw: string | null | undefined): WhatsappButtonConfig {
  let v: unknown = null;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  const d = DEFAULT_WHATSAPP_BUTTON;
  if (!v || typeof v !== "object") return { ...d, messages: {}, labels: {}, greetings: {}, pageIds: [], pages: [], hideOn: [] };
  const o = v as Record<string, unknown>;
  const offset = (x: unknown, dflt: number) => (typeof x === "number" && Number.isFinite(x) ? Math.round(Math.min(WHATSAPP_OFFSET_MAX, Math.max(0, x))) : dflt);
  const link = typeof o.link === "string" ? (normalizeWhatsappLink(o.link) ?? "") : "";
  const icon = typeof o.iconSvg === "string" && o.iconSvg.trim() ? sanitizeSvg(o.iconSvg) : null;
  return {
    ...(icon?.ok ? { iconSvg: icon.svg } : {}),
    enabled: o.enabled !== false,
    position: oneOf(WHATSAPP_POSITIONS, o.position, "right"),
    messages: localeTexts(o.messages, WHATSAPP_MESSAGE_MAX),
    mode: oneOf(WHATSAPP_MODES, o.mode, "number"),
    link,
    shape: oneOf(WHATSAPP_SHAPES, o.shape, "circle"),
    size: oneOf(WHATSAPP_SIZES, o.size, "m"),
    corners: oneOf(WHATSAPP_CORNERS, o.corners, "round"),
    color: typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color.toLowerCase() : "",
    labels: localeTexts(o.labels, WHATSAPP_LABEL_MAX),
    greetings: localeTexts(o.greetings, WHATSAPP_GREETING_MAX),
    offsetX: offset(o.offsetX, d.offsetX),
    offsetY: offset(o.offsetY, d.offsetY),
    mobileOffsetX: offset(o.mobileOffsetX, d.mobileOffsetX),
    mobileOffsetY: offset(o.mobileOffsetY, d.mobileOffsetY),
    scope: oneOf(WHATSAPP_SCOPES, o.scope, "all"),
    pageIds: Array.isArray(o.pageIds) ? Array.from(new Set(o.pageIds.filter((p): p is number => Number.isInteger(p) && (p as number) > 0))).slice(0, WHATSAPP_PAGES_MAX) : [],
    pages: Array.isArray(o.pages) ? o.pages.filter((p): p is string => typeof p === "string" && p.startsWith("/") && p.length <= 200).slice(0, WHATSAPP_PAGES_MAX) : [],
    hideOn: Array.isArray(o.hideOn) ? WHATSAPP_DEVICES.filter((x) => (o.hideOn as unknown[]).includes(x)) : [],
  };
}

/**
 * Número para wa.me desde el valor del tema: el servidor ya lo entrega normalizado (solo cifras con prefijo, sin «+»).
 * Antes se volvía a normalizar como si fuera un número sin prefijo y cualquier WhatsApp de fuera de España se perdía.
 */
function themeWhatsapp(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  // Con prefijo primero: «687123456» (Nueva Caledonia) no debe leerse como un móvil español sin prefijo
  return (/^[1-9]\d{7,14}$/.test(s) ? normalizeWhatsapp(`+${s}`) : null) ?? normalizeWhatsapp(s);
}

export interface WhatsappThemeInput {
  neutralSite: boolean;
  brandName: string | null;
  contact: { whatsapp?: string | null };
  whatsappButton?: WhatsappButtonConfig | null;
}

/** Texto del idioma de la página (o del idioma base, `de-at` → `de`); null si no hay. */
export function whatsappText(texts: Record<string, string> | null | undefined, locale: string | null | undefined): string | null {
  const l = (locale ?? "").toLowerCase();
  return texts?.[l] ?? texts?.[l.split("-")[0]] ?? null;
}

/** Mensaje inicial del idioma de la página (o del idioma base, `de-at` → `de`); null si no hay ninguno configurado. */
export function whatsappMessageFor(config: Pick<WhatsappButtonConfig, "messages"> | null | undefined, locale: string | null | undefined): string | null {
  return whatsappText(config?.messages, locale);
}

export function whatsappTarget(theme: WhatsappThemeInput | null | undefined, locale?: string | null): { phone: string; url: string; position: WhatsappPosition } | null {
  if (!theme) return null;
  if (!theme.neutralSite) return { phone: LEGACY_WHATSAPP_PHONE, url: LEGACY_WHATSAPP_URL, position: "right" };
  const config = theme.whatsappButton ?? DEFAULT_WHATSAPP_BUTTON;
  if (!config.enabled) return null;
  if (config.mode === "link") {
    const link = normalizeWhatsappLink(config.link);
    if (!link) return null;
    const url = whatsappLinkUrl(link, whatsappMessageFor(config, locale));
    return { phone: new URL(link).searchParams.get("phone") ?? new URL(link).pathname.replace(/^\/|\/$/g, ""), url, position: config.position };
  }
  const phone = themeWhatsapp(theme.contact.whatsapp);
  if (!phone) return null;
  const name = (theme.brandName ?? "").trim();
  const text = whatsappMessageFor(config, locale) ?? (name ? `Hola ${name}, me gustaría recibir información` : "Hola, me gustaría recibir información");
  return { phone, url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`, position: config.position };
}

/** Etiqueta accesible (lectores de pantalla y título) en el idioma de la página; español si no hay traducción. */
const WHATSAPP_LABELS: Record<string, string> = {
  es: "Contactar por WhatsApp",
  de: "Über WhatsApp kontaktieren",
  en: "Contact us on WhatsApp",
  fr: "Nous contacter sur WhatsApp",
  it: "Contattaci su WhatsApp",
  pt: "Contactar por WhatsApp",
  ca: "Contacta per WhatsApp",
};
export function whatsappLabel(locale: string | null | undefined): string {
  const l = (locale ?? "").toLowerCase();
  return WHATSAPP_LABELS[l] ?? WHATSAPP_LABELS[l.split("-")[0]] ?? WHATSAPP_LABELS.es;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** ¿Se pisan dos rectángulos (con `gap` píxeles de margen)? */
export function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.left < b.right + gap && a.right + gap > b.left && a.top < b.bottom + gap && a.bottom + gap > b.top;
}

/**
 * En móvil el botón flotante no puede tapar lo que se marca con `data-whatsapp-avoid` (precio, opciones y botón de
 * compra de la ficha de producto): se oculta mientras se pisan. Mientras el carrito está abierto se oculta siempre.
 */
export const WHATSAPP_AVOID_ATTR = "data-whatsapp-avoid";
/** También se aparta, en móvil, de los botones de envío y campos de los formularios. */
/** Webs de las empresas: también se aparta, en móvil, de los botones de envío y campos de los formularios (Náyade, como siempre). */
export const WHATSAPP_AVOID_SELECTOR_LEGACY = `[${WHATSAPP_AVOID_ATTR}]`;
export const WHATSAPP_AVOID_SELECTOR = `[${WHATSAPP_AVOID_ATTR}], form button[type="submit"], form input:not([type="hidden"]), form textarea, form select`;
import { getActiveBreakpoints } from "./studio/siteBreakpoints";
/** Valor de siempre (767); el corte real es el del sitio (ES-047). */
export const WHATSAPP_MOBILE_MAX = 767;
export function whatsappHidden(button: Box, avoid: Box[], viewportWidth: number, cartOpen = false): boolean {
  // Con el carrito abierto, a cualquier anchura: no tapa su pie ni «Finalizar compra»
  if (cartOpen) return true;
  if (viewportWidth >= getActiveBreakpoints().tablet) return false;
  return avoid.some((b) => boxesOverlap(button, b, 8));
}
