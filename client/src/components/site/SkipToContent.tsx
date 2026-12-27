/**
 * «Saltar al contenido» (accesibilidad básica, WCAG 2.4.1): el primer elemento enfocable de la web pública. Solo se ve al
 * recibir el foco con el teclado; al activarlo, el foco pasa al contenido principal sin recorrer la cabecera y su menú.
 * El texto sigue el idioma de la web (es, de, en).
 */
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { skipLinkLabel } from "@shared/studio/pageSeo";

export const MAIN_CONTENT_ID = "contenido-principal";

export default function SkipToContent() {
  const { locale } = useSiteLocale();
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      data-skip-link=""
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[10000] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:ring-2 focus:ring-primary"
      onClick={(e) => {
        const main = document.getElementById(MAIN_CONTENT_ID);
        if (!main) return;
        // El enrutador no gestiona anclas: se lleva el foco a mano y no se toca la dirección de la página
        e.preventDefault();
        main.focus({ preventScroll: true });
        main.scrollIntoView({ block: "start" });
      }}
    >
      {skipLinkLabel(locale)}
    </a>
  );
}
