/**
 * Banderas de integración de Elephant Knowledge con cada asistente. TODAS apagadas por defecto: con la bandeja apagada el
 * comportamiento de cada asistente es idéntico al anterior. Se conmutan por separado con variables de entorno
 * `ES_KNOWLEDGE_<NOMBRE>=on` (también «1», «true»). Sin base de datos ni red: función pura sobre el entorno.
 */
export const KNOWLEDGE_FLAG_NAMES = ["whatsapp", "reception", "elea", "copilot", "voiceTool"] as const;
export type KnowledgeFlagName = (typeof KNOWLEDGE_FLAG_NAMES)[number];
export type KnowledgeFlags = Readonly<Record<KnowledgeFlagName, boolean>>;

const ENV_NAME: Record<KnowledgeFlagName, string> = {
  whatsapp: "ES_KNOWLEDGE_WHATSAPP",
  reception: "ES_KNOWLEDGE_RECEPTION",
  elea: "ES_KNOWLEDGE_ELEA",
  copilot: "ES_KNOWLEDGE_COPILOT",
  voiceTool: "ES_KNOWLEDGE_VOICE_TOOL",
};

const isOn = (v: string | undefined) => ["on", "1", "true"].includes((v ?? "").trim().toLowerCase());

export function knowledgeFlags(env: Record<string, string | undefined> = process.env): KnowledgeFlags {
  return Object.fromEntries(KNOWLEDGE_FLAG_NAMES.map((n) => [n, isOn(env[ENV_NAME[n]])])) as KnowledgeFlags;
}

export const ALL_KNOWLEDGE_FLAGS_OFF: KnowledgeFlags = Object.freeze({ whatsapp: false, reception: false, elea: false, copilot: false, voiceTool: false });
