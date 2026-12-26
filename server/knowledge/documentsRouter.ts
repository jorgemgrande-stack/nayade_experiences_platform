/**
 * API tRPC de la biblioteca documental de Elephant Knowledge (`knowledge.documents.*`). Solo administradores de la empresa;
 * sin capacidad ni licencia propia. Subida limitada a 20 MB (base64). Sin antivirus activo el documento queda en
 * `pending_scan`: no se extrae ni se publica. La aprobación exige un nivel explícito.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { KNOWLEDGE_CHANNELS, KNOWLEDGE_LEVELS } from "../../shared/knowledge";
import { DocumentError, type DocumentService } from "./documents/service";
import { documentService } from "./documents/runtime";
import { DOCUMENT_LIMITS, type DocumentRecord } from "./documents/types";
import { KnowledgeError } from "./service";
import { KnowledgeNotInstalled } from "./store";

const CODES: Record<DocumentError["code"], TRPCError["code"]> = { invalid: "BAD_REQUEST", not_found: "NOT_FOUND", conflict: "CONFLICT", too_large: "PAYLOAD_TOO_LARGE", unsupported: "BAD_REQUEST" };

async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DocumentError) throw new TRPCError({ code: CODES[e.code], message: e.message });
    if (e instanceof KnowledgeError) throw new TRPCError({ code: e.code === "not_found" ? "NOT_FOUND" : e.code === "forbidden" ? "FORBIDDEN" : "BAD_REQUEST", message: e.message });
    if (e instanceof KnowledgeNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

/** Vista pública del documento: nunca expone la clave interna del archivo. */
const view = (r: DocumentRecord) => ({
  id: r.id, name: r.name, mime: r.mime, size: r.size, state: r.state, reason: r.reason, sections: r.sections, entries: r.entryIds.length,
  createdAt: r.createdAt, updatedAt: r.updatedAt, reviewedBy: r.reviewedBy,
});

const id = z.number().int().positive();
const svc = (): DocumentService => documentService();
const MAX_B64 = Math.ceil((DOCUMENT_LIMITS.maxBytes * 4) / 3) + 8;

export const documentsRouter = router({
  list: adminProcedure.query(() => handle(async () => (await svc().list()).map(view))),
  upload: adminProcedure
    .input(z.object({ name: z.string().min(1).max(200), dataBase64: z.string().min(1).max(MAX_B64), mime: z.string().max(120).nullish() }))
    .mutation(({ ctx, input }) => handle(async () => {
      const data = Buffer.from(input.dataBase64, "base64");
      const r = await svc().register({ name: input.name, data, declaredMime: input.mime ?? null, actor: ctx.user.id });
      const doc = r.duplicate ? await svc().get(r.id) : await svc().process(r.id);
      return { ...view(doc), duplicate: r.duplicate };
    })),
  preview: adminProcedure.input(z.object({ id })).query(({ input }) => handle(async () => svc().preview(input.id))),
  approve: adminProcedure
    .input(z.object({ id, level: z.enum(KNOWLEDGE_LEVELS), channels: z.array(z.enum(KNOWLEDGE_CHANNELS)).optional(), excludeSections: z.array(z.number().int().min(0)).max(DOCUMENT_LIMITS.maxSections).optional() }))
    .mutation(({ ctx, input }) => handle(async () => view(await svc().approve(input.id, ctx.user.id, { level: input.level, channels: input.channels, excludeSections: input.excludeSections })))),
  reject: adminProcedure.input(z.object({ id })).mutation(({ ctx, input }) => handle(async () => view(await svc().reject(input.id, ctx.user.id)))),
  revoke: adminProcedure.input(z.object({ id })).mutation(({ ctx, input }) => handle(async () => view(await svc().revoke(input.id, ctx.user.id)))),
  /** Reanaliza un documento en espera (p. ej. cuando el antivirus ya está disponible). Sin antivirus sigue en pending_scan. */
  process: adminProcedure.input(z.object({ id })).mutation(({ input }) => handle(async () => view(await svc().process(input.id, { force: true })))),
  retry: adminProcedure.input(z.object({ id })).mutation(({ input }) => handle(async () => view(await svc().retry(input.id)))),
});
