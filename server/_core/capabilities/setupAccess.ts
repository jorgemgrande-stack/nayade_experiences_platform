/**
 * Acceso de CONFIGURACIÓN a un módulo de Elephant Connect contratado y pendiente de configurar (`pending_setup`).
 *
 * Qué pasaba: el marketplace y «Suscripción» dicen «Contratado · falta configurar» y ofrecen «Gestionar» para una licencia
 * en `pending_setup` (p. ej. un Connect de contratación asistida de unas condiciones personalizadas), pero la ruta del panel
 * y la API (`decide`) solo dejaban pasar `active` y `read_only`: «Gestionar» llevaba a «No incluido en tu plan».
 *
 * Regla única (la usan la API, la pantalla de la ruta y el listado de integraciones):
 *  - Solo capacidades de módulos Connect de contratación asistida (se derivan del catálogo oficial, no de una lista a mano).
 *  - Con la licencia `pending_setup` (vigente) solo se abren las consultas de `SETUP_QUERIES` y las acciones de
 *    CONFIGURACIÓN de `SETUP_MUTATIONS` (conectar la cuenta, elegir lista, ajustes). Todo lo demás (bandeja, audiencias,
 *    envíos, sincronizar, activar la sincronización automática, consumir IA) exige la licencia activa.
 *  - Quien no tiene el derecho (sin fila, suspendida, cancelada, caducada) sigue sin acceso: `decide` no cambia para ellos.
 *  - El rol y el aislamiento entre empresas no se tocan: cada procedimiento conserva su `adminProcedure`/`staffProcedure` y
 *    las licencias se leen siempre de la empresa en curso.
 */
import { PRODUCTS } from "../../catalog/elephantSourceV1";
import { CONNECT_ASSISTED } from "../../../shared/connectAssisted";
import type { Decision } from "./model";
import { KNOWLEDGE_CAPABILITY } from "../../../shared/knowledgeAccess";
import { getCapabilityAccess } from "./access";

/** Capacidades de los productos Connect de contratación asistida (los paquetes no tienen capacidades propias). */
/**
 * Elephant Phone no es de contratación asistida (sin precio), pero tiene asistente de configuración propio (Telefonía):
 * su licencia en `pending_setup` debe abrir el panel y el asistente. Los procedimientos de Zadarma deciden su acceso
 * con `moduleAccess`, no con las listas de abajo.
 */
const PHONE_SETUP_CAPABILITIES = ["phone"];
/**
 * `voice-ai` es la licencia histórica de la recepcionista de voz (ya no la concede ningún producto nuevo: Voice concede
 * `phone`). Quien la conserva en `pending_setup` debe poder terminar su puesta en marcha con Vapi igual que antes.
 */
const HISTORIC_VOICE_SETUP_CAPABILITIES = ["voice-ai"];
export const CONNECT_SETUP_CAPABILITIES: ReadonlySet<string> = new Set([
  ...CONNECT_ASSISTED.flatMap((a) => PRODUCTS.find((p) => p.key === a.key)?.draft.catalog.capabilities ?? []),
  ...PHONE_SETUP_CAPABILITIES,
  ...HISTORIC_VOICE_SETUP_CAPABILITIES,
]);

/**
 * Consultas de CONFIGURACIÓN (lista cerrada, por procedimiento completo): estado de la conexión y datos mínimos para
 * completarla. No se abre nada que lea datos de operación (bandeja de conversaciones, audiencias, clientes, campañas,
 * historiales, estadísticas) ni que gaste recursos del módulo (IA, plantillas de Meta).
 */
export const SETUP_QUERIES: ReadonlySet<string> = new Set([
  "whatsappCloud.status",
  "whatsappCloud.setup",
  "whatsappCloud.metaRequirements",
  "whatsappCloud.metaSignup",
  "whatsappCloud.activationRequest",
  "whatsappCloud.settings",
  // Base de conocimiento: preparación (texto de la empresa en su base de datos); no envía ni consume IA
  "whatsappCloud.knowledge",
  "brevoMarketing.status",
  "brevoMarketing.lists",
  "brevoMarketing.campaigns.status",
  "voiceSetup.status",
  "voiceSetup.resources",
  "voiceSetup.verify",
  // Elea: vista previa del asistente (no llama a Vapi)
  "voiceSetup.eleaPreview", "voiceSetup.voiceTransfer",
  "voiceSetup.eleaPhoneStatus", "voiceSetup.eleaOverview",
  "voiceSetup.profileGet", "voiceSetup.receptionStates", "voiceSetup.aiResultForCall", "voiceSetup.unreconciled",
  // Plan del desvío Zadarma→Vapi con titularidad (solo lectura, no envía nada)
  "voiceSetup.zadarmaRoutePlan",
  // Historial de llamadas de Voice (solo lectura de las propias llamadas): se debe poder consultar antes de dar la configuración por completada
  "vapiCalls.getStats",
  "vapiCalls.listCalls",
  "vapiCalls.getCall",
  "receptionAi.overview",
  "receptionAi.voiceStatus",
  "receptionAi.voiceChoice",
  "adsManager.connections",
  "adsManager.settings",
  "seoControl.connectors",
  "seoControl.webHosts",
  "copilot.status",
]);

