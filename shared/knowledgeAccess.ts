/**
 * Derecho a Elephant Knowledge (decisión de Dirección del 29/12/2026): función INCLUIDA en las soluciones con inteligencia
 * artificial. No es un producto, no tiene precio ni SKU y no es universal: lo tiene quien tiene al menos una de estas
 * capacidades. ÚNICA lista: la usan el menú, las rutas del panel, la API y los asistentes. No es una licencia nueva; se
 * deriva de las que ya existen.
 */
export const KNOWLEDGE_CAPABILITY = "knowledge";

export const KNOWLEDGE_GRANTING_CAPABILITIES: readonly string[] = [
  "whatsapp-ai", // Elephant WhatsApp AI
  "reception-ai", // Elephant Reception AI (voz y chat web)
  "voice-ai", // derecho histórico de IA de voz (Elea incluida)
  "copilot-basic", // incluido en Business y Enterprise
  "copilot-advanced",
];

/** Capacidades del catálogo con IA que NO conceden el derecho, con el motivo. Toda capacidad de IA debe estar en una lista. */
export const AI_WITHOUT_KNOWLEDGE: Readonly<Record<string, string>> = {
  "ai-plus": "bolsa de créditos de IA: amplía el consumo, no es un asistente ni una función",
  "ai-own-key": "usar la clave de IA propia: forma de pago del consumo, no una función",
  "geo-control": "estima lo que respondería un asistente genérico; no usa el conocimiento de la empresa",
};
