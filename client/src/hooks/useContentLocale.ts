/**
 * «Idioma del contenido» en Web y Elephant Studio: qué versión de la web se está editando. Es independiente del idioma
 * del panel (el de la interfaz). Se conserva al pasar entre Páginas, Studio y las secciones compatibles: en este
 * navegador y, si viene en la dirección (`?contenido=es`), manda la dirección.
 */
import { useCallback, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { publicLocales } from "@shared/i18n";

const KEY = "elephant-idioma-contenido";
const PARAM = "contenido";

export interface ContentLanguageOption {
  locale: string;
  isDefault: boolean;
  /** `false`: idioma en preparación (todavía no se ve en la web). */
  isPublic: boolean;
}

function initial(): string {
  if (typeof window === "undefined") return "";
  const fromUrl = new URLSearchParams(window.location.search).get(PARAM);
  if (fromUrl) {
    remember(fromUrl);
    return fromUrl;
  }
  try {
    return window.localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

function remember(locale: string) {
  try {
    window.localStorage.setItem(KEY, locale);
  } catch {
    /* sin almacenamiento: dura lo que la pantalla */
  }
}

export function useContentLocale() {
  const q = trpc.cms.i18nConfig.useQuery(undefined, { staleTime: 60_000, retry: false, refetchOnWindowFocus: false });
  const [wanted, setWanted] = useState(initial);
  const languages = useMemo<ContentLanguageOption[]>(() => {
    const cfg = q.data;
    if (!cfg) return [];
    const pub = new Set(publicLocales(cfg));
    const list = cfg.locales.length ? cfg.locales : [{ locale: cfg.defaultLocale }];
    return list
      .map((l) => ({ locale: l.locale, isDefault: l.locale === cfg.defaultLocale, isPublic: pub.has(l.locale) }))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  }, [q.data]);
  const defaultLocale = q.data?.defaultLocale ?? "es";
  // Un idioma que ya no está configurado (u otro de otra empresa) vuelve al principal
  const locale = languages.some((l) => l.locale === wanted) ? wanted : defaultLocale;

  const setLocale = useCallback((next: string) => {
    setWanted(next);
    remember(next);
    const url = new URL(window.location.href);
    if (url.searchParams.has(PARAM)) {
      url.searchParams.delete(PARAM);
      window.history.replaceState(window.history.state, "", url);
    }
  }, []);

  return {
    languages,
    locale,
    defaultLocale,
    /** Idioma adicional elegido, o null si se está editando la versión principal. */
    translation: locale === defaultLocale ? null : locale,
    multilingual: languages.length > 1,
    /** Los idiomas ya se conocen (o la consulta ha fallado y se trabaja como siempre, en la principal). */
    ready: !!q.data || q.isError,
    setLocale,
  };
}
