/** «Guía de comportamiento» y casos de entrenamiento (`knowledge.guide`). Solo administradores de la empresa. */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { CASE_LIMITS, EVAL_LIMITS, EVAL_SOURCES, GUIDE_ASSISTANTS } from "../../shared/knowledgeGuide";
import { EvaluationService } from "./evaluation";
import { assistantLicensed, assistantReply } from "./evaluationRuntime";
import { getTenantIdOrDefault } from "../_core/tenant";
import { GuideService } from "./guide";
import { KnowledgeError } from "./service";
import { KnowledgeNotInstalled, TenantDbKnowledgeStore } from "./store";

const CODES: Record<KnowledgeError["code"], TRPCError["code"]> = { invalid_input: "BAD_REQUEST", not_found: "NOT_FOUND", forbidden: "FORBIDDEN" };
async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof KnowledgeError) throw new TRPCError({ code: CODES[e.code], message: e.message });
    if (e instanceof KnowledgeNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

/** El almacén resuelve la base de datos de la empresa en curso en cada llamada. */
const svc = () => new GuideService(new TenantDbKnowledgeStore());

const evaluation = () => new EvaluationService(svc(), assistantReply, getTenantIdOrDefault());

const source = z.enum(EVAL_SOURCES);
const assistant = z.enum(GUIDE_ASSISTANTS);
const lang = z.enum(["es", "de"]).optional();
const version = z.number().int().min(0);
const id = z.number().int().positive();

export const guideRouter = router({
  get: adminProcedure.input(z.object({ assistant, lang })).query(({ input }) => handle(() => svc().overview(input.assistant, input.lang))),
  generate: adminProcedure.input(z.object({ assistant, lang, overwrite: z.boolean().optional(), expectedVersion: version }))
    .mutation(({ ctx, input }) => handle(() => svc().generate(input.assistant, input, ctx.user.id))),
  save: adminProcedure.input(z.object({ assistant, content: z.string().max(8200), expectedVersion: version }))
    .mutation(({ ctx, input }) => handle(() => svc().saveDraft(input.assistant, input.content, input.expectedVersion, ctx.user.id))),
  approve: adminProcedure.input(z.object({ assistant, expectedVersion: version, acceptForbidden: z.boolean().optional() }))
    .mutation(({ ctx, input }) => handle(() => svc().approve(input.assistant, input.expectedVersion, ctx.user.id, input.acceptForbidden))),
  restore: adminProcedure.input(z.object({ assistant, version: id, expectedVersion: version }))
    .mutation(({ ctx, input }) => handle(() => svc().restore(input.assistant, input.version, ctx.user.id, input.expectedVersion))),
  setApplied: adminProcedure.input(z.object({ assistant, on: z.boolean() }))
    .mutation(({ ctx, input }) => handle(async () => {
      // Encender exige el producto del canal: probar sin él es solo una demostración. Apagar se puede siempre
      if (input.on && !(await assistantLicensed(input.assistant))) throw new KnowledgeError("forbidden", "Para activar la guía en este asistente hay que contratar su producto. Mientras tanto puedes probarlo como demostración.");
      return svc().setApplied(input.assistant, input.on, ctx.user.id);
    })),
  /** Si es false, las pruebas de este asistente son una demostración. */
  licensed: adminProcedure.input(z.object({ assistant })).query(({ input }) => handle(() => assistantLicensed(input.assistant))),
  cases: adminProcedure.query(() => handle(() => svc().cases())),
  saveCase: adminProcedure
    .input(z.object({
      id: id.nullish(), title: z.string().max(CASE_LIMITS.titleMax + 50), customerSays: z.string().max(CASE_LIMITS.customerMax + 50),
      expected: z.string().max(CASE_LIMITS.expectedMax + 100), mustNotSay: z.array(z.string().max(CASE_LIMITS.phraseMax + 50)).max(50), assistants: z.array(assistant),
    }))
    .mutation(({ ctx, input }) => handle(() => svc().saveCase(input, ctx.user.id))),
  /** Pasa un caso (o hasta `EVAL_LIMITS.casesPerRun` desde `offset`) por la IA. Mutación: consume créditos; no guarda nada. */
  evaluate: adminProcedure.input(z.object({ assistant, source, caseId: id.optional(), offset: z.number().int().min(0).max(10_000).optional() }))
    .mutation(({ input }) => handle(() => evaluation().runCases(input.assistant, input.source, input))),
  /** Conversación de prueba escrita a mano: el navegador envía los turnos; el servidor no los guarda. */
  converse: adminProcedure
    .input(z.object({
      assistant, source,
      turns: z.array(z.object({ role: z.enum(["customer", "assistant"]), text: z.string().min(1).max(EVAL_LIMITS.replyChars) })).min(1).max(EVAL_LIMITS.customerTurns * 2 - 1),
    }))
    .mutation(({ input }) => handle(() => evaluation().converse(input.assistant, input.source, input.turns))),
  removeCase: adminProcedure.input(z.object({ id })).mutation(({ ctx, input }) => handle(() => svc().removeCase(input.id, ctx.user.id))),
});
