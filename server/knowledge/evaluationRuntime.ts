/**
 * Quién contesta en una evaluación: el mismo ensamblado que el asistente real de la empresa en curso (su conocimiento
 * permitido, sus ajustes y la IA central con su medición y límites).
 */
import type { GuideAssistant } from "../../shared/knowledgeGuide";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { getTenantIdOrDefault, isMultiTenant } from "../_core/tenant";
import type { ReceptionService } from "../receptionAi/service";
import type { ProfileOptions } from "../voiceElea";
import type { VoiceSetupDeps } from "../voiceSetup";
import type { AssistantReply } from "./evaluation";
import { KnowledgeError } from "./service";

const VOICE_NOT_REPRODUCIBLE = "No se han podido reproducir las instrucciones de tu asistente de voz y no se ha hecho la prueba. Revisa la puesta en marcha de tu recepcionista.";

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

/**
 * Instrucciones del asistente de voz cuando salen de «Llamadas IA» (perfil construido en el servidor: base, ajustes de la
 * empresa, guía y reglas de herramientas). Undefined: las construye la recepcionista. Solo lectura: no llama a Vapi.
 */
export async function voiceEvaluationInstructions(
  service: Pick<ReceptionService, "voiceAssistantSource">,
  deps: Pick<VoiceSetupDeps, "tenantId"> & Partial<Pick<VoiceSetupDeps, "vault">>,
  guide: string,
  opts: ProfileOptions = {},
): Promise<string | undefined> {
  const source = await service.voiceAssistantSource();
  const { buildPrompt, isEleaTenant, receptionProfileFor } = await import("../voiceElea");
  const { VoiceSetupError } = await import("../voiceSetup");
  if (source === "own" || (source === "none" && !isEleaTenant(deps.tenantId()))) return undefined;
  try {
    const profile = await receptionProfileFor(deps, { ...opts, strictTools: true, behaviourGuide: async () => guide });
    return profile.systemPrompt ?? buildPrompt(profile);
  } catch (e) {
    // Nunca se sustituyen por las de la recepcionista: se probaría otra cosa sin decirlo
    if (e instanceof VoiceSetupError) throw new KnowledgeError("invalid_input", VOICE_NOT_REPRODUCIBLE);
    throw e;
  }
}

export const assistantReply: AssistantReply = async (assistant, turns, guide) => {
  if (assistant === "whatsapp") return (await import("../whatsappCloud/runtime")).whatsappService().evaluationReply(turns, guide);
  const service = (await import("../receptionAi/runtime")).receptionService();
  if (assistant !== "voice") return service.evaluationReply("chat", turns, guide);
  const vault = isMultiTenant() ? (await import("../_core/credentials/runtime")).getVault : undefined;
  const instructions = await voiceEvaluationInstructions(service, { tenantId: () => getTenantIdOrDefault(), ...(vault ? { vault: () => vault() } : {}) }, guide);
  return service.evaluationReply("voice", turns, guide, instructions);
};
