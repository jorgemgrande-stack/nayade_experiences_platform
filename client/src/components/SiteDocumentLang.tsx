import { useEffect } from "react";
import { useLocation } from "wouter";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { setBaseDocumentLang } from "@/lib/documentLang";

/**
 * `<html lang>` de la web pública de la empresa en cada navegación: el idioma del prefijo público de la URL o el
 * principal de la empresa (lo mismo que declara el servidor en el HTML inicial). Hasta conocer los idiomas de la
 * empresa no toca nada (vale lo servido). El panel (/admin) lo gestiona `I18nProvider` con el idioma del operador.
 */
export function SiteDocumentLang() {
  const [location] = useLocation();
  const { locale, ready } = useSiteLocale();
  const isPanel = location.startsWith("/admin");
  useEffect(() => {
    setBaseDocumentLang(isPanel || !ready ? null : locale);
  }, [isPanel, ready, locale]);
  return null;
}
