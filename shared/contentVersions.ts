/**
 * Estado editorial de cada versión de idioma de un contenido de la web (Páginas y Elephant Studio). Reglas puras que
 * comparten el servidor y el panel.
 *
 *   - `missing`  Sin traducir: no existe versión en ese idioma.
 *   - `draft`    Borrador: existe, pero no está publicada (nunca publicada, o retirada).
 *   - `published` Publicada: lo publicado coincide con lo que se está editando.
 *   - `changes`  Cambios sin publicar: la web sigue mostrando la publicación anterior.
 *
 * «Revisar traducción» es una marca aparte: la versión principal ha cambiado desde que se creó o se dio por revisada.
 */
import { contentHash } from "./i18n";

export type VersionState = "missing" | "draft" | "published" | "changes";

export interface TranslationLike {
  status: "draft" | "validated";
  slug: string;
  title: string;
  metaTitle: string | null;
  metaDescription: string | null;
  ogImageUrl: string | null;
  draftBlocks: unknown[] | null;
  publishedSlug: string | null;
  publishedMeta: { title: string; metaTitle: string | null; metaDescription: string | null; ogImageUrl: string | null } | null;
  publishedBlocks: unknown[] | null;
  baseHash: string | null;
}

const metaOf = (m: { title: string; metaTitle: string | null; metaDescription: string | null; ogImageUrl: string | null }) => [m.title, m.metaTitle ?? null, m.metaDescription ?? null, m.ogImageUrl ?? null];

/** Hay algo guardado que la web todavía no muestra (bloques, dirección o textos para buscadores). */
export function translationHasChanges(t: TranslationLike): boolean {
  if (t.draftBlocks && contentHash(t.draftBlocks) !== contentHash(t.publishedBlocks)) return true;
  if (t.publishedSlug && t.slug !== t.publishedSlug) return true;
  return !!t.publishedMeta && contentHash(metaOf(t)) !== contentHash(metaOf(t.publishedMeta));
}

export function translationState(t: TranslationLike | null | undefined): VersionState {
  if (!t) return "missing";
  if (t.status !== "validated") return "draft";
  return translationHasChanges(t) ? "changes" : "published";
}

export function principalState(page: { isPublished: boolean; hasDraft: boolean }): VersionState {
  if (!page.isPublished) return "draft";
  return page.hasDraft ? "changes" : "published";
}

/** La principal ha cambiado desde la última vez que esta versión se creó o se marcó como revisada. */
export function needsReview(t: Pick<TranslationLike, "baseHash"> | null | undefined, principalHash: string | null): boolean {
  return !!t?.baseHash && !!principalHash && t.baseHash !== principalHash;
}

export const VERSION_STATE_LABEL: Record<VersionState, string> = {
  missing: "Sin traducir",
  draft: "Borrador",
  published: "Publicada",
  changes: "Cambios sin publicar",
};
