/**
 * Multidioma (épica E-1): aplica el SEO de un idioma al HTML ya preparado de la web de una empresa.
 *
 * `lang` de `<html>`, `canonical` y `og:url` del idioma servido, `og:locale`, las alternativas `hreflang` (con
 * `x-default`) y `noindex` cuando el idioma o la traducción no están validados o se sirve el fallback. Todos los
 * valores se escapan. Sin idiomas adicionales no se llama: el HTML queda como siempre.
 */
import { alternateLinksHtml, ogLocale, type Alternate } from "../../shared/i18n";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\$/g, "&#36;");

/**
 * Solo el idioma del documento (`<html lang>` y `og:locale`), para las rutas que se sirven «como siempre» (acceso, pago,
 * blog, «no encontrada»…) en la web de una empresa: nada de canónicas ni alternativas, que siguen siendo las de siempre.
 */
export function applyHtmlLang(html: string, htmlLang: string): string {
  const lang = esc(htmlLang);
  // `og:locale` solo si no coincide ya con el idioma (la plantilla trae «es_ES», que vale para «es»: nada cambia hoy)
  return html
    .replace(/<html lang="[^"]*"/, `<html lang="${lang}"`)
    .replace(/<meta property="og:locale" content="([^"]*)"/, (m, cur: string) => (cur.split("_")[0].toLowerCase() === htmlLang.toLowerCase() ? m : `<meta property="og:locale" content="${esc(ogLocale(htmlLang))}"`));
}

export function applyLocaleSeo(html: string, seo: { htmlLang: string; canonical: string; noindex: boolean; alternates: Alternate[] }): string {
  const canonical = esc(seo.canonical);
  let out = html
    .replace(/<html lang="[^"]*"/, `<html lang="${esc(seo.htmlLang)}"`)
    .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonical}" />`)
    .replace(/<meta property="og:url" content="[^"]*"/, `<meta property="og:url" content="${canonical}"`)
    .replace(/<meta property="og:locale" content="[^"]*"/, `<meta property="og:locale" content="${esc(ogLocale(seo.htmlLang))}"`);
  const alternates = alternateLinksHtml(seo.alternates);
  if (alternates) {
    out = out.replace(/(<link rel="canonical" href="[^"]*" \/>)/, `$1\n    ${alternates.replace(/\$/g, "$$$$")}`);
    const others = seo.alternates.filter((a) => a.hreflang !== "x-default" && a.hreflang !== seo.htmlLang).map((a) => `<meta property="og:locale:alternate" content="${esc(ogLocale(a.hreflang))}" />`);
    if (others.length) out = out.replace(/(<meta property="og:locale" content="[^"]*" \/>)/, `$1\n    ${others.join("\n    ")}`);
  }
  if (seo.noindex) {
    out = /<meta name="robots"/.test(out)
      ? out.replace(/<meta name="robots" content="[^"]*" \/>/, '<meta name="robots" content="noindex" />')
      : out.replace(/<meta charset="UTF-8" \/>/, '<meta charset="UTF-8" />\n    <meta name="robots" content="noindex" />');
  }
  return out;
}

/**
 * Una respuesta 404 no declara canonical, og:url ni alternates: apuntarían a una URL que no existe y los buscadores
 * podrían tratarla como la versión preferente de sí misma. (Lleva `noindex`, que se añade aparte.)
 */
export function withoutCanonical(html: string): string {
  return html
    .replace(/[ \t]*<link rel="canonical" href="[^"]*"\s*\/?>\r?\n?/g, "")
    .replace(/[ \t]*<link rel="alternate" hreflang="[^"]*" href="[^"]*"\s*\/?>\r?\n?/g, "")
    .replace(/[ \t]*<meta property="og:url" content="[^"]*"\s*\/?>\r?\n?/g, "");
}
