/**
 * Ensamblado de la búsqueda por significado. HOY NO HAY PROVEEDOR: `approvedProvider` devuelve null, así que no se puede
 * activar ni con el interruptor encendido. Conectar uno exige decisión del propietario
 * (docs/elephant-source/KNOWLEDGE_BUSQUEDA_SEMANTICA.md).
 */
import { getTenantId } from "../../_core/tenant";
import { SemanticEngine, type SemanticDeps } from "./engine";
import { readSemanticSetting } from "./setting";

const approvedProvider: SemanticDeps["provider"] = () => null;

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
