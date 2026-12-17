/**
 * Permiso corporativo de GESTIÓN DE TELEFONÍA (`telephony.manage`), solo para la empresa interna de Big Elephant.
 * Diseño: docs/telefonia-permiso-gestion-corporativa.md (decisiones D1–D3 aprobadas por Dirección).
 *
 *  - Es independiente de la licencia Phone/Voice: hacen falta las DOS (la licencia la comprueba cada procedimiento) y,
 *    además, el permiso de panel `settings.manage`. La capacidad NO sustituye al rol: no hay escalada.
 *  - Denegar por defecto: en la empresa interna, un procedimiento de gestión sin la capacidad en la sesión corporativa
 *    (o sin sesión corporativa válida: entrada local, cookie ajena, caducada o revocada) se rechaza.
 *  - Fail-closed por clasificación: todo `zadarma.*` es de gestión salvo los de la lista cerrada de abajo; un procedimiento
 *    nuevo sin clasificar exige gestionar.
 *  - No cambian las empresas clientes ni el soporte delegado. La revocación en sesión abierta la resuelve
 *    `_core/corporate/currentCaps.ts` (la sesión llega aquí ya recortada a lo vigente): esta guarda solo lee `ctx.corporate.caps`.
 */
import type { CorporateCapability } from "./capabilities";
import { ManagementCapabilityError, type ManagementArea } from "./corporateManagement";

export const TELEPHONY_MANAGE: CorporateCapability = "telephony.manage";
export const TELEPHONY_ERROR_CODE = "TELEPHONY_CAPABILITY_REQUIRED";
export const TELEPHONY_ERROR_MESSAGE = "Necesitas el permiso de gestión de telefonía";

/** Procedimientos de `zadarma.*` que NO son de gestión (equipo y consulta de la propia persona): siguen por rol y licencia (decisión D2: sin `telephony.view`). */
export const TELEPHONY_NOT_MANAGEMENT: readonly string[] = [
  "status", "numbers", "calls", "recording", "placeCall", "smsSenders", "smsInbox", "smsHistory", "sendSms", "smsTemplates",
  // Informa a la interfaz de lo que puede hacer la persona; no es una barrera
  "permissions",
];

export class TelephonyCapabilityError extends ManagementCapabilityError {
  constructor() {
    super(TELEPHONY_ERROR_CODE, TELEPHONY_ERROR_MESSAGE);
    this.name = "TelephonyCapabilityError";
  }
}

/** ¿Es `path` (p. ej. «zadarma.assign») un procedimiento de gestión de telefonía? Todo lo de `zadarma.*` lo es salvo la lista cerrada. */
export function isTelephonyManagement(path: string): boolean {
  if (!path.startsWith("zadarma.")) return false;
  return !TELEPHONY_NOT_MANAGEMENT.includes(path.slice("zadarma.".length));
}

export const telephonyManageAllowed = (caps: ReadonlySet<CorporateCapability> | null | undefined): boolean => !!caps && caps.has(TELEPHONY_MANAGE);

export const TELEPHONY_AREA: ManagementArea = {
  id: "telephony",
  capability: TELEPHONY_MANAGE,
  mayApply: (p) => p.startsWith("zadarma."),
  isManagement: (p) => isTelephonyManagement(p),
  denied: () => new TelephonyCapabilityError(),
};
