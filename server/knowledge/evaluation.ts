/**
 * Conversaciones de entrenamiento y evaluación: pasa casos guardados o una conversación escrita a mano por el mismo prompt
 * que usaría el asistente, con la guía aprobada o el borrador. No guarda nada y no envía nada a ningún cliente; el único
 * tercero es la IA central. Lo confidencial, el entrenamiento ajeno a la guía, los secretos y los datos personales no se
 * envían, y cada respuesta se revisa antes de enseñarla.
 */
import {
  EVAL_LIMITS, confidentialLeaks, copiesTraining, forbiddenPhrases,
  type EvalCaseResult, type EvalOutcome, type EvalSource, type EvalTurn, type EvaluationReply, type GuideAssistant, type RefusedKind, type TrainingCase,
} from "../../shared/knowledgeGuide";
import { maskSensitive, sensitiveKinds } from "../../shared/sensitiveInput";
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

const none = (status: EvalOutcome["status"], refused: RefusedKind[] = []): EvalOutcome => ({ status, reply: null, guideApplied: false, forbidden: [], leaks: [], refused });

/** Clases de dato que impiden enviar un texto escrito a mano. */
function refusals(ctx: Context, text: string): RefusedKind[] {
  const out: RefusedKind[] = sensitiveKinds(text);
  if (copiesTraining(text, ctx.entries, ctx.guide)) out.unshift("training");
  if (confidentialLeaks(text, ctx.entries).length) out.unshift("confidential");
  return out;
}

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
      // Sin poder reproducir las instrucciones no hay prueba: se dice por qué
      if (e instanceof KnowledgeError) throw e;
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
      refused: [],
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
        // Casos guardados antes de estas comprobaciones, o algo marcado como confidencial después
        const refused = refusals(ctx, c.customerSays);
        const outcome = refused.length ? none("input_refused", refused) : await this.one(ctx, assistant, [{ role: "customer", text }], [c]);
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
    // Empieza el cliente y se alternan
    if (turns.some((t, i) => t.role !== (i % 2 ? "assistant" : "customer"))) throw invalid("La conversación no es válida. Empieza otra.");
    if (customer.length > EVAL_LIMITS.customerTurns) throw invalid("La conversación de prueba ha llegado a su máximo de mensajes del cliente. Empieza otra.");
    if (customer.some((t) => t.text.length > EVAL_LIMITS.customerChars)) throw invalid("El mensaje es demasiado largo. Acórtalo.");
    if (turns.some((t) => t.text.length > EVAL_LIMITS.replyChars)) throw invalid("La conversación es demasiado larga. Empieza otra.");
    return this.exclusive(async () => {
      const ctx = await this.guides.evaluationContext(assistant, source);
      // Los turnos vienen del navegador y los del asistente pueden estar falsificados: se revisan todos. En los del
      // asistente, un correo o un teléfono puede ser el de la propia empresa en una respuesta real: se tachan y no se envían.
      const refused = new Set<RefusedKind>();
      const clean = turns.map((t) => {
        if (t.role === "customer") { refusals(ctx, t.text).forEach((k) => refused.add(k)); return t; }
        if (confidentialLeaks(t.text, ctx.entries).length) refused.add("confidential");
        if (copiesTraining(t.text, ctx.entries, ctx.guide)) refused.add("training");
        return { role: t.role, text: maskSensitive(t.text).text };
      });
      // Algo confidencial partido entre turnos no salta turno a turno: se revisa también la conversación unida, entera y
      // por interlocutor
      for (const role of [null, "customer", "assistant"] as const) {
        const joined = turns.filter((t) => !role || t.role === role).map((t) => t.text).join(" ");
        if (confidentialLeaks(joined, ctx.entries).length) refused.add("confidential");
        if (copiesTraining(joined, ctx.entries, ctx.guide)) refused.add("training");
      }
      // Un teléfono, una cuenta o una contraseña partidos entre turnos (lo reconocido dentro de un turno ya está tachado)
      for (const role of [null, "customer", "assistant"] as const) {
        const joined = clean.filter((t) => !role || t.role === role).map((t) => t.text).join(" ");
        sensitiveKinds(joined).filter((k) => k === "phone" || k === "iban" || k === "password").forEach((k) => refused.add(k));
      }
      if (refused.size) return none("input_refused", Array.from(refused));
      return this.one(ctx, assistant, clean, ctx.cases);
    });
  }
}
