/**
 * voiceCallInference.ts — vínculo CONSERVADOR Elea↔llamada comercial cuando el identificador de la centralita no llega a Vapi.
 *
 * Contexto (Zadarma confirmó que el desvío SIP no admite parámetros propios y Vapi no documenta cabeceras de entrada):
 * `pbx_call_id` no llega a Vapi, así que el vínculo firme (`voiceCallLink.ts`) casi nunca se produce solo. Esta función permite
 * un vínculo INFERIDO (`linkMethod = "inferred"`) únicamente cuando TODA la evidencia disponible apunta a una sola pareja:
 *   1. la llamada de Vapi es telefónica y trae un número de llamante visible;
 *   2. la centralita registró una entrada de ESTA empresa del mismo número cuya extensión de la asistente contestó;
 *   3. el inicio de Vapi cae en la ventana tras ese contestar (el desvío es inmediato);
 *   4. no hay ninguna otra llamada de Vapi ni otra candidata de la centralita que pudiera ser la pareja (unicidad mutua);
 *   5. la candidata no está ya vinculada a otra conversación.
 * Cualquier duda deja la conversación «ambigua» o «pendiente»: NUNCA se elige una. Sin número visible no se infiere nada.
 * Solo lectura: no escribe ni en Zadarma ni en Vapi. El resultado se muestra como «inferido» y una persona puede corregirlo.
 */
import type { CallRow } from "./zadarma/store";

/** Vapi arranca la conversación segundos después de que la extensión de la asistente contesta el desvío. */
export const INFER_WINDOW_SECONDS = 45;
/** Tolerancia de relojes entre proveedores: Vapi no puede empezar antes de que la centralita entregue la llamada. */
export const INFER_CLOCK_SKEW_SECONDS = 5;

const digits = (v: string | null | undefined) => (v ?? "").replace(/\D+/g, "");
/** Números ocultos o genéricos: no identifican a nadie. */
const HIDDEN = /^(anonymous|unknown|restricted|private|unavailable|withheld|blocked)$/i;

export interface VapiSide { vapiCallId: string; number: string | null; startedAt: Date | null }
export type InferReason =
  | "web_or_not_phone" | "hidden_number" | "no_start_time" | "no_candidate" | "several_candidates"
  | "competing_vapi_call" | "candidate_already_linked" | "single_match";
export interface InferResult {
  state: "linked" | "pending" | "ambiguous";
  method: "inferred" | null;
  pbxCallId: string | null;
  reason: InferReason;
  /** Identificadores de la centralita que han competido (para que una persona decida). */
  candidates?: string[];
}

/** ¿Es esta llamada de la centralita una pareja posible de la de Vapi? (mismo número, la asistente contestó, ventana de tiempo). */
function isCandidate(c: CallRow, v: VapiSide, aiExtension: string): boolean {
  if (c.direction !== "in") return false;
  if (digits(c.from) !== digits(v.number)) return false;
  const answeredByAi = c.answeredBy === aiExtension || c.attempts.some((a) => a.extension === aiExtension && a.outcome === "answered");
  if (!answeredByAi) return false;
  const t0 = c.answeredAt ?? c.startedAt;
  if (!t0 || !v.startedAt) return false;
  const dt = (v.startedAt.getTime() - new Date(t0).getTime()) / 1000;
  return Number.isFinite(dt) && dt >= -INFER_CLOCK_SKEW_SECONDS && dt <= INFER_WINDOW_SECONDS;
}

/**
 * @param v            la conversación de Vapi (solo telefónica).
 * @param pbxCalls     llamadas recientes de la centralita de ESTA empresa (solo lectura).
 * @param otherVapi    el resto de conversaciones telefónicas de Vapi de ESTA empresa en la misma franja (incluidas las ya vinculadas).
 * @param takenIds     identificadores de la centralita ya vinculados a una conversación distinta.
 */
export function inferLink(i: { origin: "web" | "phone" | "unknown"; v: VapiSide; pbxCalls: ReadonlyArray<CallRow>; otherVapi: ReadonlyArray<VapiSide>; takenIds?: ReadonlySet<string>; aiExtension: string }): InferResult {
  const none = (reason: InferReason, state: InferResult["state"] = "pending", candidates?: string[]): InferResult => ({ state, method: null, pbxCallId: null, reason, ...(candidates ? { candidates } : {}) });
  if (i.origin !== "phone") return none("web_or_not_phone");
  const num = i.v.number?.trim() ?? "";
  if (!num || HIDDEN.test(num) || digits(num).length < 6) return none("hidden_number");
  if (!i.v.startedAt || Number.isNaN(i.v.startedAt.getTime())) return none("no_start_time");

  const cands = i.pbxCalls.filter((c) => isCandidate(c, i.v, i.aiExtension));
  if (cands.length === 0) return none("no_candidate");
  if (cands.length > 1) return none("several_candidates", "ambiguous", cands.map((c) => c.key));
  const cand = cands[0];

  // Unicidad mutua: ninguna OTRA conversación de Vapi podría ser pareja de esa misma llamada de la centralita.
  const rivals = i.otherVapi.filter((o) => o.vapiCallId !== i.v.vapiCallId && isCandidate(cand, o, i.aiExtension));
  if (rivals.length > 0) return none("competing_vapi_call", "ambiguous", [cand.key]);
  if (i.takenIds?.has(cand.key)) return none("candidate_already_linked", "ambiguous", [cand.key]);
  return { state: "linked", method: "inferred", pbxCallId: cand.key, reason: "single_match" };
}
