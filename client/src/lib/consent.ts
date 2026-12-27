import { CONSENT_EVENT, CONSENT_KEY, OPEN_PREFERENCES_EVENT, cookieExpirations, cookiesToDelete, grantedFrom, gtagConsent, parseConsent, type ConsentState, type Granted } from "@shared/consent";

function stored(): string | null {
  try {
    return localStorage.getItem(CONSENT_KEY);
  } catch {
    return null; // almacenamiento bloqueado: nada concedido
  }
}

/**
 * Versión vigente de la política de cookies de la empresa (Studio › Cookies); vacía = sin versiones (todo sigue como antes).
 * La fija el tema de la web al cargarse. Si cambia, se avisa a quien escucha la elección para que se vuelva a pedir.
 */
let currentVersion = "";
export function setConsentVersion(v: string | null | undefined): void {
  const next = (v ?? "").trim();
  if (next === currentVersion) return;
  currentVersion = next;
  if (typeof window !== "undefined") queueMicrotask(() => window.dispatchEvent(new Event(CONSENT_EVENT)));
}
export const getConsentVersion = (): string => currentVersion;

export const loadConsent = (): ConsentState | null => parseConsent(stored(), currentVersion || undefined);
export const readGranted = (): Granted => grantedFrom(stored(), currentVersion || undefined);

type ProviderWindow = Window & { gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void; __elephantGa4Id?: string };

/**
 * Traslada la elección a los proveedores ya cargados y borra las cookies de lo que no está permitido. Se llama al
 * guardar (en la misma pulsación, antes de que salga otro evento) y cuando cambia en otra pestaña.
 */
export function applyConsent(g: Granted): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const w = window as ProviderWindow;
  // Freno propio de Google Analytics: con él, ni sus medidas automáticas salen
  if (w.__elephantGa4Id) (w as unknown as Record<string, unknown>)[`ga-disable-${w.__elephantGa4Id}`] = !g.analytics;
  w.gtag?.("consent", "update", gtagConsent(g));
  w.fbq?.("consent", g.marketing ? "grant" : "revoke");
  const names = document.cookie.split(";").map((c) => c.split("=")[0].trim()).filter(Boolean);
  for (const name of cookiesToDelete(names, g)) for (const c of cookieExpirations(name, window.location.hostname)) document.cookie = c;
}

export function saveConsent(choice: Granted): void {
  const state: ConsentState = { accepted: true, necessary: true, ...choice, timestamp: Date.now(), ...(currentVersion ? { version: currentVersion } : {}) };
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(state));
  } catch {
    /* almacenamiento bloqueado: la elección vale mientras no se recargue */
  }
  applyConsent(choice);
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

export const openCookiePreferences = () => window.dispatchEvent(new Event(OPEN_PREFERENCES_EVENT));
