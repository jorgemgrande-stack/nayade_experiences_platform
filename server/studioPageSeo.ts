/**
 * SEO por página y del sitio en Elephant Studio (lectura, escritura y cálculo de lo que va en el HTML público).
 *
 * Sin migración: JSON en `system_settings` de la empresa en curso (ver `shared/studio/pageSeo.ts`). Cada empresa lee y
 * escribe SOLO el suyo (la base de datos es la del contexto validado de la petición, nunca un parámetro del cliente).
 */
import { eq } from "drizzle-orm";
import { configChangeLogs, staticPages, systemSettings } from "../drizzle/schema";
import { getSystemSetting, invalidateConfigCache } from "./config";
import { getDb } from "./db";
import { escapeHtml, safeUrl } from "./_core/tenantSeo";
import {
  breadcrumbsOn, buildCrumbs, parsePageSeoMap, parseSiteSeo, PAGE_SEO_SETTING, removePageSeo, renamePageSeo, sanitizePageSeoEntry, serializePageSeoMap,
  serializeSiteSeo, SITE_SEO_SETTING, withPageSeo, type Crumb, type CrumbPage, type PageSeoEntry, type PageSeoMap, type SiteSeo,
} from "../shared/studio/pageSeo";
import { buildStructuredData, structuredDataScript, type ProductLd } from "../shared/studio/structuredData";
import type { PageBlock } from "../shared/pageBlocks";

export async function readPageSeoMap(): Promise<PageSeoMap> {
  return parsePageSeoMap(await getSystemSetting(PAGE_SEO_SETTING, ""));
}
export async function readSiteSeo(): Promise<SiteSeo> {
  return parseSiteSeo(await getSystemSetting(SITE_SEO_SETTING, ""));
}

type Actor = { id?: number | null; name?: string | null };

async function writeSetting(key: string, value: string, label: string, by: Actor): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const [row] = await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, key)).limit(1);
  if (row) {
    if ((row.value ?? "") === value) return;
    await db.update(systemSettings).set({ value }).where(eq(systemSettings.key, key));
  } else {
    await db.insert(systemSettings).values({ key, value, valueType: "json", category: "seo", label, description: "Elephant Studio", isPublic: false, isSensitive: false });
  }
  await db.insert(configChangeLogs).values({ entityType: "system_setting", key, oldValue: row?.value ?? null, newValue: value, changedById: by.id ?? null, changedByName: by.name ?? "Admin" });
  invalidateConfigCache();
}

/** Guarda los ajustes de SEO de una página (vacíos = se borra su entrada). Devuelve lo guardado, ya saneado. */
export async function savePageSeo(slug: string, entry: PageSeoEntry, by: Actor): Promise<PageSeoEntry> {
  const map = withPageSeo(await readPageSeoMap(), slug, entry);
  await writeSetting(PAGE_SEO_SETTING, serializePageSeoMap(map), "SEO por página (Elephant Studio)", by);
  return map[slug] ?? {};
}

export async function saveSiteSeo(site: SiteSeo, by: Actor): Promise<SiteSeo> {
  const value = serializeSiteSeo(site);
  await writeSetting(SITE_SEO_SETTING, value, "SEO del sitio (Elephant Studio)", by);
  return parseSiteSeo(value);
}

/** La página cambió de dirección o se eliminó: sus ajustes la siguen (nunca interrumpe la operación principal). */
export async function followPageSeo(change: { rename?: { from: string; to: string }; remove?: string }, by: Actor = {}): Promise<void> {
  try {
    const map = await readPageSeoMap();
    const next = change.rename ? renamePageSeo(map, change.rename.from, change.rename.to) : change.remove ? removePageSeo(map, change.remove) : map;
    if (JSON.stringify(next) !== JSON.stringify(map)) await writeSetting(PAGE_SEO_SETTING, serializePageSeoMap(next), "SEO por página (Elephant Studio)", by);
  } catch {
    /* los ajustes de SEO nunca impiden renombrar o borrar una página */
  }
}

/** Páginas publicadas y cómo se nombran/enlazan en el idioma pedido (principal: título y dirección; adicional: la traducción validada). */
export async function publishedPageIndex(locale: string | null | undefined, defaultLocale: string | null | undefined): Promise<Map<string, CrumbPage & { isHome?: boolean }>> {
  const out = new Map<string, CrumbPage>();
  const db = await getDb();
  if (!db) return out;
  const rows = await db.select({ slug: staticPages.slug, title: staticPages.title }).from(staticPages).where(eq(staticPages.isPublished, true));
  for (const r of rows) out.set(r.slug, { title: r.title, urlSlug: r.slug });
  const l = (locale ?? "").toLowerCase();
  if (l && l !== (defaultLocale ?? "").toLowerCase()) {
    try {
      const { sql } = await import("drizzle-orm");
      const res = (await db.execute(sql`SELECT p.slug AS slug, t.title AS title, t.published_slug AS pslug, t.published_meta AS meta FROM page_translations t JOIN static_pages p ON p.id = t.page_id WHERE t.locale = ${l} AND t.status = 'validated'`)) as unknown as Array<Array<Record<string, unknown>>>;
      for (const r of res[0] ?? []) {
        const slug = String(r.slug);
        if (!out.has(slug)) continue;
        let title = String(r.title ?? "");
        try {
          const meta = typeof r.meta === "string" ? JSON.parse(r.meta) : r.meta;
          if (meta && typeof (meta as { title?: unknown }).title === "string") title = (meta as { title: string }).title;
        } catch {
          /* título de la traducción */
        }
        out.set(slug, { title: title || out.get(slug)!.title, urlSlug: typeof r.pslug === "string" && r.pslug ? r.pslug : slug });
      }
    } catch {
      /* sin traducciones legibles, las páginas se nombran en el idioma principal */
    }
  }
  return out;
}

