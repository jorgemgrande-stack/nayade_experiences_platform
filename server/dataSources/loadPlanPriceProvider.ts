/**
 * Ruta F — punto de carga del proveedor de conexiones, ANTES de `installPlanPriceRoute`. Inerte por defecto: no importa nada, no
 * abre conexiones y no escribe en el registro salvo que se cumplan TODAS: `PLAN_PRICE_ROUTE=on`, `TENANT_MODE=multi` y las dos
 * direcciones de solo lectura (`REGISTRY_DATABASE_URL`, `PLAN_PRICE_CATALOG_DB_URL`).
 *
 * El proveedor vive en `server/web/` (excluido del binario de Náyade), así que NO se importa de forma estática ni con un literal:
 * se carga en tiempo de ejecución desde `dist/planPrice.js` (segundo punto de entrada del build), con una ruta calculada que el
 * empaquetador no sigue. Si el archivo no existe o falla, la ruta simplemente no se monta (falla cerrado). Nunca se imprimen valores.
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMultiTenant } from "../_core/tenant";
import { registerPlanPriceConnections, type PlanPriceRouteDeps } from "./installPlanPriceRoute";

export interface PlanPriceEntryModule { planPriceConnectionsFromEnv(env: NodeJS.ProcessEnv): PlanPriceRouteDeps | null }
export type PlanPriceEntryLoader = () => Promise<PlanPriceEntryModule>;

const defaultLoader: PlanPriceEntryLoader = () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), ["planPrice", "js"].join("."));
  return import(/* @vite-ignore */ pathToFileURL(file).href) as Promise<PlanPriceEntryModule>;
};

const log = (event: string) => console.log(JSON.stringify({ ctx: "PlanPriceRoute", event }));

/** Devuelve true solo si el proveedor quedó registrado. */
export async function loadPlanPriceProvider(env: NodeJS.ProcessEnv = process.env, load: PlanPriceEntryLoader = defaultLoader): Promise<boolean> {
  if (env.PLAN_PRICE_ROUTE !== "on") return false; // por defecto: nada, ni registro
  if (!isMultiTenant() || !env.REGISTRY_DATABASE_URL || !env.PLAN_PRICE_CATALOG_DB_URL) return false; // installPlanPriceRoute deja constancia si falta algo
  try {
    const mod = await load();
    // El proveedor se invoca en CADA petición: los pools se crean una sola vez por proceso (si no, cada consulta deja
    // conexiones ociosas para siempre y agota max_connections de toda la plataforma)
    let shared: PlanPriceRouteDeps | null = null;
    registerPlanPriceConnections(() => {
      shared ??= mod.planPriceConnectionsFromEnv(env);
      if (!shared) throw new Error("conexiones no configuradas");
      return shared;
    });
    return true;
  } catch {
    log("provider_load_failed");
    return false;
  }
}
