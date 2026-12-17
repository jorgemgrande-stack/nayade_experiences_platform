/**
 * Ruta F, opción A — carga del segundo artefacto (`dist/planPrice.js`, construido aparte desde `server/web/planPriceEntry.ts`).
 * Este archivo NO importa nada de `server/web/` (el binario de Náyade no puede): carga el artefacto en tiempo de ejecución por ruta
 * calculada. Devuelve `null` —y no hay ruta— salvo que se cumplan TODAS: PLAN_PRICE_ROUTE=on, TENANT_MODE=multi y que el artefacto
 * exista junto al binario. En Náyade (single) o sin artefacto (desarrollo con tsx) nunca se carga ni se lee nada.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isMultiTenant } from "../_core/tenant";
import type { PlanPriceRouteDeps } from "./installPlanPriceRoute";

export const PLAN_PRICE_ARTIFACT = "planPrice.js";
export type PlanPriceDepsLoader = () => Promise<PlanPriceRouteDeps | null>;

export function planPriceArtifactLoader(
  env: NodeJS.ProcessEnv,
  dir: string,
  io: { exists?: (p: string) => boolean; load?: (url: string) => Promise<unknown> } = {},
): PlanPriceDepsLoader | null {
  if (env.PLAN_PRICE_ROUTE !== "on" || !isMultiTenant()) return null;
  const file = path.join(dir, PLAN_PRICE_ARTIFACT);
  if (!(io.exists ?? fs.existsSync)(file)) return null;
  const load = io.load ?? ((u: string) => import(/* @vite-ignore */ u));
  return async () => {
    const mod = (await load(pathToFileURL(file).href)) as { createPlanPriceDeps?: (e: NodeJS.ProcessEnv) => PlanPriceRouteDeps | null };
    return typeof mod.createPlanPriceDeps === "function" ? mod.createPlanPriceDeps(env) : null;
  };
}
