/**
 * CAP-09 — `GET /api/public/quote-catalog`: la proyección pública de solo lectura del catálogo para el cotizador de la web de una empresa.
 * Inerte por defecto (`mountQuoteCatalogRoute` no monta nada sin configuración explícita). Express, fuera de tRPC: no toca el `authGuard`.
 *  - La empresa sale del Host resuelto (`tenantOf`), nunca de un parámetro, cabecera o cuerpo; esta ruta ni lee la query.
 *  - La concesión se comprueba en CADA solicitud (la revocación es inmediata). Sin concesión, revocada, fuente caída, lectura truncada
 *    por un máximo, versiones mezcladas o dato raro: `{ state: "unavailable" }`, nunca un catálogo parcial.
 *  - `Cache-Control: no-store`. Solo sale lo que `parseQuoteCatalog` reconstruye (campos públicos y tipados).
 */
import type { Express, Request, Response } from "express";
import type { DataSourceRegistry } from "./registry";
import { QUOTE_SOURCE_KEY } from "../../shared/studio/quoteCatalogView";
import { parseQuoteCatalog, type QuoteCatalogConfig, type QuoteItemView } from "../../shared/studio/quoteCatalogView";
import type { OwnCatalogSource } from "./ownCatalogSource";
import { loadOwnQuoteCatalog } from "./ownQuoteCatalog";
import { runWithTenant } from "../_core/tenant";

export const QUOTE_CATALOG_PATH = "/api/public/quote-catalog";
/** `config` solo viaja con un catálogo propio (métricas y familias del catálogo); el concedido de serie no lo lleva. */
export type PublicQuoteCatalog = { state: "available"; version: string; items: QuoteItemView[]; config?: QuoteCatalogConfig } | { state: "unavailable" };
const UNAVAILABLE: PublicQuoteCatalog = { state: "unavailable" };
const MAX_ROWS = 500;

export function catalogFromRows(items: ReadonlyArray<Record<string, unknown>>, summary: ReadonlyArray<Record<string, unknown>>): PublicQuoteCatalog {
  if (summary.length !== 1) return UNAVAILABLE;
  const { catalogVersion: version, itemCount } = summary[0];
  if (typeof version !== "string" || !version || typeof itemCount !== "number" || items.length !== itemCount) return UNAVAILABLE;
  if (items.some((r) => r.catalogVersion !== version)) return UNAVAILABLE;
  const parsed = parseQuoteCatalog({ version, items });
  // Un producto descartado = catálogo incompleto (p. ej. una concesión que recorta campos): no se sirve a medias
  if (!parsed.ok || parsed.catalog.rejected.length || parsed.catalog.items.length !== itemCount) return UNAVAILABLE;
  return { state: "available", version, items: parsed.catalog.items };
}

export interface QuoteCatalogRouteConfig {
  enabled: boolean;
  registry: DataSourceRegistry;
  tenantOf: (req: Request) => string | null | undefined;
  /** Catálogo PROPIO de la empresa (`?source=own`): sin él, esa elección es «no disponible». */
  own?: Pick<OwnCatalogSource, "version" | "list">;
}

export function quoteCatalogHandler(cfg: Pick<QuoteCatalogRouteConfig, "registry" | "tenantOf" | "own">) {
  return async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const tenantId = cfg.tenantOf(req);
      if (!tenantId) return res.json(UNAVAILABLE);
      // Única lectura de la query: elegir entre las dos fuentes AUTORIZADAS para esta empresa; nunca hay paso de una a otra
      if (req.query.source === "own") {
        if (!cfg.own) return res.json(UNAVAILABLE);
        const own = cfg.own;
        return res.json(await runWithTenant(tenantId, () => loadOwnQuoteCatalog(own, tenantId)));
      }
      const ctx = { tenantId, draft: false };
      const [items, summary] = await Promise.all([
        cfg.registry.read(ctx, QUOTE_SOURCE_KEY, "items", { limit: MAX_ROWS }),
        cfg.registry.read(ctx, QUOTE_SOURCE_KEY, "resumen"),
      ]);
      return res.json(catalogFromRows(items, summary));
    } catch {
      return res.json(UNAVAILABLE);
    }
  };
}

/** Devuelve true solo si montó la ruta. */
export function mountQuoteCatalogRoute(app: Pick<Express, "get">, cfg?: QuoteCatalogRouteConfig | null): boolean {
  if (!cfg || cfg.enabled !== true) return false;
  app.get(QUOTE_CATALOG_PATH, quoteCatalogHandler(cfg));
  return true;
}
