import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { readBuyerLocale } from "@/lib/buyerLocaleStore";
import { siteLocalePrefix } from "@shared/buyerFlowLocale";
import { teamPreviewLocale } from "@/lib/teamPreviewLocale";

/**
 * Idioma de la web pública de la empresa (E-1). Sin idiomas adicionales validados devuelve `multilingual = false` y
 * el idioma principal: todo se comporta como siempre. El idioma sale del prefijo de la URL (`/de/…`); sin prefijo es
 * el principal. En el recorrido de compra (/checkout, /reserva/*), sin prefijo, es el de la web en que estaba quien compra.
 */
export function useSiteLocale() {
  const [location] = useLocation();
  const q = trpc.public.getSiteLocales.useQuery(undefined, { staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false });
  const data = q.data;
  const multilingual = !!data?.multilingual;
  // Lienzo y vista previa del equipo: el idioma de la versión que se está editando, publicada o no
  const preview = teamPreviewLocale();
  const prefix = preview && preview !== (data?.defaultLocale ?? "es") ? preview : siteLocalePrefix(location, data, readBuyerLocale());
  const locale = prefix ?? data?.defaultLocale ?? "es";
  return {
    multilingual,
    locale,
    defaultLocale: data?.defaultLocale ?? "es",
    locales: data?.locales ?? ["es"],
    /** Idioma adicional de la URL actual, o undefined en el principal. */
    prefix,
    /** Ruta de la portada en el idioma actual. */
    home: prefix ? `/${prefix}` : "/",
    isLoading: q.isLoading,
    /** Los idiomas de la empresa ya se conocen (sin ellos, `locale` es solo el valor por defecto). */
    ready: !!data,
  };
}

/** Nombre de un idioma en su propio idioma (autónimo), para el selector. */
export function localeAutonym(code: string): string {
  try {
    const n = new Intl.DisplayNames([code], { type: "language" }).of(code);
    return n ? n.charAt(0).toLocaleUpperCase(code) + n.slice(1) : code;
  } catch {
    return code;
  }
}
