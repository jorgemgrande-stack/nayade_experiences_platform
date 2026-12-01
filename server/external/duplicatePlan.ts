/**
 * Servicio externo sobre una empresa que YA tiene plataforma Elephant (decisión de Dirección, 01/12/2026, P1).
 *
 * Antes se rechazaba siempre (409) para no facturar dos veces. Ahora se permite solo si el operador confirma
 * expresamente en la petición que el servicio no duplica el plan ni los módulos contratados, y dice por qué. Sin esa
 * confirmación la respuesta sigue siendo 409. La confirmación queda registrada en el historial.
 */
import { ExternalError } from "./types";

export interface NoDuplicatePlanConfirmation {
  /** Confirmación expresa del operador: el servicio no duplica el plan ni los módulos de la plataforma. */
  confirmNoDuplicatePlan?: boolean;
  /** Motivo de la confirmación (5 a 300 caracteres), obligatorio al confirmar. */
  confirmReason?: string | null;
}

export const CONFIRM_REASON_MIN = 5;
export const CONFIRM_REASON_MAX = 300;
/** Tipo del evento del historial (servicio externo u operación) que deja constancia de la confirmación. */
export const NO_DUPLICATE_PLAN_EVENT = "no_duplicate_plan_confirmed";

export const BLOCKED_MESSAGE =
  "La empresa ya es cliente de Elephant Core: sus servicios se contratan desde Contrataciones. Un servicio externo que no duplique el plan ni los módulos contratados exige la confirmación expresa del operador (confirmNoDuplicatePlan) con su motivo";

/**
 * `null` si la empresa no tiene plataforma (nada que confirmar). Si la tiene: lanza 409 sin confirmación, 400 con
 * confirmación sin motivo válido, y devuelve lo que hay que registrar si todo está en orden.
 */
export function requireNoDuplicatePlan(company: { tenantId?: string | null }, input: NoDuplicatePlanConfirmation): { tenantId: string; reason: string } | null {
  if (!company.tenantId) return null;
  if (input.confirmNoDuplicatePlan !== true) throw new ExternalError("invalid_state", BLOCKED_MESSAGE);
  const reason = String(input.confirmReason ?? "").trim();
  if (reason.length < CONFIRM_REASON_MIN || reason.length > CONFIRM_REASON_MAX) {
    throw new ExternalError("invalid_input", `Indica el motivo por el que el servicio externo no duplica el plan (${CONFIRM_REASON_MIN} a ${CONFIRM_REASON_MAX} caracteres)`);
  }
  return { tenantId: company.tenantId, reason };
}