/** Acciones de CONFIGURACIÓN (procedimiento completo): conexión de la cuenta y ajustes. Nada que envíe, responda o consuma IA. */
export const SETUP_MUTATIONS: ReadonlySet<string> = new Set([
  // Elephant WhatsApp AI: asistente de conexión con Meta y ajustes de la IA
  "whatsappCloud.verify",
  "whatsappCloud.subscribe",
  "whatsappCloud.requestActivation",
  "whatsappCloud.metaStart",
  "whatsappCloud.metaComplete",
  "whatsappCloud.metaContinue",
  "whatsappCloud.saveSettings",
  "whatsappCloud.addKnowledge",
  "whatsappCloud.updateKnowledge",
  "whatsappCloud.archiveKnowledge",
  // Elephant Campaigns: conexión con la cuenta de Brevo y lista de contactos
  "brevoMarketing.testConnection",
  // «setAutoSync» NO está: activar la sincronización deja armado el job horario, que empezaría a copiar clientes a Brevo
  // en cuanto la licencia pase a activa, sin que nadie lo confirme en ese momento. Se activa con la licencia activa.
  "brevoMarketing.chooseList",
  "brevoMarketing.disconnect",
  // Elephant Voice: puesta en marcha con la cuenta de Vapi
  "voiceSetup.saveKey",
  "voiceSetup.connect",
  "voiceSetup.disconnect",
  // Elea: crear/actualizar el asistente en la cuenta de Vapi (con confirmación expresa) y probarlo por web, que es el paso
  // «llamada de prueba» de la propia puesta en marcha (token de vida corta, un asistente, un origen; no usa teléfono)
  "voiceSetup.profileSave", "voiceSetup.eleaApply",
  "voiceSetup.webToken",
  // Atención telefónica de Elea: crear el destino SIP (apagado) y encender/apagar; la centralita no se toca desde aquí
  "voiceSetup.eleaPhoneProvision",
  "voiceSetup.eleaPhoneSet", "voiceSetup.confirmLink",
  // Elephant Reception AI: ajustes del asistente, su conocimiento (texto de la empresa; no envía ni consume IA) y enlaces
  "receptionAi.saveSettings",
  "receptionAi.addKnowledge",
  "receptionAi.updateKnowledge",
  "receptionAi.archiveKnowledge",
  "receptionAi.syncVoice",
  "receptionAi.saveVoiceChoice",
  "receptionAi.regenerateChatLink",
  // Elephant Ads Manager: ajustes
  "adsManager.saveSettings",
]);

/** ¿Se abre este procedimiento con una licencia `pending_setup` de esta capacidad? `type`: query | mutation | subscription. */
export function setupAllowed(capability: string, procedure: string, type: string): boolean {
  // Knowledge con el módulo de IA pendiente de configurar: se prepara el conocimiento; encender un asistente o la búsqueda por significado, decidir descuentos o consumir IA probándolo exige la licencia activa
  if (capability === KNOWLEDGE_CAPABILITY) return procedure.startsWith("knowledge.") && !["knowledge.setConsumer", "knowledge.setSemantic", "knowledge.guide.setApplied", "knowledge.guide.evaluate", "knowledge.guide.converse", "knowledge.discounts.setMode"].includes(procedure);
  if (!CONNECT_SETUP_CAPABILITIES.has(capability)) return false;
  if (type === "mutation") return SETUP_MUTATIONS.has(procedure);
  return type === "query" && SETUP_QUERIES.has(procedure);
}

/**
 * Comprobación de licencia de un procedimiento tRPC de un módulo Connect (la misma regla en todos sus routers).
 * `path` es el procedimiento completo (`whatsappCloud.reply`).
 */
export function checkConnectLicence(capability: string, o: { type: string; path: string }): Promise<Decision> {
  return getCapabilityAccess().check(capability, { write: o.type === "mutation", setup: setupAllowed(capability, o.path, o.type) });
}
