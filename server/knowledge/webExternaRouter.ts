/**
 * API tRPC de la fuente «web_externa» (`knowledge.webExterna.*`). Solo administradores; sin licencia. Previsualizar, importar y
 * resincronizar exigen la bandera ES_KNOWLEDGE_WEB_IMPORT (apagada por defecto) y acción explícita del administrador.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { KnowledgeNotInstalled } from "./store";
import { webExternaService } from "./sources/webExterna/runtime";
import { WebExternaError } from "./sources/webExterna/service";

const CODES: Record<WebExternaError["code"], TRPCError["code"]> = {
  flag_off: "PRECONDITION_FAILED", not_configured: "PRECONDITION_FAILED", source_disabled: "PRECONDITION_FAILED", rate_limited: "TOO_MANY_REQUESTS", invalid: "BAD_REQUEST", ownership_required: "BAD_REQUEST",
};
async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (e instanceof WebExternaError) throw new TRPCError({ code: CODES[e.code], message: e.message, cause: e });
    if (e instanceof KnowledgeNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}
const urls = z.array(z.string().url().max(500)).min(1).max(50);
const svc = () => webExternaService();

export const webExternaRouter = router({
  status: adminProcedure.query(() => handle(() => svc().status())),
  configure: adminProcedure
    .input(z.object({ domain: z.string().min(3).max(253), subdomains: z.array(z.string().max(253)).max(5).optional(), confirmOwnership: z.boolean(), maxPages: z.number().int().min(1).max(50).optional(), maxDepth: z.number().int().min(0).max(3).optional() }))
    .mutation(({ ctx, input }) => handle(() => svc().configure(input, ctx.user.id))),
  /** Lectura en seco: muestra qué se importaría; no crea entradas. */
  preview: adminProcedure.mutation(({ ctx }) => handle(() => svc().preview(ctx.user.id))),
  /** Importa solo las páginas elegidas (pendientes de revisión y sin clasificar). Requiere la fuente activada. */
  importPages: adminProcedure.input(z.object({ urls })).mutation(({ ctx, input }) => handle(() => svc().apply(input.urls, ctx.user.id))),
  resync: adminProcedure.mutation(({ ctx }) => handle(() => svc().resync(ctx.user.id))),
  retire: adminProcedure.input(z.object({ urls })).mutation(({ ctx, input }) => handle(() => svc().retire(input.urls, ctx.user.id))),
});
