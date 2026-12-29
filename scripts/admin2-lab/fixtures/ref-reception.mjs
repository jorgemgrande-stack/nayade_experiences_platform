/** Reception AI simulada (laboratorio): «completa» = sin configurar (recorrido guiado); «web» = asistente y chat activados, con conocimiento. Datos ficticios. */
const base = { enabled: false, assistantName: "Recepción", language: "es", tone: "cercano", greeting: null, businessSummary: null, address: null, openingHours: null, humanHours: [], timezone: "Europe/Madrid", includeCatalog: true, transferEnabled: false, transferNumber: null, leadEnabled: true, callbackEnabled: true, extraRules: null, chatEnabled: false, chatKeyVersion: 1, chatDailyLimit: 50, vapiAssistantId: null, vapiSyncedAt: null, vapiSyncedHash: null, updatedAt: null };
export default (esc) => {
  if (esc.id !== "completa" && esc.id !== "web") return {};
  const listo = esc.id === "web";
  const settings = listo ? { ...base, enabled: true, businessSummary: "Casa Ejemplo organiza experiencias y alojamiento. Datos ficticios.", chatEnabled: true, vapiAssistantId: "a30fad460b95f1feb", updatedAt: "2026-12-26T09:00:00.000Z" } : base;
  const knowledge = listo ? [
    { id: 1, kind: "faq", question: "¿Se puede aparcar cerca?", answer: "Sí, hay aparcamiento gratuito a 100 m.", sortOrder: 1, archived: false },
    { id: 2, kind: "faq", question: "¿Admitís mascotas?", answer: "Consultar con el equipo.", sortOrder: 2, archived: false },
  ] : [];
  return {
    "receptionAi.overview": { settings, knowledge, catalog: [], humansNow: false, chatUrl: "https://casa-ejemplo.example/chat", defaultGreeting: "Hola, ¿en qué puedo ayudarte?" },
    "receptionAi.stats": { total: 0, voice: 0, chat: 0, outcomes: { open: 0, lead_created: 0, callback: 0, derived: 0, unresolved: 0, info: 0, other: 0 } },
    "receptionAi.conversations": { rows: [], total: 0 },
    "receptionAi.voiceStatus": { phase: listo ? "configured" : "pending_setup", hasApiKey: listo, hasWebhookSecret: listo, ready: listo, assistantId: listo ? "a30fad460b95f1feb" : null, syncedAt: null, inSync: listo ? false : null, toolsUrl: "https://casa-ejemplo.example/api/reception/tools", webhookUrl: "https://casa-ejemplo.example/api/webhooks/vapi", problems: listo ? [] : ["Falta la clave de acceso de tu cuenta de Vapi."] },
  };
};
