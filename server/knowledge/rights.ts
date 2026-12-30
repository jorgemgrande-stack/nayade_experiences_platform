/**
 * Qué asistentes de la empresa conservan su derecho: un módulo cancelado deja de leer el conocimiento aunque su ajuste siga
 * encendido (no se borra ni se cambia nada; al volver a contratar se recupera). Falla cerrado.
 */
import { getCapabilityAccess } from "../_core/capabilities/access";
import { KNOWLEDGE_CONSUMERS, type KnowledgeConsumer, type KnowledgeFlagSet } from "./flags";

/** Capacidades que sostienen cada asistente (basta una). `voice-ai` se abre también con `reception-ai` (CAPABILITY_ALTERNATIVES): no hace falta centralita ni la licencia histórica. */
export const CONSUMER_CAPABILITIES: Readonly<Record<KnowledgeConsumer, readonly string[]>> = {
  whatsapp: ["whatsapp-ai"],
  reception: ["reception-ai", "voice-ai"],
  elea: ["voice-ai"], // se abre también con reception-ai (alternativa central)
  copilot: ["copilot-advanced", "copilot-basic"],
  voice_tool: ["voice-ai"],
};

/** `setup` cuenta también los módulos contratados pendientes de configurar: solo para ETIQUETAR, nunca para dejar leer. */
export async function contractedConsumers(tenantId?: string, opts: { setup?: boolean } = {}): Promise<KnowledgeFlagSet> {
  const access = getCapabilityAccess();
  const one = async (c: KnowledgeConsumer) => {
    try {
      for (const cap of CONSUMER_CAPABILITIES[c]) if ((await access.check(cap, { write: false, tenantId, setup: opts.setup })).allowed) return true;
    } catch {
      return false;
    }
    return false;
  };
  return Object.fromEntries(await Promise.all(KNOWLEDGE_CONSUMERS.map(async (c) => [c, await one(c)] as const))) as KnowledgeFlagSet;
}