export interface PageSeoRequest {
  /** `https://host` */
  origin: string;
  /** URL canónica (sin escapar) */
  url: string;
  slug: string | null;
  isHome: boolean;
  locale?: string | null;
  defaultLocale?: string | null;
  /** Prefijo de idioma de las rutas del idioma servido */
  prefix?: string;
  siteName: string;
  logoUrl?: string;
  pageTitle: string;
  description?: string;
  /** Imagen social de la empresa (ya validada) */
  siteImage?: string;
  /** Imagen social propia de la página traducida */
  translatedImage?: string;
  blocks?: readonly PageBlock[] | null;
  product?: ProductLd | null;
}

export interface PageSeoResult {
  noindex: boolean;
  ogImage?: string;
  imageAlt?: string;
  ldScript: string | null;
  crumbs: Crumb[] | null;
}

/**
 * Lo que la página aporta al HTML: noindex, imagen social propia, datos estructurados y migas. Ante cualquier fallo no
 * aporta nada (nunca rompe la página).
 */
export async function computePageSeo(r: PageSeoRequest, deps: { map?: PageSeoMap; site?: SiteSeo; pages?: Map<string, CrumbPage> } = {}): Promise<PageSeoResult> {
  try {
    const map = deps.map ?? (await readPageSeoMap());
    const site = deps.site ?? (await readSiteSeo());
    const entry = r.slug ? map[r.slug] : undefined;
    const needPages = !!r.slug && !r.isHome && breadcrumbsOn(entry, site);
    const pages = deps.pages ?? (needPages ? await publishedPageIndex(r.locale, r.defaultLocale) : new Map<string, CrumbPage>());
    const crumbs = r.slug ? buildCrumbs({ slug: r.slug, isHome: r.isHome, locale: r.locale, prefix: r.prefix, page: (s) => pages.get(s) ?? null, map, site }) : null;
    // Imagen social: la propia de la página (en su idioma, la de su traducción) y, si no, la de siempre (la de la empresa)
    const own = safeUrl(r.translatedImage ?? "") ?? safeUrl(entry?.ogImageUrl ? (entry.ogImageUrl.startsWith("/") ? `${r.origin}${entry.ogImageUrl}` : entry.ogImageUrl) : "");
    const image = own ?? r.siteImage;
    const ld = buildStructuredData({
      origin: r.origin, url: r.url, locale: r.locale, isHome: r.isHome, siteName: r.siteName, logoUrl: r.logoUrl, pageTitle: r.pageTitle, description: r.description,
      imageUrl: image, crumbs, blocks: r.blocks, product: r.product, seo: entry,
    });
    return {
      noindex: entry?.noindex === true,
      ogImage: own ? escapeHtml(own) : undefined,
      imageAlt: own ? escapeHtml(r.pageTitle) : undefined,
      ldScript: structuredDataScript(ld),
      crumbs,
    };
  } catch {
    return { noindex: false, ldScript: null, crumbs: null };
  }
}

export { sanitizePageSeoEntry };

/**
 * Product + Offer de una ficha de producto de precio fijo, con el precio de la propia ficha (la única fuente de verdad).
 * Solo si la ficha está publicada, a la venta con precio y con una moneda válida; si no, nada.
 */
