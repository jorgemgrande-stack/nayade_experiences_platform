/**
 * Estado del recorrido de configuración de Reception AI, como función pura. Separa «configurado y guardado» de «atendiendo»:
 * todo se puede preparar sin activar la recepcionista, y nada guardado se presenta como «sin guardar».
 */
export interface SetupSettings {
  enabled: boolean;
  assistantName: string;
  businessSummary: string | null;
  chatEnabled: boolean;
}
export interface SetupVoice {
  assistantId: string | null;
  inSync: boolean | null;
  /** Asistente de la empresa ya conectado desde «Llamadas IA»: se reutiliza, no se crea otro. */
  external?: { name: string | null; ownInstructions: boolean } | null;
}

/** not_set: sin marcar · saved: guardado pero sin atender · live: atendiendo. */
export type ChatState = "not_set" | "saved" | "live";

export interface SetupProgress {
  assistant: boolean;
  knowledge: boolean;
  chat: boolean;
  chatState: ChatState;
  call: boolean;
  channel: boolean;
  enabled: boolean;
  /** Con la licencia pendiente: preparado para activar. Con la licencia activa: atendiendo. */
  configured: boolean;
}

export function setupProgress(settings: SetupSettings, activeKnowledge: number, voice: SetupVoice | undefined, pending: boolean): SetupProgress {
  const assistant = !!settings.assistantName.trim() && !!settings.businessSummary?.trim();
  const chat = settings.chatEnabled;
  const call = !!voice?.external || (!!voice?.assistantId && voice.inSync === true);
  const channel = chat || call;
  return {
    assistant,
    knowledge: activeKnowledge > 0,
    chat,
    chatState: !chat ? "not_set" : settings.enabled && !pending ? "live" : "saved",
    call,
    channel,
    enabled: settings.enabled,
    configured: pending ? assistant && channel : settings.enabled && channel,
  };
}
