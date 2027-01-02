/**
 * Versiones de idioma de las páginas de la web (Web › Páginas y Elephant Studio), sobre la base de datos de la empresa
 * en curso. La versión principal sigue en `static_pages`/`page_blocks` (server/pageBuilderDb.ts); las demás, en
 * `page_translations` (server/i18nService.ts). Sin tablas nuevas.
 *
 * El historial de publicaciones de cada idioma se guarda en `page_blocks` con `pageSlug = "tv:<idPágina>:<idioma>"`
 * (los dos puntos no caben en una dirección: nunca coincide con una página ni se sirve en la web).
 */
import { and, desc, eq, inArray, notLike } from "drizzle-orm";
import { pageBlocks } from "../drizzle/schema";
import { getDb } from "./db";
import { getPageEditor, getPublishedBlocks, listPageVersions as listPrincipalVersions, listSitePages, rowToBlock, withPageLock, MAX_VERSIONS } from "./pageBuilderDb";
import { normalizeBlocks, readStoredBlocks, renderBlockTokens } from "./_core/pageBlocks";
import {
  I18nError, discardTranslationDraft, getI18nConfig, saveTranslationBlocks, translationToken, validatePageTranslation, type I18nRepo, type PageTranslationRow, type TranslationGuard,
} from "./i18nService";
import { sqlI18nRepo } from "./i18nSqlRepo";
import { contentHash, localizedPath, normalizeLocale, publicLocales, type I18nConfig } from "../shared/i18n";
import { needsReview, principalState, translationState, type VersionState } from "../shared/contentVersions";
import type { PageBlock } from "../shared/pageBlocks";
import type { SiteTokenData } from "./_core/templates/starterSite";

export interface ContentLanguage {
  locale: string;
  isDefault: boolean;
  /** `false`: idioma en preparación (sus versiones publicadas no se ven todavía en la web). */
  isPublic: boolean;
}

