/**
 * Ruta F, opción A — punto de entrada del segundo artefacto (`dist/planPrice.js`). Solo lo carga el Core multiempresa con
 * PLAN_PRICE_ROUTE=on (ver `server/dataSources/planPriceArtifact.ts`). No registra nada ni abre conexiones al cargarse: devuelve las
 * dependencias (objetos simples) que `installPlanPriceRoute` usa de forma perezosa en la primera solicitud.
 */
import { planPriceConnectionsFromEnv } from "./planPriceConnections";
import type { PlanPriceRouteDeps } from "../dataSources/installPlanPriceRoute";

export function createPlanPriceDeps(env: NodeJS.ProcessEnv): PlanPriceRouteDeps | null {
  return planPriceConnectionsFromEnv(env);
}
