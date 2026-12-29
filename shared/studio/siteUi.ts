/**
 * Ajustes de interfaz de toda la web que edita Elephant Studio (Cabecera y pie, Cookies): segundo botón y enlace de
 * acceso de la cabecera (CAP-15) y versión y textos del aviso de cookies (CAP-13).
 *
 * Un único ajuste JSON (`studio_site_ui`) que llega al tema público, saneado al leer y al guardar. NINGÚN texto legal viene
 * escrito aquí: los textos del aviso de cookies son los de siempre (shared/cookieTexts.ts) y solo cambian si la empresa
 * escribe los suyos; la versión sirve para volver a pedir el consentimiento cuando la empresa cambia de política.
 */
import type { CookieUiText } from "../cookieTexts";
import { parseChromeAdv, type ChromeAdv } from "./chromeAdvanced";

export const SITE_UI_SETTING = "studio_site_ui";

export interface HeaderLinkUi {
  label: string;
  url: string;
  /** Texto por idioma (código → texto); sin el del idioma servido se usa `label` */
  labels?: Record<string, string>;
}

/** Textos del aviso de cookies que la empresa puede escribir por su cuenta (el resto sigue siendo el de serie). */
export const CONSENT_TEXT_KEYS = ["title", "bodyNone", "bodyOptional", "moreInfo", "policy", "accept", "reject", "understood", "configureButton", "savePreferences"] as const satisfies readonly (keyof CookieUiText)[];
export type ConsentTextKey = (typeof CONSENT_TEXT_KEYS)[number];

export interface ConsentUi {
  /** Versión de la política de cookies (texto libre: «2», «2026-12»…). Al cambiarla, todas las personas vuelven a elegir. */
  version?: string;
  texts?: Record<string, Partial<Record<ConsentTextKey, string>>>;
}

export interface SiteUi {
  cta2?: HeaderLinkUi;
  login?: HeaderLinkUi;
  consent?: ConsentUi;
  /** ES-044: cabecera, pie y navegación avanzados (shared/studio/chromeAdvanced.ts); sin él, la web se ve como siempre */
  chrome?: ChromeAdv;
}

export const SITE_UI_LIMITS = { label: 40, text: 600, version: 40, json: 80_000, locales: 12 } as const;
const LOCALE_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Enlace de la cabecera: ruta de la web, ancla, https, correo o teléfono (como el botón principal). */
export function headerLinkUrl(v: unknown): string {
  const s = typeof v === "string" ? v.trim().replace(/\s+/g, "") : "";
  if (!s || s.length > 300) return "";
  if (/^\/(?![/\\])/.test(s) || /^#[\w-]+$/.test(s) || /^https:\/\/[^\s]+$/i.test(s) || /^(mailto|tel):[^\s]+$/i.test(s)) return s;
  return "";
}

function headerLink(raw: unknown): HeaderLinkUi | undefined {
  if (!isObj(raw)) return undefined;
  const label = line(raw.label, SITE_UI_LIMITS.label);
  const url = headerLinkUrl(raw.url);
  if (!label || !url) return undefined; // sin texto o sin destino válido no hay botón (nunca uno roto)
  const out: HeaderLinkUi = { label, url };
  if (isObj(raw.labels)) {
    const labels: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.labels)) {
      const l = k.toLowerCase();
      const t = line(v, SITE_UI_LIMITS.label);
      if (LOCALE_RE.test(l) && t) labels[l] = t;
    }
    if (Object.keys(labels).length) out.labels = labels;
  }
  return out;
}

export function parseSiteUi(raw: string | null | undefined): SiteUi | null {
  if (!raw || raw.length > SITE_UI_LIMITS.json) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  const out: SiteUi = {};
  const cta2 = headerLink(v.cta2);
  if (cta2) out.cta2 = cta2;
  const login = headerLink(v.login);
  if (login) out.login = login;
  const chrome = parseChromeAdv(v.chrome);
  if (chrome) out.chrome = chrome;
  if (isObj(v.consent)) {
    const c: ConsentUi = {};
    const version = line(v.consent.version, SITE_UI_LIMITS.version);
    if (version) c.version = version;
    if (isObj(v.consent.texts)) {
      const texts: Record<string, Partial<Record<ConsentTextKey, string>>> = {};
      for (const [loc, t] of Object.entries(v.consent.texts).slice(0, SITE_UI_LIMITS.locales)) {
        const l = loc.toLowerCase();
        if (!LOCALE_RE.test(l) || !isObj(t)) continue;
        const one: Partial<Record<ConsentTextKey, string>> = {};
        for (const k of CONSENT_TEXT_KEYS) {
          const s = line(t[k], SITE_UI_LIMITS.text);
          if (!s) continue;
          // El texto con cookies opcionales lleva sus huecos: sin ellos el aviso perdería qué cookies usa la web
          if (k === "bodyOptional" && !(s.includes("{owner}") && s.includes("{purposes}"))) continue;
          one[k] = s;
        }
        if (Object.keys(one).length) texts[l] = one;
      }
      if (Object.keys(texts).length) c.texts = texts;
    }
    if (Object.keys(c).length) out.consent = c;
  }
  return Object.keys(out).length ? out : null;
}

export const serializeSiteUi = (s: SiteUi): string => {
  const clean = parseSiteUi(JSON.stringify(s));
  return clean ? JSON.stringify(clean) : "";
};

/** Texto de un botón de la cabecera en el idioma servido. */
export function headerLinkLabel(l: HeaderLinkUi, locale: string | null | undefined): string {
  const loc = (locale ?? "").toLowerCase();
  return l.labels?.[loc] ?? l.labels?.[loc.split("-")[0]] ?? l.label;
}

/** Textos del aviso para el idioma pedido: los de serie con lo que la empresa haya escrito encima (solo ese idioma). */
export function consentTextOverrides(ui: ConsentUi | undefined | null, locale: string | null | undefined): Partial<CookieUiText> | undefined {
  const loc = (locale ?? "").toLowerCase();
  return ui?.texts?.[loc] ?? ui?.texts?.[loc.split("-")[0]];
}
