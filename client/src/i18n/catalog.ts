import { catalogFromModules, flatCatalog, normalizeLocale, type Locale, type Messages } from "@shared/i18n/core";

/**
 * Diccionarios del panel (`shared/i18n/locales/<idioma>/<espacio>.ts`), cargados sin lista central. El español (idioma
 * principal y respaldo) va con la entrada; el alemán se pide con `loadLocale` antes de pintar en alemán.
 */
const modules = import.meta.glob("../../../shared/i18n/locales/es/*.ts", { eager: true }) as Record<string, { default: Messages }>;

export const FLAT = flatCatalog(catalogFromModules(modules));

const ready = new Set<Locale>(["es"]);
let pending: Promise<void> | null = null;

export const isLocaleReady = (locale: Locale): boolean => ready.has(locale);

export function loadLocale(locale: Locale): Promise<void> {
  if (ready.has(locale)) return Promise.resolve();
  return (pending ??= import("./catalogDe").then(
    ({ DE }) => {
      // Sobre el mismo objeto: los traductores ya creados lo leen por referencia
      Object.assign(FLAT.de, DE);
      ready.add("de");
    },
    (error) => {
      pending = null;
      throw error;
    },
  ));
}

/** Arranque del panel: si alguien de este navegador eligió otro idioma, se va pidiendo mientras se comprueba la sesión. */
export function preloadStoredLocale(): void {
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith("panel.uiLocale.")) continue;
      const locale = normalizeLocale(window.localStorage.getItem(key));
      if (locale && !ready.has(locale)) void loadLocale(locale).catch(() => {});
    }
  } catch {
    /* sin almacenamiento: se pedirá al conocer el idioma */
  }
}
