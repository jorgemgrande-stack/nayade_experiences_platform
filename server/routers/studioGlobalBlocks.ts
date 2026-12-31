/**
 * studioGlobalBlocks.* — bloques globales de Elephant Studio (CAP-20): definidos una vez, insertados por referencia en N páginas.
 * Lógica en server/studioGlobalBlocksService.ts; datos de LA empresa de la petición (su propia base de datos), nunca de otra.
 * Permisos (sesión corporativa, server/internalTenants/studioPermissions.ts): leer y editar borradores = edición; publicar o retirar
 * (cambia la web en vivo) = publicación; eliminar = administración. El resto de sesiones: el permiso de siempre del panel.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { GLOBAL_ACCENTS, GLOBAL_CATEGORIES } from "../../shared/studio/globalBlocks";
import {
  GlobalBlocksError, createGlobal, deleteGlobal, discardGlobalDraft, getGlobal, globalScope, globalVersionPreview, globalVersions, listGlobals, publishGlobal,
  revertGlobalDraft, saveGlobalDraft, unlinkCopy, unpublishGlobal, type GlobalErrorCode,
} from "../studioGlobalBlocksService";
import { GlobalBlocksNotInstalled, sqlGlobalsRepo } from "../studioGlobalBlocksSqlRepo";

const CODES: Record<GlobalErrorCode, TRPCError["code"]> = {
  NOT_FOUND: "NOT_FOUND", INVALID: "BAD_REQUEST", CONFLICT: "CONFLICT", CONFIRM_REQUIRED: "PRECONDITION_FAILED", SCOPE_CHANGED: "PRECONDITION_FAILED", IN_USE: "PRECONDITION_FAILED", LIMIT: "BAD_REQUEST",
};

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof GlobalBlocksError) throw new TRPCError({ code: CODES[e.code], message: e.message, cause: e });
    if (e instanceof GlobalBlocksNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    const { PageBlocksError } = await import("../_core/pageBlocks");
    if (e instanceof PageBlocksError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    throw e;
  }
}

const actorOf = (user: { id?: number | string } | null | undefined) => ({ id: user?.id != null ? String(user.id) : null });
const id = z.number().int().positive();
const blocks = z.array(z.unknown()).max(40);
const confirm = z.number().int().min(0).max(100_000).optional();

export const studioGlobalBlocksRouter = router({
  /** Biblioteca de globales de esta empresa (con su uso, estado y el contenido para pintarlos en el lienzo y las miniaturas). */
  list: adminProcedure.query(() => call(() => listGlobals(sqlGlobalsRepo()))),
  get: adminProcedure.input(z.object({ id })).query(({ input }) => call(() => getGlobal(sqlGlobalsRepo(), input.id))),
  /** Vista previa del alcance: páginas publicadas y borradores afectados por un cambio global. */
  scope: adminProcedure.input(z.object({ id })).query(({ input }) => call(() => globalScope(sqlGlobalsRepo(), input.id))),
  versions: adminProcedure.input(z.object({ id })).query(({ input }) => call(() => globalVersions(sqlGlobalsRepo(), input.id))),
  versionPreview: adminProcedure.input(z.object({ id, versionNumber: z.number().int().positive() })).query(({ input }) => call(() => globalVersionPreview(sqlGlobalsRepo(), input.id, input.versionNumber))),

  create: adminProcedure
    .input(z.object({ name: z.string().max(300), description: z.string().max(600).nullish(), category: z.enum(GLOBAL_CATEGORIES).optional(), blocks }))
    .mutation(({ input, ctx }) => call(async () => {
      const r = await createGlobal(sqlGlobalsRepo(), actorOf(ctx.user), input);
      return { id: r.id, key: r.key, version: r.version };
    })),

  /** Guarda el BORRADOR (nunca cambia la web). `expectedVersion`: el contador que la persona tenía delante. */
  saveDraft: adminProcedure
    .input(z.object({ id, expectedVersion: z.number().int().min(0), blocks: blocks.optional(), name: z.string().max(300).optional(), description: z.string().max(600).nullish(), category: z.enum(GLOBAL_CATEGORIES).optional() }))
    .mutation(({ input, ctx }) => call(async () => {
      const { id: gid, ...rest } = input;
      const r = await saveGlobalDraft(sqlGlobalsRepo(), actorOf(ctx.user), { id: gid, ...rest });
      return { version: r.version };
    })),
  discardDraft: adminProcedure.input(z.object({ id })).mutation(({ input, ctx }) => call(async () => ({ version: (await discardGlobalDraft(sqlGlobalsRepo(), actorOf(ctx.user), input.id)).version }))),
  revert: adminProcedure.input(z.object({ id, versionNumber: z.number().int().positive() })).mutation(({ input, ctx }) => call(async () => ({ version: (await revertGlobalDraft(sqlGlobalsRepo(), actorOf(ctx.user), input.id, input.versionNumber)).version }))),

  /** Publicar refleja el contenido en las páginas ya publicadas que lo usan: exige confirmar el alcance (`confirmLivePages`). */
  publish: adminProcedure
    .input(z.object({ id, confirmLivePages: confirm, note: z.string().max(300).nullish() }))
    .mutation(({ input, ctx }) => call(async () => {
      const r = await publishGlobal(sqlGlobalsRepo(), actorOf(ctx.user), input);
      return { publishedVersion: r.publishedVersion, livePages: r.scope.livePages.length, draftPages: r.scope.draftPages.length };
    })),
  unpublish: adminProcedure
    .input(z.object({ id, confirmLivePages: confirm }))
    .mutation(({ input, ctx }) => call(async () => {
      const r = await unpublishGlobal(sqlGlobalsRepo(), actorOf(ctx.user), input);
      return { livePages: r.scope.livePages.length };
    })),
  remove: adminProcedure
    .input(z.object({ id, unlinkAll: z.boolean().optional(), confirmLivePages: confirm }))
    .mutation(({ input, ctx }) => call(async () => {
      const r = await deleteGlobal(sqlGlobalsRepo(), actorOf(ctx.user), input);
      return { unlinkedPages: new Set([...r.unlinked.published, ...r.unlinked.drafts]).size };
    })),

  /** «Desvincular»: devuelve el contenido vigente del global como copia independiente (con acento aplicado); el editor la pone en la página. */
  unlinkCopy: adminProcedure
    .input(z.object({ key: z.string().regex(/^[a-z0-9-]{1,64}$/), accent: z.enum(GLOBAL_ACCENTS).optional(), comp: z.object({ values: z.record(z.string(), z.string().max(600)).optional(), variant: z.string().max(40).optional(), stateKey: z.string().max(80).optional(), rows: z.record(z.string(), z.array(z.record(z.string(), z.string().max(600)).default({})).max(24)).optional() }).optional() }))
    .mutation(({ input }) => call(() => unlinkCopy(sqlGlobalsRepo(), input))),
});
