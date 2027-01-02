/**
 * «Reglas comerciales» (`knowledge.discounts`). Solo administradores de la empresa: es la única salida de las cifras. La prueba
 * enseña además qué oiría el asistente; no cuenta para los topes contra el sondeo.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { DISCOUNT_MODES, RULE_LIMITS, RULE_SCOPES } from "../../shared/commercialRules";
import { DISCOUNT_SENTENCES } from "./discountDecision";
import { DiscountRuleService } from "./discountRules";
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

const svc = () => new DiscountRuleService(new TenantDbKnowledgeStore());
const id = z.number().int().positive();
const optionalNumber = z.number().finite().nullable();

export const discountRouter = router({
  get: adminProcedure.query(() => handle(async () => {
    const book = await svc().book();
    return book ? { available: true as const, ...book } : { available: false as const };
  })),
  save: adminProcedure
    .input(z.object({
      id: id.nullish(), expectedVersion: z.number().int().min(0).optional(), name: z.string().max(RULE_LIMITS.nameMax + 50), scope: z.enum(RULE_SCOPES),
      target: z.string().max(RULE_LIMITS.targetMax + 50).nullable(), minQuantity: optionalNumber, minAmount: optionalNumber,
      maxPercent: z.number().finite(), autoPercent: z.number().finite(), active: z.boolean(),
    }))
    .mutation(({ ctx, input }) => handle(() => svc().save(input, ctx.user.id))),
  remove: adminProcedure.input(z.object({ id })).mutation(({ ctx, input }) => handle(() => svc().remove(input.id, ctx.user.id))),
  setMode: adminProcedure.input(z.object({ mode: z.enum(DISCOUNT_MODES) })).mutation(({ ctx, input }) => handle(() => svc().setMode(input.mode, ctx.user.id))),
  test: adminProcedure
    .input(z.object({
      percent: z.number().finite(), product: z.string().max(200).nullish(), category: z.string().max(200).nullish(),
      quantity: optionalNumber.optional(), amount: optionalNumber.optional(), lang: z.enum(["es", "de"]).optional(),
    }))
    .mutation(({ input }) => handle(async () => {
      const r = await svc().evaluate(input);
      const heard = r.mode === "decide" ? r.outcome : "needs_person";
      return { ...r, heard, message: DISCOUNT_SENTENCES[input.lang ?? "es"][heard] };
    })),
});
