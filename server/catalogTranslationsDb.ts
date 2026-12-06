/**
 * Catálogo multilingüe en el panel: estado de traducción de cada ficha en UN idioma (para los listados y el filtro de
 * pendientes) y editor «Idiomas» de los lugares de servicio y los packs.
 *
 * Solo lectura. Guardar, validar y retirar siguen yendo por los procedimientos genéricos (`cms.saveContentTranslation`,
 * `cms.validateContentTranslation`, `cms.unvalidateContentTranslation`), que validan campos, longitudes e idioma.
 * Cada entidad conserva su registro comercial: aquí solo se leen los textos públicos y sus traducciones. Precios,
 * plazas, fechas, inventario y reglas de compra no se tocan.
 */
import { asc, eq } from "drizzle-orm";
import { categories, experienceVariants, experiences, legoPacks, locations } from "../drizzle/schema";
import { getDb } from "./db";
import { getI18nConfig, type ContentEntityType, type ContentTranslationRow, type I18nRepo } from "./i18nService";
import { translationState, type TranslationState } from "../shared/translationEditor";
import { normalizeLocale, type TranslationStatus } from "../shared/i18n";

export type CatalogKind = "product" | "category" | "location" | "pack";

export interface CatalogOverviewRow {
  id: number;
  /** Nombre en el idioma elegido si ya hay traducción (borrador o publicada); si no, el del idioma principal. */
  name: string;
  /** Nombre en el idioma principal. */
  principalName: string;
  state: TranslationState;
  /** Opciones y convocatorias de un producto que aún no están publicadas en este idioma. */
  pendingChildren: number;
  /** La ficha o alguno de sus elementos necesita trabajo en este idioma. */
  pending: boolean;
}

export interface CatalogOverview {
  multilingual: boolean;
  defaultLocale: string;
  /** Idioma consultado (idioma adicional); null si no es un idioma adicional de esta empresa. */
  locale: string | null;
  /** Estado del idioma en la web (validado = ya visible). */
  localeStatus: TranslationStatus | null;
  rows: CatalogOverviewRow[];
  counts: { total: number; untranslated: number; draft: number; validated: number; changes: number; pending: number };
}

const NAME_FIELD: Record<CatalogKind, string> = { product: "title", category: "name", location: "name", pack: "title" };

const byKey = (rows: ContentTranslationRow[]) => new Map(rows.map((r) => [r.entityKey, r]));

async function principalRows(kind: CatalogKind): Promise<Array<{ id: number; name: string }>> {
  const d = await getDb();
  if (!d) return [];
  switch (kind) {
    case "product":
      return (await d.select({ id: experiences.id, name: experiences.title }).from(experiences).orderBy(asc(experiences.sortOrder), asc(experiences.id))).map((r) => ({ id: r.id, name: r.name }));
    case "category":
      return (await d.select({ id: categories.id, name: categories.name }).from(categories).orderBy(asc(categories.sortOrder), asc(categories.id))).map((r) => ({ id: r.id, name: r.name }));
    case "location":
      return (await d.select({ id: locations.id, name: locations.name }).from(locations).orderBy(asc(locations.sortOrder), asc(locations.id))).map((r) => ({ id: r.id, name: r.name }));
    case "pack":
      return (await d.select({ id: legoPacks.id, name: legoPacks.title }).from(legoPacks).orderBy(asc(legoPacks.sortOrder), asc(legoPacks.id))).map((r) => ({ id: r.id, name: r.name }));
  }
}

/** Opciones y convocatorias vivas (no canceladas) por producto, para saber cuántas faltan por publicar en el idioma. */
async function childrenOfProducts(): Promise<{ variants: Map<number, number[]>; editions: Map<number, number[]> }> {
  const variants = new Map<number, number[]>();
  const editions = new Map<number, number[]>();
  const d = await getDb();
  if (!d) return { variants, editions };
  for (const v of await d.select({ id: experienceVariants.id, experienceId: experienceVariants.experienceId }).from(experienceVariants)) {
    const list = variants.get(v.experienceId) ?? [];
    list.push(v.id);
    variants.set(v.experienceId, list);
  }
  const { sql } = await import("drizzle-orm");
  const res = (await d.execute(sql`SELECT id, experience_id FROM product_editions WHERE status <> 'cancelled'`).catch(() => [[]])) as unknown as [Array<{ id: number; experience_id: number }>];
  for (const e of res[0] ?? []) {
    const list = editions.get(Number(e.experience_id)) ?? [];
    list.push(Number(e.id));
    editions.set(Number(e.experience_id), list);
  }
  return { variants, editions };
}

