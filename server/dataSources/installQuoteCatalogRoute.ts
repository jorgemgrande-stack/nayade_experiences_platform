/**
 * CAP-09 — montaje de `GET /api/public/quote-catalog` en el servidor del Core. DESACTIVADO POR DEFECTO: solo se monta con
 * `QUOTE_CATALOG_ROUTE=on`, en modo multi (donde corre el resolvedor canónico de empresa) y con el proveedor de conexiones de solo
 * lectura que ya usa la Ruta F (el mismo; no se crean conexiones nuevas). Si falta algo no monta nada y lo deja dicho en el registro
 * (sin valores). Va DESPUÉS de `installTenantResolution`. La empresa sale solo del Host resuelto (`canonicalTenantOf`).
 */
import type { Express } from "express";
import { isMultiTenant } from "../_core/tenant";
import { planPriceConnectionsProvider, type PlanPriceRouteDeps } from "./installPlanPriceRoute";
import { QuoteCatalogAuthority } from "./quoteCatalogAuthority";
import { QuoteCatalogSource } from "./quoteCatalogSource";
import { DataSourceRegistry } from "./registry";
import { getOwnCatalogSource } from "../studioCatalogDb";
import { mountQuoteCatalogRoute } from "./quoteCatalogRoute";
import { canonicalTenantOf } from "./planPriceTenant";

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ ctx: "QuoteCatalogRoute", event, ...extra }));

/** Devuelve true solo si la ruta quedó montada. `deps` solo lo usan las pruebas. */
export function installQuoteCatalogRoute(app: Pick<Express, "get">, env: NodeJS.ProcessEnv = process.env, deps?: PlanPriceRouteDeps): boolean {
  if (env.QUOTE_CATALOG_ROUTE !== "on") return false; // por defecto: nada, ni registro
  if (!isMultiTenant()) { log("not_mounted", { reason: "tenant_mode_not_multi" }); return false; }
  const d = deps ?? planPriceConnectionsProvider()?.();
  if (!d) { log("not_mounted", { reason: "missing_connections_provider" }); return false; }
  const registry = new DataSourceRegistry(d.grants).register(new QuoteCatalogSource(new QuoteCatalogAuthority(d.loadSite)));
  const mounted = mountQuoteCatalogRoute(app, { enabled: true, registry, tenantOf: canonicalTenantOf, own: getOwnCatalogSource() });
  log(mounted ? "mounted" : "not_mounted");
  return mounted;
}