/** Idiomas configurados de la empresa, para el selector «Idioma del contenido». Uno solo = empresa monolingüe. */
export function contentLanguages(cfg: I18nConfig): ContentLanguage[] {
  const pub = new Set(publicLocales(cfg));
  const list = cfg.locales.length ? cfg.locales : [{ locale: cfg.defaultLocale, isDefault: true }];
  return list
    .map((l) => ({ locale: l.locale, isDefault: l.locale === cfg.defaultLocale, isPublic: pub.has(l.locale) }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

const publicPath = (cfg: I18nConfig, locale: string, slug: string, isHome: boolean) => localizedPath(isHome ? "/" : `/${slug}`, locale, cfg);

/** Bloques de referencia de la principal: lo publicado o, si aún no hay, lo que abre su editor. */
async function principalBlocks(slug: string): Promise<PageBlock[]> {
  return (await getPublishedBlocks(slug)) ?? (await getPageEditor(slug))?.blocks ?? [];
}

/** Huella de lo publicado en la principal, de todas las páginas de una vez (para la lista). */
async function publishedHashes(): Promise<Map<string, string>> {
  const d = await getDb();
  if (!d) return new Map();
  const rows = await d.select().from(pageBlocks).where(notLike(pageBlocks.pageSlug, "%:%")).orderBy(pageBlocks.sortOrder);
  const bySlug = new Map<string, unknown[]>();
  for (const r of rows) {
    if (!r.isVisible) continue;
    const list = bySlug.get(r.pageSlug) ?? [];
    list.push(rowToBlock({ ...(r.data as Record<string, unknown>), type: r.blockType }));
    bySlug.set(r.pageSlug, list);
  }
  const out = new Map<string, string>();
  bySlug.forEach((list, slug) => {
    const blocks = readStoredBlocks(list);
    if (blocks.length) out.set(slug, contentHash(blocks));
  });
  return out;
}

export interface PageVersionSummary {
  locale: string;
  state: VersionState;
  /** Título editorial en ese idioma (null: no hay versión). */
  title: string | null;
  /** Dirección que se está editando (con prefijo de idioma). */
  path: string | null;
  /** Dirección pública REAL: solo si hoy se ve en la web. */
  publicPath: string | null;
  review: boolean;
}

/** Una fila por página, con sus versiones vinculadas en cada idioma configurado. */
export async function pagesOverview() {
  const repo = sqlI18nRepo();
  const [cfg, pages] = await Promise.all([getI18nConfig(repo), listSitePages()]);
  const languages = contentLanguages(cfg);
  const extra = languages.filter((l) => !l.isDefault);
  const rows = extra.length ? await repo.listPageTranslations({}) : [];
  const hashes = rows.length ? await publishedHashes() : new Map<string, string>();
  const byKey = new Map(rows.map((r) => [`${r.pageId}:${r.locale}`, r]));
  return {
    defaultLocale: cfg.defaultLocale,
    languages,
    pages: pages.map((p) => {
      const versions: PageVersionSummary[] = languages.map((l) => {
        if (l.isDefault) {
          const path = publicPath(cfg, l.locale, p.slug, p.isHome);
          return { locale: l.locale, state: principalState(p), title: p.title, path, publicPath: p.isPublished ? path : null, review: false };
        }
        const t = byKey.get(`${p.id}:${l.locale}`) ?? null;
        const state = translationState(t);
        const visible = !!t && t.status === "validated" && !!t.publishedSlug && l.isPublic && p.isPublished;
        return {
          locale: l.locale,
          state,
          title: t?.title ?? null,
          path: t ? publicPath(cfg, l.locale, t.slug, p.isHome) : null,
          publicPath: visible ? publicPath(cfg, l.locale, t!.publishedSlug!, p.isHome) : null,
          review: needsReview(t, hashes.get(p.slug) ?? null),
        };
      });
      return { ...p, versions };
    }),
  };
}

async function pageAndRow(repo: I18nRepo, slug: string, rawLocale: string) {
  const page = await repo.principalPageBySlug(slug);
  if (!page) throw new I18nError("La página no existe.");
  const locale = normalizeLocale(rawLocale) ?? "";
  const row = await repo.pageTranslation(page.id, locale);
  return { page, locale, row };
}

/** Lo que abre Elephant Studio en un idioma adicional. `version: null` = todavía no hay versión (se ofrece crearla). */
export async function translationStudio(slug: string, rawLocale: string) {
  const repo = sqlI18nRepo();
  const cfg = await getI18nConfig(repo);
  const { page, locale, row } = await pageAndRow(repo, slug, rawLocale);
  const language = contentLanguages(cfg).find((l) => l.locale === locale && !l.isDefault);
  if (!language) throw new I18nError("Ese idioma no está dado de alta.");
  const principal = await principalBlocks(slug);
  const isHome = (await repo.principalHomeSlug()) === page.slug;
  /** Formularios de la principal: sus campos y reglas valen también para esta versión. */
  const sharedFormIds: string[] = [];
  const walkIds = (blocks: PageBlock[]) => blocks.forEach((b) => {
    if (b.type === "form") sharedFormIds.push(b.id);
    if (b.type === "section" || b.type === "modal") b.data.columns.forEach((c) => walkIds(c.blocks));
  });
  walkIds(principal);
  return {
    locale,
    isHome,
    languagePublic: language.isPublic,
    principalPublished: page.isPublished,
    principalTitle: page.title,
    sharedFormIds,
    version: row
      ? {
          title: row.title,
          slug: row.slug,
          metaTitle: row.metaTitle,
          metaDescription: row.metaDescription,
          ogImageUrl: row.ogImageUrl,
          blocks: row.draftBlocks ?? row.publishedBlocks ?? [],
          token: translationToken(row),
          state: translationState(row),
          hasPublished: !!row.publishedBlocks,
          review: needsReview(row, contentHash(principal)),
          path: publicPath(cfg, locale, row.slug, isHome),
          publicPath: row.status === "validated" && row.publishedSlug && language.isPublic && page.isPublished ? publicPath(cfg, locale, row.publishedSlug, isHome) : null,
          savedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
        }
      : null,
  };
}

// ─── Historial de publicaciones de cada idioma ────────────────────────────────

const historyKey = (pageId: number, locale: string) => `tv:${pageId}:${locale}`;

async function historyRows(pageId: number, locale: string) {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  return d.select().from(pageBlocks).where(eq(pageBlocks.pageSlug, historyKey(pageId, locale))).orderBy(desc(pageBlocks.sortOrder));
}

async function addHistory(pageId: number, locale: string, blocks: PageBlock[], author: string | null, note: string) {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  const rows = await historyRows(pageId, locale);
  await d.insert(pageBlocks).values({
    pageSlug: historyKey(pageId, locale), blockType: "version", sortOrder: (rows[0]?.sortOrder ?? 0) + 1, isVisible: false,
    data: { blocks, publishedAt: new Date().toISOString(), author, note } as never,
  });
  const old = rows.slice(MAX_VERSIONS - 1).map((r) => r.id);
  if (old.length) await d.delete(pageBlocks).where(inArray(pageBlocks.id, old));
}

export async function versionList(slug: string, locale?: string) {
  if (!locale) return listPrincipalVersions(slug);
  const repo = sqlI18nRepo();
  const { page, locale: l } = await pageAndRow(repo, slug, locale);
  const rows = await historyRows(page.id, l);
  return rows.map((r, i) => {
    const data = (r.data ?? {}) as { blocks?: unknown[]; publishedAt?: string; author?: string | null; note?: string };
    return {
      id: r.id, number: r.sortOrder, publishedAt: data.publishedAt ?? null, author: data.author ?? null,
      note: data.note ?? "Publicada", blockCount: Array.isArray(data.blocks) ? data.blocks.length : 0, isCurrent: i === 0,
    };
  });
}

async function historyBlocks(slug: string, locale: string, id: number): Promise<{ pageId: number; blocks: PageBlock[]; locale: string }> {
  const repo = sqlI18nRepo();
  const { page, locale: l } = await pageAndRow(repo, slug, locale);
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  const [row] = await d.select().from(pageBlocks).where(and(eq(pageBlocks.id, id), eq(pageBlocks.pageSlug, historyKey(page.id, l)))).limit(1);
  if (!row) throw new I18nError("Esa versión ya no existe.");
  return { pageId: page.id, locale: l, blocks: readStoredBlocks(((row.data ?? {}) as { blocks?: unknown }).blocks) };
}

export async function translationVersionPreview(slug: string, locale: string, id: number, tokens: SiteTokenData) {
  return { blocks: renderBlockTokens((await historyBlocks(slug, locale, id)).blocks, tokens) };
}

/**
 * Autoguardado de una versión de idioma: comprueba la versión y escribe bajo el mismo cerrojo que la principal, así que
 * dos sesiones no pueden pisarse en silencio.
 */
export async function saveTranslationDraft(slug: string, locale: string, blocks: unknown, guard?: TranslationGuard) {
  return withPageLock(slug, async () => {
    const repo = sqlI18nRepo();
    const { page } = await pageAndRow(repo, slug, locale);
    return saveTranslationBlocks(repo, page.id, locale, blocks, guard);
  });
}

/** Recupera una publicación anterior de ese idioma como borrador: la web no cambia hasta publicar. */
export async function restoreTranslationVersion(slug: string, locale: string, id: number, guard?: TranslationGuard) {
  const v = await historyBlocks(slug, locale, id);
  return saveTranslationDraft(slug, v.locale, v.blocks, guard);
}

// ─── Publicación ──────────────────────────────────────────────────────────────

/**
 * Publica la versión de UN idioma (la principal y los demás idiomas no se tocan). Si su dirección pública cambia, la
 * anterior redirige a la nueva con el sistema de redirecciones de siempre. `blocks`: lo que hay en el editor.
 */
export async function publishTranslation(slug: string, rawLocale: string, actor: { id?: number | null; name?: string | null }, blocks?: unknown, guard?: TranslationGuard) {
  const repo = sqlI18nRepo();
  const { page, locale, before, after } = await withPageLock(slug, async () => {
    const { page, locale, row } = await pageAndRow(repo, slug, rawLocale);
    if (blocks !== undefined) await saveTranslationBlocks(repo, page.id, locale, normalizeBlocks(blocks), guard);
    const before: PageTranslationRow | null = row;
    await validatePageTranslation(repo, page.id, locale, actor.name ?? null);
    const after = await repo.pageTranslation(page.id, locale);
    if (after?.publishedBlocks) await addHistory(page.id, locale, after.publishedBlocks, actor.name ?? null, "Publicada");
    return { page, locale, before, after };
  });
  if (!after?.publishedBlocks) return { success: true };
  const token = translationToken(after);
  const cfg = await getI18nConfig(repo);
  const home = await repo.principalHomeSlug();
  if (page.slug !== home && before?.publishedSlug && before.publishedSlug !== after.publishedSlug && publicLocales(cfg).includes(locale) && page.isPublished) {
    const { redirectOnRename } = await import("./redirectsDb");
    await redirectOnRename(publicPath(cfg, locale, before.publishedSlug, false), publicPath(cfg, locale, after.publishedSlug!, false), actor, { published: true });
  }
  return { success: true, token };
}

export async function discardTranslation(slug: string, rawLocale: string) {
  return withPageLock(slug, async () => {
    const repo = sqlI18nRepo();
    const { page, locale } = await pageAndRow(repo, slug, rawLocale);
    return discardTranslationDraft(repo, page.id, locale);
  });
}
