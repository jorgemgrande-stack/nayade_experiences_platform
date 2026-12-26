/**
 * «Mejoras sugeridas» (namespace `knowledge.improvements`). Solo administradores. Ninguna de estas acciones publica ni
 * clasifica conocimiento: aprobar crea una entrada nueva pendiente de revisión y sin clasificar.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { ImprovementsNotInstalled, ImprovementsService, IMPROVEMENT_STATES, IMPROVEMENT_TYPES, signalsFlagOn } from "./learning/improvements";
import { TenantDbImprovementStore } from "./learning/sqlStore";
import { knowledgeService } from "./runtime";
import { KnowledgeError } from "./service";
import { KnowledgeNotInstalled, TenantDbKnowledgeStore } from "./store";

const CODES: Record<KnowledgeError["code"], TRPCError["code"]> = { invalid_input: "BAD_REQUEST", not_found: "NOT_FOUND", forbidden: "FORBIDDEN" };
async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof KnowledgeError) throw new TRPCError({ code: CODES[e.code], message: e.message });
    if (e instanceof ImprovementsNotInstalled || e instanceof KnowledgeNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

let svc: ImprovementsService | null = null;
const service = () => (svc ??= new ImprovementsService({ store: new TenantDbImprovementStore(), knowledge: knowledgeService(), entries: new TenantDbKnowledgeStore(), signals: null, signalsEnabled: () => signalsFlagOn() }));

const id = z.number().int().positive();
const text = (max: number) => z.string().max(max + 200);

export const improvementsRouter = router({
  /** Estado honesto de la generación desde conversaciones: bandera apagada y sin lector real de conversaciones. */
  status: adminProcedure.query(() => ({ signalsFlag: signalsFlagOn(), signalsReader: false })),
  counts: adminProcedure.query(() => handle(() => service().counts())),
  list: adminProcedure
    .input(z.object({ type: z.enum(IMPROVEMENT_TYPES).optional(), state: z.enum(IMPROVEMENT_STATES).optional() }).optional())
    .query(({ input }) => handle(() => service().list(input ?? {}))),
  audit: adminProcedure.input(z.object({ id })).query(({ input }) => handle(() => service().audit(input.id))),
  analyze: adminProcedure.mutation(({ ctx }) => handle(() => service().analyze(ctx.user.id))),
  refreshFromSignals: adminProcedure.mutation(({ ctx }) => handle(() => service().refreshFromSignals({ since: Date.now() - 30 * 86_400_000, until: Date.now() }, ctx.user.id))),
  propose: adminProcedure
    .input(z.object({ title: text(200), question: text(300).nullish(), detail: text(2000).nullish(), lang: z.string().max(8).nullish() }))
    .mutation(({ ctx, input }) => handle(() => service().propose(input, ctx.user.id))),
  edit: adminProcedure
    .input(z.object({ id, title: text(200), question: text(300).nullish(), detail: text(2000).nullish() }))
    .mutation(({ ctx, input }) => handle(() => service().edit(input.id, input, ctx.user.id))),
  approve: adminProcedure
    .input(z.object({ id, question: z.string().min(1).max(500), answer: z.string().min(1).max(2200), lang: z.string().max(8).nullish() }))
    .mutation(({ ctx, input }) => handle(() => service().approve(input.id, input, ctx.user.id))),
  dismiss: adminProcedure.input(z.object({ id })).mutation(({ ctx, input }) => handle(() => service().dismiss(input.id, ctx.user.id))),
});
