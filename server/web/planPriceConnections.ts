/**
 * Ruta F — proveedor de conexiones de solo lectura (opción 1 aprobada). Vive en `server/web/` a propósito: el binario de Náyade lo
 * excluye (`nayadeBundle.test.ts`) y `server/_core/index.ts` NO lo importa. Hoy nadie lo carga: ver el punto de carga pendiente en
 * docs/elephant-source/RUTA_F_PRECIOS_PROPUESTA_MINIMA_17_12.md §7.
 *
 * Reutiliza el catálogo publicado (`WebAdminService.site("published")`) y las concesiones (`data_source_grants`), ambos con un pool
 * cuyo único permiso útil es SELECT: cualquier otra sentencia se rechaza antes de llegar a la base. A la ruta solo llega lo que
 * `planCatalogSource` y `projectionFromRows` dejan pasar (campos públicos de planes y tarifas); la concesión se comprueba por solicitud.
 */
import mysql from "mysql2/promise";
import { MysqlDataGrantStore } from "../dataSources/store";
import { registerPlanPriceConnections, type PlanPriceRouteDeps } from "../dataSources/installPlanPriceRoute";
import { MysqlWebStore, type WebStore } from "./store";
import { WebAdminService } from "./service";

/** Una sola sentencia SELECT; nada de varias sentencias, escrituras, DDL ni transacciones. */
export function assertReadOnlySql(sql: unknown): void {
  const text = typeof sql === "string" ? sql : typeof (sql as { sql?: unknown } | null)?.sql === "string" ? (sql as { sql: string }).sql : "";
  const body = text.trim().replace(/;\s*$/, "");
  if (!/^select\s/i.test(body) || body.includes(";") || /\binto\s+(outfile|dumpfile|@)/i.test(body) || /\bfor\s+update\b|\block\s+in\s+share\s+mode\b/i.test(body)) {
    throw new Error("conexión de solo lectura: sentencia no permitida");
  }
}

/** Envuelve un pool: solo `query`/`execute` con SELECT; `getConnection` (transacciones) y el resto, prohibido. */
export function readOnlyPool(pool: mysql.Pool): mysql.Pool {
  const guard = (name: "query" | "execute") => (sql: unknown, ...rest: unknown[]) => {
    assertReadOnlySql(sql);
    return (pool[name] as (...a: unknown[]) => unknown)(sql, ...rest);
  };
  return new Proxy({} as mysql.Pool, {
    get(_t, prop) {
      if (prop === "query" || prop === "execute") return guard(prop);
      if (prop === "end") return () => pool.end();
      return () => { throw new Error("conexión de solo lectura: operación no permitida"); };
    },
  });
}

export interface ConnectionFactories {
  createPool?: (uri: string) => mysql.Pool;
  webStore?: (pool: mysql.Pool) => WebStore;
}

/** Conexiones a partir del entorno; `null` si falta cualquiera de las dos direcciones (no se inventa nada, no se imprime nada). */
export function planPriceConnectionsFromEnv(env: NodeJS.ProcessEnv, f: ConnectionFactories = {}): PlanPriceRouteDeps | null {
  const registryUrl = env.REGISTRY_DATABASE_URL, catalogUrl = env.PLAN_PRICE_CATALOG_DB_URL;
  if (!registryUrl || !catalogUrl) return null;
  const create = f.createPool ?? ((uri: string) => mysql.createPool({ uri, connectionLimit: 2, maxIdle: 1, idleTimeout: 30_000, gracefulEnd: true } as mysql.PoolOptions));
  const grants = readOnlyPool(create(registryUrl));
  const catalog = readOnlyPool(create(catalogUrl));
  const svc = new WebAdminService({ store: (f.webStore ?? ((p) => new MysqlWebStore(p)))(catalog), refs: { moduleIds: [], planIds: () => null } });
  return { grants: new MysqlDataGrantStore(grants), loadSite: () => svc.site("published") };
}

/** Punto de carga (hoy sin llamar): registra el proveedor solo si ambas direcciones existen. Las conexiones se crean al montar. */
export function registerPlanPriceConnectionsFromEnv(env: NodeJS.ProcessEnv = process.env, f: ConnectionFactories = {}): boolean {
  if (!env.REGISTRY_DATABASE_URL || !env.PLAN_PRICE_CATALOG_DB_URL) return false;
  let shared: PlanPriceRouteDeps | null = null; // el proveedor se invoca en cada petición: pools una sola vez
  registerPlanPriceConnections(() => {
    shared ??= planPriceConnectionsFromEnv(env, f);
    if (!shared) throw new Error("conexiones no configuradas");
    return shared;
  });
  return true;
}
