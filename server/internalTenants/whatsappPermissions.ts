/**
 * Permiso corporativo de ADMINISTRACIÓN DE WHATSAPP IA (`whatsapp.manage`), solo para la empresa interna de Big Elephant.
 * Mismo patrón y misma guarda que `telephony.manage` (corporateManagement.ts). Diseño: docs/whatsapp-ai-permiso-gestion-corporativa.md.
 *
 * Clasificación (todo lo que no figure como equipo/consulta es de gestión: fail-closed):
 *  - GESTIÓN: conexión del proveedor (verify, setup, metaRequirements, subscribe, metaSignup/Start/Complete/Continue y las credenciales
 *    `whatsapp_cloud` de integraciones: save, clear, test), configuración y IA (saveSettings) y conocimiento de la IA
 *    (knowledge, addKnowledge, updateKnowledge, archiveKnowledge).
 *  - EQUIPO (por rol y licencia, sin esta capacidad; no cambia): status, templates, settings (lectura), conversations, conversation,
 *    markRead, setNeedsHuman, reply, sendTemplate, suggest, aiLog; y `permissions` (informa a la interfaz, no es una barrera).
 */
import type { CorporateCapability } from "./capabilities";
import { ManagementCapabilityError, type ManagementArea } from "./corporateManagement";

export const WHATSAPP_MANAGE: CorporateCapability = "whatsapp.manage";
export const WHATSAPP_ERROR_CODE = "WHATSAPP_CAPABILITY_REQUIRED";
export const WHATSAPP_ERROR_MESSAGE = "Necesitas el permiso de administración de WhatsApp IA";
const PROVIDER = "whatsapp_cloud";

export const WHATSAPP_NOT_MANAGEMENT: readonly string[] = [
  "status", "templates", "settings", "conversations", "conversation", "markRead", "setNeedsHuman", "reply", "sendTemplate", "suggest", "aiLog",
  "permissions",
];
/** Rutas genéricas de credenciales que son de gestión SOLO cuando el proveedor es el de WhatsApp (decide la entrada, no el nombre). */
export const WHATSAPP_PROVIDER_PATHS: readonly string[] = ["integrations.save", "integrations.clear", "integrations.test"];

export class WhatsappCapabilityError extends ManagementCapabilityError {
  constructor() {
    super(WHATSAPP_ERROR_CODE, WHATSAPP_ERROR_MESSAGE);
    this.name = "WhatsappCapabilityError";
  }
}

const providerOf = (input: unknown): unknown => (input && typeof input === "object" ? (input as { provider?: unknown }).provider : undefined);

export function isWhatsappManagement(path: string, input?: unknown): boolean {
  if (WHATSAPP_PROVIDER_PATHS.includes(path)) return providerOf(input) === PROVIDER;
  if (!path.startsWith("whatsappCloud.")) return false;
  return !WHATSAPP_NOT_MANAGEMENT.includes(path.slice("whatsappCloud.".length));
}

export const WHATSAPP_AREA: ManagementArea = {
  id: "whatsapp",
  capability: WHATSAPP_MANAGE,
  mayApply: (p) => p.startsWith("whatsappCloud.") || WHATSAPP_PROVIDER_PATHS.includes(p),
  needsInput: (p) => WHATSAPP_PROVIDER_PATHS.includes(p),
  isManagement: isWhatsappManagement,
  denied: () => new WhatsappCapabilityError(),
};
