/**
 * Consentimiento de cookies (lógica pura). Cada integración obedece SOLO a su categoría:
 *  - analítica  → Google Analytics (`analytics_storage`);
 *  - publicidad → píxel y API de conversiones de Meta, permisos publicitarios de Google (`ad_*`) y contenido incrustado.
 */
export const CONSENT_KEY = "nayade_cookie_consent";
export const CONSENT_EVENT = "cookieConsentChanged";
export const OPEN_PREFERENCES_EVENT = "elephant:cookie-preferences";
/** Un enlace a «#configurar-cookies» (p. ej. en la política de cookies escrita en el CMS) abre el panel. */
export const PREFERENCES_HASH = "#configurar-cookies";

export interface Granted {
  analytics: boolean;
  marketing: boolean;
  preferences: boolean;
}

export interface ConsentState extends Granted {
  accepted: boolean;
  necessary: boolean;
  timestamp: number;
  /** Versión de la política de cookies con la que se eligió (CAP-13). Sin ella, la elección es anterior a las versiones. */
  version?: string;
}

export const NOTHING_GRANTED: Granted = { analytics: false, marketing: false, preferences: false };

/** La elección guardada, o null si no hay ninguna válida. */
export function parseConsent(raw: string | null | undefined, currentVersion?: string): ConsentState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ConsentState> | null;
    if (!v || typeof v !== "object" || v.accepted !== true) return null;
    // La empresa cambió la versión de su política: la elección guardada con otra (o sin versión) ya no vale y se vuelve a pedir
    if (currentVersion && v.version !== currentVersion) return null;
    return { accepted: true, necessary: true, analytics: v.analytics === true, marketing: v.marketing === true, preferences: v.preferences === true, timestamp: Number(v.timestamp) || 0, ...(typeof v.version === "string" ? { version: v.version } : {}) };
  } catch {
    return null;
  }
}

export function grantedFrom(raw: string | null | undefined, currentVersion?: string): Granted {
  const s = parseConsent(raw, currentVersion);
  return s ? { analytics: s.analytics, marketing: s.marketing, preferences: s.preferences } : NOTHING_GRANTED;
}

/** Permisos de Google Consent Mode v2: analítica y publicidad por separado. */
export function gtagConsent(g: Granted) {
  const a = g.analytics ? "granted" : "denied";
  const m = g.marketing ? "granted" : "denied";
  return { analytics_storage: a, ad_storage: m, ad_user_data: m, ad_personalization: m } as const;
}

const ANALYTICS_COOKIE = /^(_ga$|_ga_|_gid$|_gat$|_gat_)/;
const MARKETING_COOKIE = /^(_fbp$|_fbc$|_gcl_)/;

/** Cookies de la propia web que hay que borrar porque su categoría no está permitida. */
export function cookiesToDelete(names: string[], g: Granted): string[] {
  return names.filter((n) => (!g.analytics && ANALYTICS_COOKIE.test(n)) || (!g.marketing && MARKETING_COOKIE.test(n)));
}

/** Órdenes para borrar una cookie en este host y en sus dominios superiores (Google y Meta la fijan en el dominio). */
export function cookieExpirations(name: string, hostname: string): string[] {
  const base = `${name}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  const parts = hostname.split(".");
  const domains = parts.length > 1 && !/^\d+$/.test(parts[parts.length - 1]) ? parts.slice(0, -1).map((_, i) => parts.slice(i).join(".")) : [];
  return [base, ...domains.map((d) => `${base}; domain=.${d}`)];
}

/**
 * Compra confirmada por la pasarela: solo va a Meta si el comprador consintió publicidad al reservar. Las
 * identificaciones del píxel (fbp/fbc) únicamente se guardan en ese caso.
 */
export const hadAdConsent = (r: { fbp?: string | null; fbc?: string | null }) => !!(r.fbp || r.fbc);