export async function getCatalogTranslationOverview(repo: I18nRepo, kind: CatalogKind, rawLocale: string): Promise<CatalogOverview> {
  const cfg = await getI18nConfig(repo);
  const wanted = normalizeLocale(rawLocale);
  const extra = cfg.locales.find((l) => !l.isDefault && l.locale !== cfg.defaultLocale && l.locale === wanted) ?? null;
  const base: CatalogOverview = {
    multilingual: cfg.locales.filter((l) => !l.isDefault && l.locale !== cfg.defaultLocale).length > 0,
    defaultLocale: cfg.defaultLocale,
    locale: extra?.locale ?? null,
    localeStatus: extra?.status ?? null,
    rows: [],
    counts: { total: 0, untranslated: 0, draft: 0, validated: 0, changes: 0, pending: 0 },
  };
  if (!extra) return base;

  const [principal, own] = await Promise.all([principalRows(kind), repo.listContentTranslations(kind as ContentEntityType, extra.locale, false)]);
  const mine = byKey(own);
  let children: Awaited<ReturnType<typeof childrenOfProducts>> | null = null;
  let variantRows = new Map<string, ContentTranslationRow>();
  let editionRows = new Map<string, ContentTranslationRow>();
  if (kind === "product") {
    children = await childrenOfProducts();
    variantRows = byKey(await repo.listContentTranslations("variant", extra.locale, false));
    editionRows = byKey(await repo.listContentTranslations("edition", extra.locale, false));
  }
  const notPublished = (m: Map<string, ContentTranslationRow>, ids: number[]) => ids.filter((i) => translationState(m.get(String(i))) !== "validated").length;

  for (const p of principal) {
    const row = mine.get(String(p.id)) ?? null;
    const state = translationState(row);
    const translated = row?.fields[NAME_FIELD[kind]]?.trim();
    const pendingChildren = children ? notPublished(variantRows, children.variants.get(p.id) ?? []) + notPublished(editionRows, children.editions.get(p.id) ?? []) : 0;
    base.rows.push({ id: p.id, name: translated || p.name, principalName: p.name, state, pendingChildren, pending: state !== "validated" || pendingChildren > 0 });
  }
  base.counts.total = base.rows.length;
  for (const r of base.rows) {
    base.counts[r.state]++;
    if (r.pending) base.counts.pending++;
  }
  return base;
}

// ─── Editor «Idiomas» de lugares de servicio y packs ──────────────────────────

type StoredRow = { fields: Record<string, string>; slug: string | null; status: TranslationStatus; validatedAt: Date | null; validatedBy: string | null; publishedFields?: Record<string, string> | null; publishedSlug?: string | null } | null;

export interface SimpleTranslationEditor {
  multilingual: boolean;
  defaultLocale: string;
  locales: { locale: string; status: TranslationStatus }[];
  principal: { id: number; slug: string; fields: Record<string, string> } | null;
  translations: Record<string, StoredRow>;
}

export async function getSimpleTranslationEditor(repo: I18nRepo, kind: "location" | "pack", id: number): Promise<SimpleTranslationEditor> {
  const cfg = await getI18nConfig(repo);
  const locales = cfg.locales.filter((l) => !l.isDefault && l.locale !== cfg.defaultLocale).map((l) => ({ locale: l.locale, status: l.status }));
  const d = await getDb();
  let principal: SimpleTranslationEditor["principal"] = null;
  if (d) {
    if (kind === "location") {
      const [r] = await d.select({ id: locations.id, slug: locations.slug, name: locations.name, description: locations.description }).from(locations).where(eq(locations.id, id)).limit(1);
      if (r) principal = { id: r.id, slug: r.slug, fields: { name: r.name ?? "", description: r.description ?? "" } };
    } else {
      const [r] = await d
        .select({ id: legoPacks.id, slug: legoPacks.slug, title: legoPacks.title, subtitle: legoPacks.subtitle, shortDescription: legoPacks.shortDescription, description: legoPacks.description, badge: legoPacks.badge, priceLabel: legoPacks.priceLabel, targetAudience: legoPacks.targetAudience, metaTitle: legoPacks.metaTitle, metaDescription: legoPacks.metaDescription })
        .from(legoPacks)
        .where(eq(legoPacks.id, id))
        .limit(1);
      if (r) {
        const { id: rid, slug, ...rest } = r;
        principal = { id: rid, slug, fields: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? ""])) as Record<string, string> };
      }
    }
  }
  const translations: SimpleTranslationEditor["translations"] = {};
  if (principal) {
    for (const l of locales) {
      const row = await repo.contentTranslation(kind, String(principal.id), l.locale);
      translations[l.locale] = row ? { fields: row.fields, slug: row.slug, status: row.status, validatedAt: row.validatedAt, validatedBy: row.validatedBy, publishedFields: row.publishedFields ?? null, publishedSlug: row.publishedSlug ?? null } : null;
    }
  }
  return { multilingual: locales.length > 0, defaultLocale: cfg.defaultLocale, locales, principal, translations };
}
