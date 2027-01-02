/**
 * Ensamblado de la búsqueda por significado. Apagada de serie: hace falta, a la vez, el interruptor de plataforma, la dirección,
 * la clave y el modelo del proveedor (variables que solo pone el propietario, ver
 * docs/elephant-source/KNOWLEDGE_BUSQUEDA_SEMANTICA.md) y el ajuste de cada empresa.
 */
import { getTenantId } from "../../_core/tenant";
import { SemanticEngine, type SemanticDeps } from "./engine";
import { tenantMeter } from "./meter";
import { embeddingProviderFromEnv } from "./provider";
import { readSemanticSetting } from "./setting";

let wired: ReturnType<SemanticDeps["provider"]> | undefined;
const approvedProvider: SemanticDeps["provider"] = () => {
  if (wired === undefined) {
    const provider = embeddingProviderFromEnv();
    wired = provider ? { provider, meter: tenantMeter() } : null;
  }
  return wired;
};

/** Interruptor de plataforma: solo `on` lo enciende. */
export const semanticPlatformOn = (env: Record<string, string | undefined> = process.env) => (env.ES_KNOWLEDGE_SEMANTIC ?? "").trim().toLowerCase() === "on";
export const semanticAvailable = () => semanticPlatformOn() && approvedProvider() !== null;

export const semanticSearch = new SemanticEngine({
  platformOn: () => semanticPlatformOn(),
  provider: approvedProvider,
  currentTenant: () => {
    try { return getTenantId(); } catch { return null; }
  },
  companyOn: readSemanticSetting,
});
