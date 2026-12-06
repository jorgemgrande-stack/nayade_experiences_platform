/**
 * «Idioma del contenido» en los listados del catálogo (productos, categorías, lugares y packs). Reutiliza el idioma que
 * ya se eligió en Páginas y Studio (`useContentLocale`) y lo mantiene al navegar. Con un idioma adicional elegido, trae
 * el estado de traducción de cada ficha (sin traducir, borrador o publicada) y el nombre en ese idioma.
 *
 * Solo cambia lo que se muestra y qué ficha de traducción se abre: precios, plazas, fechas, inventario y reglas de
 * compra son compartidos y no dependen del idioma.
 */
import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useContentLocale } from "@/hooks/useContentLocale";
import type { TranslationState } from "@shared/translationEditor";

export type CatalogKind = "product" | "category" | "location" | "pack";

export function useCatalogLanguage(kind: CatalogKind) {
  const content = useContentLocale();
  const wanted = content.translation;
  const q = trpc.cms.catalogTranslationOverview.useQuery({ kind, locale: wanted ?? "" }, { enabled: !!wanted, staleTime: 10_000, retry: false });
  const overview = q.data && q.data.locale === wanted ? q.data : null;
  // Idioma adicional realmente activo (existe en esta empresa); si no, el listado se comporta como siempre
  const locale = overview ? overview.locale : null;
  const rows = useMemo(() => new Map((overview?.rows ?? []).map((r) => [r.id, r])), [overview]);
  const [pendingOnly, setPendingOnly] = useState(false);

  return {
    content,
    /** Idioma adicional elegido (o null: se trabaja en el idioma principal). */
    locale,
    /** Hay idiomas adicionales entre los que elegir. */
    available: content.multilingual,
    overview,
    isLoading: !!wanted && q.isLoading,
    error: wanted && q.isError ? q.error.message : null,
    refresh: () => { void q.refetch(); },
    stateOf: (id: number): TranslationState | null => (locale ? rows.get(id)?.state ?? "untranslated" : null),
    /** Nombre en el idioma elegido si existe (borrador o publicado); si no, el principal. */
    nameOf: (id: number, principalName: string): string => (locale ? rows.get(id)?.name || principalName : principalName),
    pendingChildrenOf: (id: number): number => (locale ? rows.get(id)?.pendingChildren ?? 0 : 0),
    isPending: (id: number): boolean => (locale ? rows.get(id)?.pending ?? true : false),
    pendingOnly: !!locale && pendingOnly,
    setPendingOnly,
  };
}

export type CatalogLanguage = ReturnType<typeof useCatalogLanguage>;
