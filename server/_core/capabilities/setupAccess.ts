/**
 * Acceso de CONFIGURACIÓN a un módulo de Elephant Connect contratado y pendiente de configurar (`pending_setup`).
 *
 * Qué pasaba: el marketplace y «Suscripción» dicen «Contratado · falta configurar» y ofrecen «Gestionar» para una licencia
 * en `pending_setup` (p. ej. un Connect de contratación asistida de unas condiciones personalizadas), pero la ruta del panel
 * y la API (`decide`) solo dejaban pasar `active` y `read_only`: «Gestionar» llevaba a «No incluido en tu plan».
 *
 * Regla única (la usan la API, la pantalla de la ruta y el listado de integraciones):
 *  - Solo capacidades de módulos Connect de contratación asistida (se derivan del catálogo oficial, no de una lista a mano).
 *  - Con la licencia `pending_setup` (vigente) se pueden CONSULTAR los datos del módulo y ejecutar sus acciones de
 *    CONFIGURACIÓN (`SETUP_MUTATIONS`: conectar la cuenta, elegir lista, ajustes). Operar (enviar, responder, lanzar,
 *    sincronizar, consumir IA) sigue exigiendo la licencia activa.
 *  - Quien no tiene el derecho (sin fila, suspendida, cancelada, caducada) sigue sin acceso: `decide` no cambia para ellos.
 *  - El rol y el aislamiento entre empresas no se tocan: cada procedimiento conserva su `adminProcedure`/`staffProcedure` y
 *    las licencias se leen siempre de la empresa en curso.
 */
import { PRODUCTS } from "../../catalog/elephantSourceV1";
import { CONNECT_ASSISTED } from "../../../shared/connectAssisted";
import type { Decision } from "./model";
import { getCapabilityAccess } from "./access";

/** Capacidades de los productos Connect de contratación asistida (los paquetes no tienen capacidades propias). */
export const CONNECT_SETUP_CAPABILITIES: ReadonlySet<string> = new Set(
  CONNECT_ASSISTED.flatMap((a) => PRODUCTS.find((p) => p.key === a.key)?.draft.catalog.capabilities ?? []),
);

/** Consultas que no se abren con la licencia pendiente: gastan recursos del módulo, no sirven para configurarlo. */
const OPERATING_QUERIES: ReadonlySet<string> = new Set(["copilot.quick"]);

/** Acciones de CONFIGURACIÓN (procedimiento completo): conexión de la cuenta y ajustes. Nada que envíe, responda o consuma IA. */
export const SETUP_MUTATIONS: ReadonlySet<string> = new Set([
  // Elephant WhatsApp AI: asistente de conexión con Meta y ajustes de la IA
  "whatsappCloud.verify",
  "whatsappCloud.subscribe",
  "whatsappCloud.metaStart",
  "whatsappCloud.metaComplete",
  "whatsappCloud.metaContinue",
  "whatsappCloud.saveSettings",
  // Elephant Campaigns: conexión con la cuenta de Brevo y lista de contactos
  "brevoMarketing.testConnection",
  "brevoMarketing.chooseList",
  "brevoMarketing.setAutoSync",
  "brevoMarketing.disconnect",
  // Elephant Voice: puesta en marcha con la cuenta de Vapi
  "voiceSetup.saveKey",
  "voiceSetup.connect",
  "voiceSetup.disconnect",
  // Elephant Reception AI: ajustes del asistente y enlaces
  "receptionAi.saveSettings",
  "receptionAi.syncVoice",
  "receptionAi.regenerateChatLink",
  // Elephant Ads Manager: ajustes
  "adsManager.saveSettings",
]);

/** ¿Se abre este procedimiento con una licencia `pending_setup` de esta capacidad? `type`: query | mutation | subscription. */
export function setupAllowed(capability: string, procedure: string, type: string): boolean {
  if (!CONNECT_SETUP_CAPABILITIES.has(capability)) return false;
  if (type === "mutation") return SETUP_MUTATIONS.has(procedure);
  return type === "query" && !OPERATING_QUERIES.has(procedure);
}

/**
 * Comprobación de licencia de un procedimiento tRPC de un módulo Connect (la misma regla en todos sus routers).
 * `path` es el procedimiento completo (`whatsappCloud.reply`).
 */
export function checkConnectLicence(capability: string, o: { type: string; path: string }): Promise<Decision> {
  return getCapabilityAccess().check(capability, { write: o.type === "mutation", setup: setupAllowed(capability, o.path, o.type) });
}
