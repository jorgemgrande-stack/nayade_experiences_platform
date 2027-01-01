/**
 * Conversaciones de entrenamiento y evaluación: pasa casos guardados o una conversación escrita a mano por el mismo prompt
 * que usaría el asistente, con la guía aprobada o el borrador. No guarda nada y no envía nada a ningún cliente; el único
 * tercero es la IA central. Lo confidencial no se envía y cada respuesta se revisa antes de enseñarla.
 */
import {
  EVAL_LIMITS, confidentialLeaks, forbiddenPhrases,
  type EvalCaseResult, type EvalOutcome, type EvalSource, type EvalTurn, type EvaluationReply, type GuideAssistant, type TrainingCase,
} from "../../shared/knowledgeGuide";
import { isAiExhausted } from "../ai/credits";
import type { GuideService } from "./guide";
import { KnowledgeError } from "./service";

export type AssistantReply = (assistant: GuideAssistant, turns: EvalTurn[], guide: string) => Promise<EvaluationReply>;

/** Pasado este tiempo no se empiezan más casos: se devuelven los hechos y desde dónde seguir. */
export const RUN_BUDGET_MS = 60_000;

const invalid = (m: string) => new KnowledgeError("invalid_input", m);
/** Una evaluación a la vez por empresa (en este proceso): dos pulsaciones no duplican el gasto. */
const running = new Set<string>();

type Context = Awaited<ReturnType<GuideService["evaluationContext"]>>;

const none = (status: EvalOutcome["status"], leaks: EvalOutcome["leaks"] = []): EvalOutcome => ({ status, reply: null, guideApplied: false, forbidden: [], leaks });

export class EvaluationService {
  constructor(
    private readonly guides: Pick<GuideService, "evaluationContext">,
    private readonly ask: AssistantReply,
    private readonly tenant: string,
    private readonly now: () => number = Date.now,
  ) {}

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (running.has(this.tenant)) throw invalid("Ya hay una prueba en marcha. Espera a que termine.");
    running.add(this.tenant);
    try { return await fn(); } finally { running.delete(this.tenant); }
  }

  /** `phrases`: casos cuyas frases de «no debe decir» se buscan en la respuesta. */
  private async one(ctx: Context, assistant: GuideAssistant, turns: EvalTurn[], phrases: readonly TrainingCase[]): Promise<EvalOutcome> {
    let r: EvaluationReply;
    try {
      r = await this.ask(assistant, turns, ctx.guide);
    } catch (e) {
      if (isAiExhausted(e)) return none("no_credits");
      return none((e as Error)?.name === "AiUnavailableError" ? "ai_unavailable" : "error");
    }
    if (r.kind === "blocked") return none("blocked");
    if (!r.reply) return none("error");
    return {
      status: r.kind === "handoff" ? "handoff" : "answered",
      reply: r.reply,
      guideApplied: r.guideApplied,
      forbidden: forbiddenPhrases(r.reply, phrases, assistant),
      leaks: confidentialLeaks(r.reply, ctx.entries),
    };
  }

  runCases(assistant: GuideAssistant, source: EvalSource, o: { caseId?: number; offset?: number } = {}) {
    return this.exclusive(async () => {
      const ctx = await this.guides.evaluationContext(assistant, source);
      const offset = o.caseId != null ? 0 : (o.offset ?? 0);
      const cases = o.caseId != null ? ctx.cases.filter((c) => c.id === o.caseId) : ctx.cases.slice(offset, offset + EVAL_LIMITS.casesPerRun);
      if (o.caseId != null && !cases.length) throw new KnowledgeError("not_found", "No existe ese caso para este asistente.");
      const started = this.now();
      const results: EvalCaseResult[] = [];
      let stopped = false;
      for (const c of cases) {
        if (stopped || (results.length && this.now() - started > RUN_BUDGET_MS)) break;
        const head = { caseId: c.id, title: c.title, customerSays: c.customerSays, expected: c.expected };
        const text = c.customerSays.slice(0, EVAL_LIMITS.customerChars);
        // Algo puede haberse marcado como confidencial después de guardar el caso
        const leaks = confidentialLeaks(text, ctx.entries);
        const outcome = leaks.length ? none("case_confidential", leaks) : await this.one(ctx, assistant, [{ role: "customer", text }], [c]);
        results.push({ ...head, ...outcome });
        // Sin IA no tiene sentido seguir intentándolo con los demás
        stopped = outcome.status === "no_credits" || outcome.status === "ai_unavailable";
      }
      const done = offset + results.length;
      return { results, total: ctx.cases.length, nextOffset: o.caseId == null && !stopped && done < ctx.cases.length ? done : null };
    });
  }

  converse(assistant: GuideAssistant, source: EvalSource, turns: EvalTurn[]): Promise<EvalOutcome> {
    const customer = turns.filter((t) => t.role === "customer");
    if (turns[turns.length - 1]?.role !== "customer" || turns.some((t) => !t.text.trim())) throw invalid("Escribe lo que dice el cliente.");
    if (customer.length > EVAL_LIMITS.customerTurns) throw invalid(`La conversación de prueba admite ${EVAL_LIMITS.customerTurns} mensajes del cliente. Empieza otra.`);
    if (customer.some((t) => t.text.length > EVAL_LIMITS.customerChars)) throw invalid(`Cada mensaje admite ${EVAL_LIMITS.customerChars} caracteres.`);
    if (turns.some((t) => t.text.length > EVAL_LIMITS.replyChars)) throw invalid("La conversación es demasiado larga. Empieza otra.");
    return this.exclusive(async () => {
      const ctx = await this.guides.evaluationContext(assistant, source);
      // Los turnos vienen del navegador: ni lo escrito ni lo devuelto sale hacia la IA con datos confidenciales
      const leaks = confidentialLeaks(turns.map((t) => t.text).join("\n"), ctx.entries);
      if (leaks.length) throw invalid(`La conversación contiene información confidencial de ${leaks.map((l) => `«${l.title}» (${l.fragment})`).join(", ")}. No se ha enviado: empieza otra.`);
      return this.one(ctx, assistant, turns, ctx.cases);
    });
  }
}