export async function productLdForSlug(slug: string, origin: string, url: string): Promise<ProductLd | null> {
  try {
    const { getExperienceBySlug } = await import("./db");
    const { offerModeOf, showsPrice } = await import("../shared/offerMode");
    const e = await getExperienceBySlug(slug);
    if (!e || !e.isPublished || offerModeOf(e) !== "fixed" || !showsPrice(e)) return null;
    let price = Number(e.basePrice);
    const disc = Number(e.discountPercent ?? 0);
    if (disc > 0 && (!e.discountExpiresAt || new Date(e.discountExpiresAt).getTime() > Date.now())) price = Math.round(price * (1 - disc / 100) * 100) / 100;
    if (!Number.isFinite(price) || price <= 0) return null;
    const image = [e.coverImageUrl, e.image1].find((u): u is string => typeof u === "string" && !!u.trim());
    return {
      name: e.title,
      description: (e.shortDescription ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() || undefined,
      image: image ? (image.startsWith("/") ? `${origin}${image}` : image) : undefined,
      price,
      currency: String(e.currency || "EUR").toUpperCase(),
      url,
      available: e.isActive !== false,
    };
  } catch {
    return null;
  }
}

/**
 * Migas de la página pública que se está viendo (para la barra visible de la web). `slug` es el de la URL en ese idioma.
 * Sin migas (apagadas, portada o página que no existe) devuelve `crumbs: null` y la web no pinta nada.
 */
export async function crumbsForPublicPage(input: { slug: string; locale?: string | null }): Promise<{ crumbs: Crumb[] | null; ariaLabel: string }> {
  const { breadcrumbAriaLabel } = await import("../shared/studio/pageSeo");
  const none = { crumbs: null, ariaLabel: breadcrumbAriaLabel(input.locale) };
  try {
    const { HOME_SLUG } = await import("../shared/pageBlocks");
    const { getHomeSlug, resolvePublicSlug } = await import("./pageBuilderDb");
    let principal = input.slug;
    let locale = (input.locale ?? "").toLowerCase();
    let defaultLocale = "";
    let defaultPrefix = false;
    if (locale) {
      const [{ resolveTenantPageLocale }, { getI18nConfig }, { sqlI18nRepo }] = await Promise.all([import("./i18nPublic"), import("./i18nService"), import("./i18nSqlRepo")]);
      const cfg = await getI18nConfig(sqlI18nRepo());
      defaultLocale = cfg.defaultLocale;
      defaultPrefix = cfg.defaultPrefix;
      if (locale === defaultLocale.toLowerCase()) locale = "";
      else {
        const r = await resolveTenantPageLocale(input.slug, locale);
        if (r.kind === "notFound" || r.kind === "redirect") return none;
        principal = r.principalSlug;
      }
    }
    const home = await getHomeSlug();
    principal = await resolvePublicSlug(principal);
    const isHome = input.slug === HOME_SLUG || principal === home;
    const [map, site] = await Promise.all([readPageSeoMap(), readSiteSeo()]);
    if (isHome || !breadcrumbsOn(map[principal], site)) return { crumbs: null, ariaLabel: none.ariaLabel };
    const pages = await publishedPageIndex(locale || null, defaultLocale || null);
    if (!pages.has(principal)) return none;
    const crumbs = buildCrumbs({ slug: principal, isHome: false, locale: locale || defaultLocale || "es", prefix: locale ? `/${locale}` : defaultPrefix && defaultLocale ? `/${defaultLocale.toLowerCase()}` : "", page: (s) => pages.get(s) ?? null, map, site });
    return { crumbs, ariaLabel: breadcrumbAriaLabel(locale || defaultLocale || "es") };
  } catch {
    return none;
  }
}

/** Migas que viajan con la propia página pública (`getTenantPage`). Apagadas o ante cualquier fallo: nada. */
export async function crumbsForServedPage(input: { slug: string; locale?: string | null }, principalSlug: string): Promise<{ pageCrumbs?: { crumbs: Crumb[]; ariaLabel: string } }> {
  try {
    const [map, site] = await Promise.all([readPageSeoMap(), readSiteSeo()]);
    if (!breadcrumbsOn(map[principalSlug], site)) return {};
    const r = await crumbsForPublicPage(input);
    return r.crumbs ? { pageCrumbs: { crumbs: r.crumbs, ariaLabel: r.ariaLabel } } : {};
  } catch {
    return {};
  }
}

/** Migas para el lienzo y la vista previa: la página actual puede estar sin publicar y lleva su título de ahora. */
export async function crumbsForDraftPage(input: { slug: string; title: string; locale?: string | null }): Promise<{ crumbs: Crumb[] | null; ariaLabel: string; home?: boolean }> {
  const { breadcrumbAriaLabel } = await import("../shared/studio/pageSeo");
  const locale = (input.locale ?? "").trim().toLowerCase();
  const none = { crumbs: null, ariaLabel: breadcrumbAriaLabel(locale) };
  try {
    const { getHomeSlug } = await import("./pageBuilderDb");
    const { HOME_SLUG } = await import("../shared/pageBlocks");
    if (input.slug === HOME_SLUG || input.slug === (await getHomeSlug())) return { ...none, home: true };
    const [map, site] = await Promise.all([readPageSeoMap(), readSiteSeo()]);
    if (!breadcrumbsOn(map[input.slug], site)) return none;
    let defaultLocale = "";
    try {
      const [{ getI18nConfig }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
      defaultLocale = (await getI18nConfig(sqlI18nRepo())).defaultLocale;
    } catch {
      /* web en un solo idioma */
    }
    const pages = await publishedPageIndex(locale || null, defaultLocale || null);
    pages.set(input.slug, { title: input.title, urlSlug: pages.get(input.slug)?.urlSlug ?? input.slug });
    const crumbs = buildCrumbs({ slug: input.slug, isHome: false, locale: locale || defaultLocale || "es", prefix: locale ? `/${locale}` : "", page: (s) => pages.get(s) ?? null, map, site });
    return { crumbs, ariaLabel: breadcrumbAriaLabel(locale || defaultLocale || "es") };
  } catch {
    return none;
  }
}
