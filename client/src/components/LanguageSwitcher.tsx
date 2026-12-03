import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { localeAutonym, useSiteLocale } from "@/hooks/useSiteLocale";

/**
 * Consulta que se conserva al cambiar de idioma: `?opcion=<id>` en una ficha de producto y `?categoria=<slug>` en el
 * catálogo (el slug de la categoría es el mismo en todos los idiomas). Pura.
 */
export function switcherQuery(path: string, search: string): string {
  const p = path.split(/[?#]/)[0];
  if (/(^|\/)tienda\/[^/]+\/?$/.test(p)) {
    const v = new URLSearchParams(search).get("opcion");
    return v && /^[1-9]\d{0,9}$/.test(v) ? `?opcion=${v}` : "";
  }
  if (/(^|\/)tienda\/?$/.test(p)) {
    const c = new URLSearchParams(search).get("categoria");
    return c && /^[a-z0-9-]{1,64}$/i.test(c) ? `?categoria=${c}` : "";
  }
  return "";
}

/**
 * Selector de idioma de la cabecera (E-1). Solo se muestra si la empresa tiene al menos otro idioma validado Y la página
 * actual existe en él. Son enlaces reales (`<a href>`, `hreflang`, `lang`), accesibles por teclado, con el nombre del
 * idioma escrito en ese idioma (nada de banderas). Con un solo idioma, no pinta nada.
 */
export default function LanguageSwitcher({ className = "", inherit = false, short = false }: { className?: string; /** Hereda el color del contenedor (cabecera sobre la portada): el idioma actual se marca con subrayado, no con el color de marca */ inherit?: boolean; /** Solo el código («DE», «ES») para barras estrechas; el nombre completo se lee igual */ short?: boolean }) {
  const { multilingual, locale } = useSiteLocale();
  const [location] = useLocation();
  const q = trpc.public.getPageAlternates.useQuery({ path: location }, { enabled: multilingual, staleTime: 60_000, retry: false });
  const alternates = q.data?.alternates ?? [];
  if (!multilingual || alternates.length < 2) return null;
  // Ficha de producto: la opción elegida (`?opcion=`) se conserva al cambiar de idioma
  const keep = switcherQuery(location, typeof window === "undefined" ? "" : window.location.search);
  return (
    <nav aria-label="Idioma / Language" className={className}>
      <ul className={`flex items-center font-display ${short ? "gap-0 text-xs [&>li+li]:flex [&>li+li]:items-center [&>li+li]:before:content-['/'] [&>li+li]:before:opacity-50" : "gap-1 text-sm"}`}>
        {alternates.map((a) => {
          const current = a.hreflang === locale;
          return (
            <li key={a.hreflang}>
              <a
                href={a.href + keep}
                lang={a.hreflang}
                hrefLang={a.hreflang}
                aria-current={current ? "true" : undefined}
                aria-label={short ? localeAutonym(a.hreflang) : undefined}
                className={`${short ? "inline-flex h-11 min-w-8 items-center justify-center px-1" : "px-2 py-1"} rounded-md hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${inherit ? (current ? "font-semibold underline underline-offset-4 decoration-2" : "") : current ? "font-semibold text-primary" : "text-foreground"}`}
              >
                {short ? a.hreflang.slice(0, 2).toUpperCase() : localeAutonym(a.hreflang)}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
