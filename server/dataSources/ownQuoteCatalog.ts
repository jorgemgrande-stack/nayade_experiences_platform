/**
 * Lectura del catálogo PROPIO de una empresa para el cotizador. Lee con la fuente `catalogo-propio` y el contexto de LA empresa
 * (el lector rechaza cualquier otra) y lo proyecta con `projectOwnQuoteCatalog`. Sin catálogo propio: no disponible, nunca el de otra empresa.
 * Quien llama debe estar dentro del contexto de esa empresa (`runWithTenant`, o la petición ya resuelta por el servidor).
 */
import type { DataSource } from "./model";
import { projectOwnQuoteCatalog } from "./ownQuoteProjection";
import type { PublicQuoteCatalog } from "./quoteCatalogRoute";

export async function loadOwnQuoteCatalog(source: Pick<DataSource, "version" | "list">, tenantId: string): Promise<PublicQuoteCatalog> {
  const ctx = { tenantId, draft: false };
  try {
    const [version, plans, tariffs, products] = await Promise.all([
      source.version(ctx), source.list(ctx, "planes", { limit: 500 }), source.list(ctx, "tarifas", { limit: 500 }), source.list(ctx, "productos", { limit: 500 }),
    ]);
    const view = projectOwnQuoteCatalog({ version, plans, tariffs, products });
    return view ? { state: "available", version: view.version, items: view.items, config: view.config } : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}
