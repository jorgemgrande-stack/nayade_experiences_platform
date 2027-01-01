/**
 * Quién contesta en una evaluación: el mismo ensamblado que el asistente real de la empresa en curso (su conocimiento
 * permitido, sus ajustes y la IA central con su medición y límites).
 */
import type { AssistantReply } from "./evaluation";

export const assistantReply: AssistantReply = async (assistant, turns, guide) => {
  if (assistant === "whatsapp") return (await import("../whatsappCloud/runtime")).whatsappService().evaluationReply(turns, guide);
  const service = (await import("../receptionAi/runtime")).receptionService();
  return service.evaluationReply(assistant === "voice" ? "voice" : "chat", turns, guide);
};
