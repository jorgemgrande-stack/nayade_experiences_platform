/**
 * SEO propio de una página pública aplicado al HTML ya preparado (Elephant Studio › Ajustes de la página).
 *
 * Solo toca lo que la persona ha configurado: sin ajustes de página, el HTML queda EXACTAMENTE como estaba (regresión
 * protegida en `server/studioSeoPagina.test.ts`). Todo valor llega ya escapado para HTML.
 */

const NOINDEX = '<meta name="robots" content="noindex" />';

export interface PageSeoHtml {
  /** `noindex` propio de la página */
  noindex?: boolean;
  /** Imagen para compartir de la página, ya escapada; sustituye a la de la empresa en og:image y twitter:image */
  ogImage?: string;
  /** Texto alternativo de la imagen social (el título de la página), ya escapado */
  imageAlt?: string;
  /** Bloque `<script type="application/ld+json">` completo */
  ldScript?: string | null;
}

export function applyPageSeoHtml(html: string, o: PageSeoHtml): string {
  let out = html;
  if (o.ogImage) {
    out = out
      .replace(/<meta property="og:image" content="[^"]*"/, () => `<meta property="og:image" content="${o.ogImage}"`)
      .replace(/<meta name="twitter:image" content="[^"]*"/, () => `<meta name="twitter:image" content="${o.ogImage}"`);
  }
  // og:image:alt solo si hay imagen social y la plantilla aún no lo lleva
  if (o.imageAlt && !/<meta property="og:image:alt"/.test(out) && /<meta property="og:image" content="[^"]+"/.test(out)) {
    out = out.replace(/(<meta property="og:image" content="[^"]*" \/>)/, (m) => `${m}\n    <meta property="og:image:alt" content="${o.imageAlt}" />\n    <meta name="twitter:image:alt" content="${o.imageAlt}" />`);
  }
  if (o.noindex) {
    out = /<meta name="robots"/.test(out)
      ? out.replace(/<meta name="robots" content="[^"]*" \/>/, NOINDEX)
      : out.replace(/<meta charset="UTF-8" \/>/, () => `<meta charset="UTF-8" />\n    ${NOINDEX}`);
  }
  if (o.ldScript) out = out.replace(/<\/head>/, () => `${o.ldScript}</head>`);
  return out;
}
