/**
 * Elephant IA: créditos de IA por empresa (oferta aprobada por Dirección el 15/12/2026).
 *
 * Una sola bolsa al mes para todas las funciones de IA de texto (WhatsApp, recepción, copiloto…). Toda empresa tiene
 * `AI_INCLUDED_CREDITS`; un tramo de Elephant IA sube el cupo con una MARCA (`ai-credits-<n>`) que viaja con la
 * licencia. Con la clave de IA propia de la empresa no se consumen créditos.
 */
export const AI_INCLUDED_CREDITS = 500;

/**
 * Un crédito equivale a una respuesta corriente de WhatsApp. Se calcula con los tokens reales: la salida pesa cuatro
 * veces la entrada (como su precio en el proveedor) y cada llamada cuesta al menos 1 crédito.
 */
export const AI_CREDIT_WEIGHTED_TOKENS = 5000;
export const AI_OUTPUT_WEIGHT = 4;

export function aiCreditsFor(promptTokens: number, completionTokens: number): number {
  const weighted = Math.max(0, promptTokens) + AI_OUTPUT_WEIGHT * Math.max(0, completionTokens);
  return Math.max(1, Math.ceil(weighted / AI_CREDIT_WEIGHTED_TOKENS));
}

export const AI_CREDIT_MARK_PREFIX = "ai-credits-";
export const aiCreditMark = (credits: number) => `${AI_CREDIT_MARK_PREFIX}${credits}`;

type Grant = { capabilityId: string; status: string; validUntil: number | null };

/** Créditos al mes del tramo contratado; null = sin tramo (los incluidos). */
export function planAiCredits(grants: readonly Grant[], now: number): number | null {
  const n = grants
    .filter((g) => g.capabilityId.startsWith(AI_CREDIT_MARK_PREFIX) && g.status !== "cancelled" && g.status !== "contracted" && (g.validUntil === null || g.validUntil > now))
    .map((g) => Number(g.capabilityId.slice(AI_CREDIT_MARK_PREFIX.length)))
    .filter((v) => Number.isInteger(v) && v > 0);
  return n.length ? Math.max(...n) : null;
}

export const AI_EXHAUSTED_MESSAGE =
  "Se han agotado los créditos de IA de este mes. Los mensajes siguen llegando y tu equipo puede responderlos. La IA vuelve el día 1 o al ampliar Elephant IA.";

export interface AiCreditStatus {
  /** `own`: la empresa usa su propia clave; no hay cupo. */
  source: "platform" | "own";
  used: number;
  limit: number | null;
  /** Primer día del mes siguiente (ISO), cuando se renueva la bolsa. */
  resetsAt: string;
}
