/**
 * BE-01 (P1): cabecera y pie mientras la identidad de la empresa NO está resuelta (consulta `public.getTheme` en
 * curso, fallida o sin datos). Estructura neutra: sin logotipo, nombre, enlaces ni datos de contacto de ninguna
 * empresa (ni de la instalación original). Solo un esqueleto de la misma altura para que la página no salte.
 * Cuando el tema llega, `PublicNav`/`PublicFooter` pintan la marca de la empresa real.
 */
export function PublicNavPending() {
  return (
    <header
      data-chrome-pending="header"
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-50 h-20 border-b border-border/40 bg-background"
    />
  );
}

export function PublicFooterPending() {
  return (
    <footer
      data-chrome-pending="footer"
      aria-hidden="true"
      className="min-h-40 border-t border-border/40 bg-muted"
    />
  );
}
