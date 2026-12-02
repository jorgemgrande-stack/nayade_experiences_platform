import { useEffect } from "react";
import { useLocation } from "wouter";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useI18n } from "@/i18n/I18nProvider";
import { setBaseDocumentLang } from "@/lib/documentLang";

/**
 * `<html lang>` de la web pública de la empresa en cada navegación: el idioma del prefijo público de la URL o el
 * principal de la empresa (lo mismo que declara el servidor en el HTML inicial). Hasta conocer los idiomas de la
 * empresa no toca nada (vale lo servido). En el panel (/admin) manda el idioma del operador (`I18nProvider`), también al
 * entrar desde una ruta pública (p. ej. /login → /admin), donde el idioma de la web no debe quedarse puesto.
 */
export function SiteDocumentLang() {
  const [location] = useLocation();
  const { locale, ready } = useSiteLocale();
  const panelLocale = useI18n().locale;
  const isPanel = location.startsWith("/admin");
  useEffect(() => {
    setBaseDocumentLang(isPanel ? panelLocale : ready ? locale : null);
  }, [isPanel, ready, locale, panelLocale]);
  return null;
}
