/**
 * Contrato de señales agregables para «Mejoras sugeridas». NO se implementa aquí ninguna lectura de conversaciones reales:
 * el lector real (futuro, revisado aparte) deberá cumplir este puerto y entregar solo lo mínimo.
 *
 * Dato que falta hoy (ver PROPUESTA_ESQUEMA.md): `whatsapp_ai_log` guarda el resultado (outcome) pero NO la pregunta del
 * cliente; la pregunta está en `whatsapp_messages` enlazada por message_id. El lector real tendría que hacer ese enlace y
 * devolver `text` ya sin identificadores, con `actorKey` pseudonimizado (nunca el teléfono).
 */
export type SignalKind = "ai_outcome" | "insufficient_query";

export interface QuestionSignal {
  kind: SignalKind;
  /** Para `ai_outcome`: valor de AI_LOG_OUTCOMES (shared/whatsappCloud.ts). */
  outcome: string | null;
  /** Texto de la pregunta del cliente (puede venir null si el origen no lo conserva: entonces no sirve para proponer). */
  text: string | null;
  /** Identificador pseudónimo e irreversible del interlocutor (hash con sal por empresa). Solo sirve para contar distintos. */
  actorKey: string;
  at: number;
  lang?: string | null;
}

export interface SignalWindow { since: number; until: number; limit?: number }

export interface SignalReader {
  read(w: SignalWindow): Promise<QuestionSignal[]>;
}

/** Lector en memoria para pruebas y simulaciones. */
export class MemorySignalReader implements SignalReader {
  constructor(private readonly rows: QuestionSignal[]) {}
  async read(w: SignalWindow): Promise<QuestionSignal[]> {
    return this.rows.filter((r) => r.at >= w.since && r.at <= w.until).slice(0, w.limit ?? 5000);
  }
}

/**
 * Qué resultados indican hueco de conocimiento:
 *  - handoff_ai: la IA no supo responder y pasó a una persona (señal fuerte).
 *  - discarded: una persona descartó la sugerencia de la IA (señal débil: pudo ser incorrecta o innecesaria).
 *  - insufficient_query (kind): recuperación sin evidencia suficiente.
 * NO son hueco de conocimiento: handoff_asked (el cliente pidió una persona), handoff_limit, skipped_* (horario, cupo,
 * créditos, ventana), sent/suggested (fueron bien), error.
 */
export const GAP_OUTCOMES: readonly string[] = ["handoff_ai", "discarded"];

export function isGapSignal(s: QuestionSignal): boolean {
  return s.kind === "insufficient_query" || (s.kind === "ai_outcome" && s.outcome != null && GAP_OUTCOMES.includes(s.outcome));
}
