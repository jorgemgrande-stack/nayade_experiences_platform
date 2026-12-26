/**
 * voiceKnowledgeTool.ts — enlace entre la herramienta de voz `consultar_conocimiento` de Elephant Knowledge y los asistentes de
 * Reception AI/Elea. NO está registrada en Vapi ni expuesta en ninguna ruta: solo resuelve, de forma segura, de qué empresa es
 * el `assistantId` de una llamada y entrega las dependencias que necesita `runVoiceKnowledgeTool`.
 *
 * Aislamiento: la empresa sale SIEMPRE del contexto de la petición (cada empresa tiene su dominio, su base de datos y su clave
 * de webhook). El `assistantId` solo se acepta si es uno de los asistentes de ESA empresa (el de «Probar mi asistente»/Elea o el de
 * la recepcionista de Reception AI). Un identificador ajeno, inventado o ausente → null → respuesta fija de seguridad.
 * El modelo nunca decide la empresa.
 */
import type { KnowledgeFlagSet } from "./knowledge/flags";

export interface AssistantOwnerDeps {
  /** Empresa de la petición en curso (contexto autenticado/dominio). */
  currentTenant: () => string;
  /** Asistentes que esta empresa tiene en su proveedor de voz (desde su configuración). */
  ownAssistantIds: () => Promise<Array<string | null | undefined>>;
}

const ID_RE = /^[A-Za-z0-9-]{8,80}$/;

/** Empresa dueña del asistente, o null si el identificador no es de la empresa en curso. */
export async function tenantOfAssistant(assistantId: unknown, deps: AssistantOwnerDeps): Promise<string | null> {
  const id = typeof assistantId === "string" ? assistantId.trim() : "";
  if (!ID_RE.test(id)) return null;
  const tenant = (deps.currentTenant() ?? "").trim().toLowerCase();
  if (!tenant) return null;
  try {
    const own = (await deps.ownAssistantIds()).filter((x): x is string => typeof x === "string" && ID_RE.test(x));
    return own.includes(id) ? tenant : null;
  } catch {
    return null; // fail-closed
  }
}

export interface VoiceToolWiring {
  flags: (assistantId: string) => Promise<KnowledgeFlagSet>;
  resolveTenant: (assistantId: string) => Promise<{ forConsumer: (...a: any[]) => Promise<any> } | null>;
}

/**
 * Dependencias para `runVoiceKnowledgeTool`: las banderas y el servicio son los de la empresa dueña del asistente, y solo si
 * el asistente es suyo. `flagsFor(tenant)` y `serviceFor(tenant)` se inyectan (en producción: knowledgeFlags y knowledgeService).
 */
export function voiceToolWiring(owner: AssistantOwnerDeps, flagsFor: (tenant: string) => Promise<KnowledgeFlagSet>, serviceFor: (tenant: string) => { forConsumer: (...a: any[]) => Promise<any> }): VoiceToolWiring {
  const off: KnowledgeFlagSet = { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false };
  return {
    flags: async (assistantId) => {
      const t = await tenantOfAssistant(assistantId, owner);
      if (!t) return off;
      try { return await flagsFor(t); } catch { return off; }
    },
    resolveTenant: async (assistantId) => {
      const t = await tenantOfAssistant(assistantId, owner);
      return t ? serviceFor(t) : null;
    },
  };
}

/** Ensamblado real (aún sin ruta ni registro en Vapi): lee los asistentes propios de la empresa en curso. */
export async function defaultVoiceToolWiring(): Promise<VoiceToolWiring> {
  const [{ getTenantId }, { getVault }, { knowledgeFlags }, { knowledgeService }, { TenantDbReceptionStore }] = await Promise.all([
    import("./_core/tenant"), import("./_core/credentials/runtime"), import("./knowledge/flags"), import("./knowledge/runtime"), import("./receptionAi/store"),
  ]);
  const owner: AssistantOwnerDeps = {
    currentTenant: () => getTenantId(),
    ownAssistantIds: async () => {
      const [vault, settings] = await Promise.all([getVault().resolve("vapi").catch(() => ({}) as Record<string, string>), new TenantDbReceptionStore().settings().catch(() => null)]);
      return [vault.setupAssistantId, settings?.vapiAssistantId];
    },
  };
  return voiceToolWiring(owner, (t) => knowledgeFlags(t), () => knowledgeService());
}
