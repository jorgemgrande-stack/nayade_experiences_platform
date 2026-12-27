/**
 * Piezas reales de la solicitud de presupuesto (ver `studioQuoteRequest.ts`) para la empresa en curso: bloque publicado, catálogo de
 * LA empresa (propio o concedido) y las del formulario a medida (CRM, constancias, correo, bóveda). Nada de esto se importa por el
 * navegador ni recibe la empresa como parámetro.
 */
import { getPublishedQuoteBlock } from "./pageBuilderDb";
import { MemoryIdempotencyStore, type QuoteRequestDeps } from "./studioQuoteRequest";
import { defaultSubmitDeps } from "./_core/studioFormsRuntime";
import { allowFormSubmit } from "./_core/studioForms";
import { peekTenantContext } from "./_core/tenant";
import { getOwnCatalogSource } from "./studioCatalogDb";
import { loadOwnQuoteCatalog } from "./dataSources/ownQuoteCatalog";
import { catalogFromRows } from "./dataSources/quoteCatalogRoute";
import { QuoteCatalogAuthority } from "./dataSources/quoteCatalogAuthority";
import { QuoteCatalogSource, QUOTE_SOURCE_KEY } from "./dataSources/quoteCatalogSource";
import { DataSourceRegistry } from "./dataSources/registry";
import { planPriceConnectionsProvider } from "./dataSources/installPlanPriceRoute";
import { parseQuoteCatalog, type QuoteCatalogView } from "../shared/studio/quoteCatalogView";

const idempotency = new MemoryIdempotencyStore();

/** Vista del catálogo a partir de la respuesta pública (la misma forma que sirve la ruta); null si no está disponible. */
export function viewOf(pub: Awaited<ReturnType<typeof loadOwnQuoteCatalog>>): QuoteCatalogView | null {
  if (pub.state !== "available") return null;
  const p = parseQuoteCatalog({ version: pub.version, items: pub.items, config: pub.config });
  return p.ok && !p.catalog.rejected.length ? p.catalog : null;
}

/** Catálogo concedido (Big Elephant) de ESTA empresa: exige la concesión vigente y el proveedor de conexiones; sin ellos, no disponible. */
async function loadGranted(tenantId: string): Promise<QuoteCatalogView | null> {
  const d = planPriceConnectionsProvider()?.();
  if (!d) return null;
  const registry = new DataSourceRegistry(d.grants).register(new QuoteCatalogSource(new QuoteCatalogAuthority(d.loadSite)));
  const ctx = { tenantId, draft: false };
  const [items, summary] = await Promise.all([registry.read(ctx, QUOTE_SOURCE_KEY, "items", { limit: 500 }), registry.read(ctx, QUOTE_SOURCE_KEY, "resumen")]);
  return viewOf(catalogFromRows(items, summary));
}

export async function defaultQuoteRequestDeps(): Promise<QuoteRequestDeps> {
  const tenantId = peekTenantContext()?.tenantId ?? "single";
  const { getForm: _g, allow: _a, ...submit } = await defaultSubmitDeps();
  return {
    tenantId,
    now: () => Date.now(),
    allow: (k) => allowFormSubmit(k),
    getBlock: getPublishedQuoteBlock,
    loadCatalog: async (source) => (source === "own" ? viewOf(await loadOwnQuoteCatalog(getOwnCatalogSource(), tenantId)) : loadGranted(tenantId)),
    submit,
    idempotency,
  };
}
