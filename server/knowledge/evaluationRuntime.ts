/**
 * Quién contesta en una evaluación: el mismo ensamblado que el asistente real de la empresa en curso (su conocimiento
 * permitido, sus ajustes y la IA central con su medición y límites).
 */
import type { GuideAssistant } from "../../shared/knowledgeGuide";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { isMultiTenant } from "../_core/tenant";
import type { AssistantReply } from "./evaluation";

/** Productos que dan derecho a usar cada asistente con clientes. */
const CHANNEL_CAPABILITIES: Record<GuideAssistant, readonly string[]> = {
  voice: ["reception-ai", "voice-ai"],
  web_chat: ["reception-ai"],
  whatsapp: ["whatsapp-ai"],
};

/**
 * ¿Tiene la empresa en curso contratado y activo el producto de este asistente? Sin él solo puede probarlo como
 * demostración. Sin licencias (instalación de una sola empresa) siempre es que sí.
 */
export async function assistantLicensed(assistant: GuideAssistant): Promise<boolean> {
  if (!isMultiTenant()) return true;
  for (const capability of CHANNEL_CAPABILITIES[assistant]) {
    try {
      if ((await getCapabilityAccess().check(capability, { write: true })).allowed) return true;
    } catch { /* sin poder comprobarlo, no hay derecho */ }
  }
  return false;
}

export const assistantReply: AssistantReply = async (assistant, turns, guide) => {
  if (assistant === "whatsapp") return (await import("../whatsappCloud/runtime")).whatsappService().evaluationReply(turns, guide);
  const service = (await import("../receptionAi/runtime")).receptionService();
  return service.evaluationReply(assistant === "voice" ? "voice" : "chat", turns, guide);
};
