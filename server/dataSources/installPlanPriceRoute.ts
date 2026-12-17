/**
 * Ruta F — montaje en el servidor del Core. DESACTIVADA POR DEFECTO: solo se monta con `PLAN_PRICE_ROUTE=on`, en modo multi
 * (donde corre el resolvedor canónico de empresa) y con un proveedor de conexiones de solo lectura registrado. Si falta algo, no monta
 * nada y lo deja dicho en el registro (sin valores). No cambia ninguna protección compartida: va DESPUÉS de `installTenantResolution`.
 *
 *  - Empresa: `canonicalTenantOf` (Host resuelto por el registro; web pública servible). Nunca cabeceras ni parámetros.
 *  - Concesiones: se consultan en cada solicitud (`DataSourceRegistry.read`), así que la revocación es inmediata.
 *  - Respuesta: solo `PublicProjection`; cualquier fallo, falta de concesión o dato raro → `unavailable`.
 *  - Conexiones (catálogo publicado de planes y concesiones): NO se importan aquí. Las aporta un proveedor registrado aparte con
 *    `registerPlanPriceConnections`, porque el catálogo publicado vive en `server/web/`, que el binario de Náyade excluye
 *    (`nayadeBundle.test.ts`). Sin proveedor registrado, no se monta nada. El proveedor real está pendiente de decidir (ver doc §6).
 */
import type { Express } from "express";
import { isMultiTenant } from "../_core/tenant";
import { PlanCatalogAuthority, type PublishedSiteLoader } from "./planCatalogAuthority";
import { PlanCatalogSource } from "./planCatalogSource";
import { DataSourceRegistry } from "./registry";
import type { DataGrantReader } from "./store";
import type { PlanPriceDepsLoader } from "./planPriceArtifact";
import { mountPlanPriceRoute } from "./planPriceRoute";
import { canonicalTenantOf } from "./planPriceTenant";

export interface PlanPriceRouteDeps {
  grants: DataGrantReader;
  loadSite: PublishedSiteLoader;
}

let provider: (() => PlanPriceRouteDeps) | null = null;
/** Registra quién aporta las conexiones de solo lectura. Nadie lo llama todavía en el servidor real. */
export function registerPlanPriceConnections(p: (() => PlanPriceRouteDeps) | null): void { provider = p; }

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ ctx: "PlanPriceRoute", event, ...extra }));

const build = (d: PlanPriceRouteDeps) => new DataSourceRegistry(d.grants).register(new PlanCatalogSource(new PlanCatalogAuthority(d.loadSite)));

/**
 * Devuelve true solo si la ruta quedó montada. `deps` lo usan las pruebas; `loadDeps` es la carga perezosa del segundo artefacto
 * (opción A): la ruta se monta ya (para quedar en su sitio del orden de middleware) pero las conexiones se crean en la primera solicitud.
 */
export function installPlanPriceRoute(app: Pick<Express, "get">, env: NodeJS.ProcessEnv = process.env, deps?: PlanPriceRouteDeps, loadDeps?: PlanPriceDepsLoader | null): boolean {
  if (env.PLAN_PRICE_ROUTE !== "on") return false; // por defecto: nada, ni registro
  if (!isMultiTenant()) { log("not_mounted", { reason: "tenant_mode_not_multi" }); return false; }
  const d = deps ?? provider?.();
  let registry: DataSourceRegistry | (() => Promise<DataSourceRegistry>);
  if (d) registry = build(d);
  else if (loadDeps) {
    let pending: Promise<DataSourceRegistry> | null = null;
    registry = () => (pending ??= loadDeps().then((x) => { if (!x) throw new Error("sin conexiones"); return build(x); }).catch((e) => { pending = null; throw e; }));
  } else { log("not_mounted", { reason: "missing_connections_provider" }); return false; }
  const mounted = mountPlanPriceRoute(app, { enabled: true, registry, tenantOf: canonicalTenantOf });
  log(mounted ? "mounted" : "not_mounted");
  return mounted;
}
