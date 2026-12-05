/**
 * Qué falta traducir en el recorrido de compra de un idioma, con la base de datos de la empresa en curso:
 *  - textos de la plataforma (checkout, confirmación, bono, recordatorio y enlaces de gestión);
 *  - fichas de los productos a la venta y sus opciones;
 *  - páginas legales propias que se aceptan al pagar.
 * Solo informa: sin textos de la plataforma, las compras en ese idioma salen en el principal.
 */
import { inArray, and, eq } from "drizzle-orm";
import { getDb } from "./db";
import { experiences, experienceVariants } from "../drizzle/schema";
import { getI18nConfig, type I18nRepo } from "./i18nService";
import { purchaseTextLocale } from "./operationLocale";
import type { CheckoutConfig } from "../shared/checkoutExtras";
import { normalizeLocale } from "../shared/i18n";

export interface ReadinessItem {
  area: "texts" | "products" | "options" | "policies";
  missing: string[];
}

export interface PurchaseReadiness {
  locale: string;
  ready: boolean;
  items: ReadinessItem[];
}

export interface ReadinessData {
  products: Array<{ id: number; title: string }>;
  variants: Array<{ id: number; name: string; productTitle: string }>;
  checkout: Pick<CheckoutConfig, "termsUrl" | "privacyUrl" | "cancellationUrl">;
}

export async function loadReadinessData(): Promise<ReadinessData> {
  const db = await getDb();
  const { getCheckoutConfig } = await import("./checkoutExtrasDb");
  const checkout = await getCheckoutConfig();
  if (!db) return { products: [], variants: [], checkout };
  const products = await db
    .select({ id: experiences.id, title: experiences.title })
    .from(experiences)
    .where(and(eq(experiences.isActive, true), eq(experiences.isPublished, true), eq(experiences.offerMode, "fixed")));
  const ids = products.map((p) => p.id);
  const rows = ids.length ? await db.select({ id: experienceVariants.id, name: experienceVariants.name, experienceId: experienceVariants.experienceId }).from(experienceVariants).where(inArray(experienceVariants.experienceId, ids)) : [];
  return { products, variants: rows.map((v) => ({ id: v.id, name: v.name, productTitle: products.find((p) => p.id === v.experienceId)?.title ?? "" })), checkout };
}

export async function purchaseReadiness(repo: I18nRepo, rawLocale: string, data: ReadinessData): Promise<PurchaseReadiness> {
  const locale = normalizeLocale(rawLocale) ?? rawLocale;
  const cfg = await getI18nConfig(repo);
  const items: ReadinessItem[] = [];
  if (!purchaseTextLocale(locale)) items.push({ area: "texts", missing: [locale] });
  if (locale !== cfg.defaultLocale) {
    const [products, variants] = await Promise.all([repo.listContentTranslations("product", locale, true), repo.listContentTranslations("variant", locale, true)]);
    const missingProducts = data.products.filter((p) => !products.find((t) => t.entityKey === String(p.id))?.fields.title).map((p) => p.title);
    const missingOptions = data.variants.filter((v) => !variants.find((t) => t.entityKey === String(v.id))?.fields.name).map((v) => `${v.productTitle} · ${v.name}`);
    const missingPages: string[] = [];
    for (const url of [data.checkout.termsUrl, data.checkout.privacyUrl, data.checkout.cancellationUrl]) {
      if (!url.startsWith("/")) continue;
      const slug = url.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
      const page = slug ? await repo.principalPageBySlug(slug) : null;
      if (!page) continue;
      const t = await repo.pageTranslation(page.id, locale);
      if (t?.status !== "validated") missingPages.push(page.title);
    }
    if (missingProducts.length) items.push({ area: "products", missing: missingProducts });
    if (missingOptions.length) items.push({ area: "options", missing: missingOptions });
    if (missingPages.length) items.push({ area: "policies", missing: missingPages });
  }
  return { locale, ready: items.length === 0, items };
}
