/**
 * Cableado real de las colecciones de Studio: almacén de la empresa en curso, plantillas en `static_pages`/`page_blocks`,
 * redirecciones de la empresa y el adaptador de precios (catálogo propio).
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { peekTenantContext } from "./_core/tenant";
import { sanitizeRichHtml } from "./_core/htmlSanitize";
import { CollectionsService, NO_PRICE_ADAPTER, type Actor, type PriceAdapter, type PriceOption, type Ports } from "./studioCollectionsService";
import { TenantDbCollectionStore } from "./studioCollectionsStore";
import type { ResolvedPrice } from "../shared/studio/collections";

type Row = Record<string, any>;

/**
 * Adaptador por defecto del precio vinculado: lee el producto de la tienda de LA EMPRESA en curso (`experiences`, su propia BD)
 * por referencia `product:<id>`; el importe se calcula aquí, en el servidor, en cada servicio de la ficha (no se copia en la
 * ficha). Las referencias `plan:<clave>` quedan reservadas para el catálogo propio de planes (migración 0114): hasta que esté
 * integrado no resuelven nada y el bloque no muestra precio. Nunca hay fallback al catálogo de Big Elephant.
 */
export const experiencesPriceAdapter: PriceAdapter = {
  source: "catalog",
  async resolve(ref: string): Promise<ResolvedPrice | null> {
    const m = /^product:(\d{1,10})$/.exec(ref);
    if (!m) return null;
    const d = await getDb();
    if (!d) return null;
    const [r] = (await d.execute(sql`SELECT basePrice, currency, discountPercent FROM experiences WHERE id = ${Number(m[1])} AND isPublished = 1 AND isActive = 1 LIMIT 1`)) as unknown as [Row[]];
    const row = r?.[0];
    if (!row) return null;
    const base = Number(row.basePrice);
    const disc = row.discountPercent == null ? 0 : Number(row.discountPercent);
    if (!Number.isFinite(base) || base < 0) return null;
    const cents = Math.round(base * (1 - (Number.isFinite(disc) && disc > 0 && disc < 100 ? disc : 0) / 100) * 100);
    return { amountCents: cents, currency: String(row.currency || "EUR").slice(0, 3).toUpperCase() };
  },
  async options(): Promise<PriceOption[]> {
    const d = await getDb();
    if (!d) return [];
    const [r] = (await d.execute(sql`SELECT id, title, basePrice, currency, discountPercent FROM experiences WHERE isPublished = 1 AND isActive = 1 ORDER BY title ASC LIMIT 300`)) as unknown as [Row[]];
    const out: PriceOption[] = [];
    for (const row of r ?? []) {
      const ref = `product:${row.id}`;
      out.push({ ref, label: String(row.title), price: await this.resolve(ref) });
    }
    return out;
  },
};

export function defaultPorts(prices: PriceAdapter = experiencesPriceAdapter): Ports {
  return {
    sanitizeRich: (html) => sanitizeRichHtml(html),
    pages: {
      async ensureTemplate(slug, title, blocks) { return (await import("./pageBuilderDb")).ensureCollectionTemplate(slug, title, blocks); },
      async templateBlocks(slug, draft) { return (await import("./pageBuilderDb")).getCollectionTemplateBlocks(slug, draft); },
      async removeTemplate(slug) { return (await import("./pageBuilderDb")).removeCollectionTemplate(slug); },
      async resolveGlobals(blocks) { return (await (await import("./studioGlobalBlocksSqlRepo")).resolvePublicGlobals(blocks)) ?? blocks; },
    },
    redirects: {
      // El enlace antiguo sigue funcionando (301). `redirectOnRename` no rompe el guardado si falla.
      async rename(from, to, actor: Actor) { await (await import("./redirectsDb")).redirectOnRename(from, to, actor, { published: true }); },
      async create(from, to, actor: Actor) {
        const r = await import("./redirectsDb");
        try { await r.createRedirect({ fromPath: from, toPath: to, statusCode: 301 }, actor); } catch (e) { if (!(e instanceof r.RedirectError)) throw e; }
      },
    },
    prices,
    now: () => Date.now(),
    cacheScope: () => peekTenantContext()?.tenantId ?? "single",
  };
}

export const collectionsService = (): CollectionsService => new CollectionsService(new TenantDbCollectionStore(), defaultPorts());
export { NO_PRICE_ADAPTER };
