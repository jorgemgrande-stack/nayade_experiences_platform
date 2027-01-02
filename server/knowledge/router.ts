/**
 * API tRPC de Elephant Knowledge («Conocimiento de mi empresa», namespace `knowledge`). Sin SKU ni licencia propia: es una
 * función incluida en las soluciones con IA; el derecho (shared/knowledgeAccess.ts) lo aplica el guardián de capacidades.
 * Gestión: administradores de la empresa. Basta el módulo contratado, aunque el asistente no esté configurado ni activo.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { KNOWLEDGE_CHANNELS, KNOWLEDGE_CHANNEL_MODES, KNOWLEDGE_KINDS, KNOWLEDGE_LEVELS, KNOWLEDGE_LIMITS, KNOWLEDGE_STATUSES, KNOWLEDGE_USES } from "../../shared/knowledge";
import { listConsumerFlags, setConsumerFlag } from "./consumerFlags";
import { documentsRouter } from "./documentsRouter";
import { contractedConsumers } from "./rights";
import { webExternaRouter } from "./webExternaRouter";
import { guideRouter } from "./guideRouter";
import { discountRouter } from "./discountRouter";
import { improvementsRouter } from "./improvementsRouter";
import { KNOWLEDGE_CONSUMERS, knowledgeFlags, type KnowledgeFlags } from "./flags";
import { getTenantIdOrDefault } from "../_core/tenant";
import { knowledgeService } from "./runtime";
import { dbUsageStore, monthlyCap } from "./semantic/meter";
import { semanticAvailable } from "./semantic/runtime";
import { readSemanticAudit, readSemanticSetting, writeSemanticSetting } from "./semantic/setting";
import { KnowledgeError } from "./service";
import { KnowledgeNotInstalled, TenantDbKnowledgeStore } from "./store";
import { TenantDbStudioReader } from "./sources/studio";
import { TenantDbCatalogReader, syncCatalog } from "./sources/catalog";
import { TenantDbCompanyReader, syncCompany } from "./sources/company";
import { TenantDbCollectionsReader, TenantDbGlobalBlocksReader, TenantDbOwnCatalogReader, syncStudioCatalog, syncStudioCollections, syncStudioGlobal } from "./sources/studioContenido";
import { syncStudio } from "./sync";

const CODES: Record<KnowledgeError["code"], TRPCError["code"]> = { invalid_input: "BAD_REQUEST", not_found: "NOT_FOUND", forbidden: "FORBIDDEN" };

async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof KnowledgeError) throw new TRPCError({ code: CODES[e.code], message: e.message });
    if (e instanceof KnowledgeNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

const id = z.number().int().positive();
const level = z.enum(KNOWLEDGE_LEVELS);
const draft = z.object({
  usage: z.enum(KNOWLEDGE_USES).optional(),
  kind: z.enum(KNOWLEDGE_KINDS),
  title: z.string().max(KNOWLEDGE_LIMITS.titleMax + 50),
  question: z.string().max(KNOWLEDGE_LIMITS.questionMax + 50).nullish(),
  answer: z.string().max(KNOWLEDGE_LIMITS.answerMax + 100).nullish(),
  content: z.string().max(KNOWLEDGE_LIMITS.contentMax + 200).nullish(),
  category: z.string().max(120).nullish(),
  lang: z.string().max(8).nullish(),
  tags: z.array(z.string().max(80)).max(30).optional(),
  level: level.nullish(),
  channels: z.array(z.enum(KNOWLEDGE_CHANNELS)).optional(),
  channelMode: z.enum(KNOWLEDGE_CHANNEL_MODES).optional(),
  url: z.string().max(500).nullish(),
  priority: z.number().int().min(-3).max(3).optional(),
  validFrom: z.number().int().nullish(),
  validUntil: z.number().int().nullish(),
});

const svc = () => knowledgeService();

/** Estado REAL de la conexión del canal con este conocimiento (bandera del asistente). El chat web lo sirve Reception AI (misma bandera «reception», canal web_chat). */
export function channelIntegration(channel: (typeof KNOWLEDGE_CHANNELS)[number], flags: KnowledgeFlags): "connected" | "flag_off" | "not_available" {
  const f = channel === "whatsapp" ? flags.whatsapp : (channel === "voice" || channel === "web_chat") ? flags.reception : channel === "copilot" ? flags.copilot : null;
  return f == null ? "not_available" : f ? "connected" : "flag_off";
}

const AUTO_SOURCES = ["catalog", "company", "studio_collections", "studio_catalog", "studio_global"] as const;
type AutoSource = (typeof AUTO_SOURCES)[number];
function runAutoSource(source: AutoSource, mode: "preview" | "apply", actor?: number) {
  const store = new TenantDbKnowledgeStore();
  switch (source) {
    case "catalog": return syncCatalog({ store, reader: new TenantDbCatalogReader(), mode, actor });
    case "company": return syncCompany({ store, reader: new TenantDbCompanyReader(), mode, actor });
    case "studio_collections": return syncStudioCollections({ store, reader: new TenantDbCollectionsReader(), mode, actor });
    case "studio_catalog": return syncStudioCatalog({ store, reader: new TenantDbOwnCatalogReader(), mode, actor });
    case "studio_global": return syncStudioGlobal({ store, reader: new TenantDbGlobalBlocksReader(), mode, actor });
  }
}

export const knowledgeRouter = router({
  documents: documentsRouter,
  webExterna: webExternaRouter,
  guide: guideRouter,
  discounts: discountRouter,
  /** Asistentes que pueden usar el conocimiento en ESTA empresa (todo apagado por defecto; reversible; auditado). */
  /** Vista previa SOLO LECTURA de la transición del conocimiento histórico de Reception (no escribe nada; aplicar queda sin exponer hasta autorización de Dirección). */
  transitionPreview: adminProcedure.query(async () => handle(async () => (await import("./transition/runtime")).receptionTransitionPreview())),
  consumers: adminProcedure.query(() => handle(async () => {
    const tenant = getTenantIdOrDefault();
    const [list, contracted, owned] = await Promise.all([listConsumerFlags(), contractedConsumers(tenant), contractedConsumers(tenant, { setup: true })]);
    return list.map((c) => ({ ...c, contracted: contracted[c.consumer], setupPending: !contracted[c.consumer] && owned[c.consumer], effective: c.effective && contracted[c.consumer] }));
  })),
  setConsumer: adminProcedure.input(z.object({ consumer: z.enum(KNOWLEDGE_CONSUMERS), enabled: z.boolean() })).mutation(({ ctx, input }) => {
    // Copilot todavía no consulta el conocimiento (ningún código usa su adaptador): no se puede activar; apagar sí.
    if (input.consumer === "copilot" && input.enabled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Copilot todavía no está disponible." });
    return handle(() => setConsumerFlag(input.consumer, input.enabled, ctx.user.id));
  }),
  improvements: improvementsRouter,
  /** Búsqueda por significado: apagada hasta que haya proveedor aprobado; cada empresa la activa aparte (cambios auditados). */
  semantic: adminProcedure.query(() => handle(async () => {
    const [enabled, audit, used] = await Promise.all([readSemanticSetting(), readSemanticAudit(), dbUsageStore.read().catch(() => null)]);
    const month = new Date().toISOString().slice(0, 7);
    return { available: semanticAvailable(), enabled, audit, usage: { tokens: used?.month === month ? used.tokens : 0, cap: monthlyCap() } };
  })),
  setSemantic: adminProcedure.input(z.object({ enabled: z.boolean() })).mutation(({ ctx, input }) => {
    if (input.enabled && !semanticAvailable()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La búsqueda por significado todavía no está disponible." });
    return handle(() => writeSemanticSetting(input.enabled, ctx.user.id));
  }),
  summary: adminProcedure.query(() => handle(() => svc().summary())),
  usageReady: adminProcedure.query(() => handle(() => svc().usageReady())),
  channels: adminProcedure.query(() => handle(() => svc().channels())),
  list: adminProcedure
    .input(z.object({ usage: z.enum(KNOWLEDGE_USES).optional(), status: z.enum(KNOWLEDGE_STATUSES).optional(), kind: z.enum(KNOWLEDGE_KINDS).optional(), level: z.union([level, z.literal("none")]).optional(), search: z.string().max(200).optional(), source: z.string().max(80).optional() }).optional())
    .query(({ input }) => handle(() => svc().list(input ?? {}))),
  create: adminProcedure.input(draft).mutation(({ ctx, input }) => handle(() => svc().create(input, ctx.user.id))),
  update: adminProcedure.input(draft.extend({ id })).mutation(({ ctx, input }) => handle(() => svc().update(input.id, input, ctx.user.id))),
  setStatus: adminProcedure.input(z.object({ id, status: z.enum(KNOWLEDGE_STATUSES) })).mutation(({ ctx, input }) => handle(() => svc().setStatus(input.id, input.status, ctx.user.id))),
  classify: adminProcedure.input(z.object({ id, level, channels: z.array(z.enum(KNOWLEDGE_CHANNELS)), channelMode: z.enum(KNOWLEDGE_CHANNEL_MODES).optional() })).mutation(({ ctx, input }) => handle(() => svc().classify(input.id, input.level, input.channels, ctx.user.id, input.channelMode))),
  versions: adminProcedure.input(z.object({ id })).query(({ input }) => handle(() => svc().versions(input.id))),
  review: adminProcedure.query(() => handle(() => svc().review())),
  sources: adminProcedure.query(() => handle(() => svc().sources())),
  /** Previsualización SOLO LECTURA de lo que se extraería de la web publicada (Studio). No escribe nada y no exige activar la fuente. */
  previewStudio: adminProcedure.mutation(() => handle(async () => {
    const r = await syncStudio({ reader: new TenantDbStudioReader(), store: new TenantDbKnowledgeStore() }, { mode: "preview" });
    return { counts: r.counts, excluded: r.excluded, unknownBlockTypes: r.unknownBlockTypes, items: r.items.slice(0, 100) };
  })),
  /** Aplica la sincronización de la web publicada. Solo si la fuente «studio» está activada; todo lo nuevo o cambiado queda pendiente de revisión. */
  syncStudio: adminProcedure.mutation(({ ctx }) => handle(async () => {
    const store = new TenantDbKnowledgeStore();
    const r = await syncStudio({ reader: new TenantDbStudioReader(), store }, { mode: "apply", actor: ctx.user.id });
    await store.markSourceSynced?.("studio", r.applied ? "ok" : r.blocked ?? "blocked").catch(() => undefined);
    return { applied: r.applied, blocked: r.blocked, counts: r.counts };
  })),
  /** Vista previa SOLO LECTURA de una fuente automática (catálogo o empresa). No escribe nada y no exige activarla. */
  previewSource: adminProcedure.input(z.object({ source: z.enum(AUTO_SOURCES) })).mutation(({ input }) => handle(async () => {
    const r = await runAutoSource(input.source, "preview");
    return { counts: r.counts, error: r.error, items: r.changes.slice(0, 100).map((c) => ({ sourceRef: c.sourceRef, title: c.title, action: c.decision, excerpt: c.excerpt ?? "" })), needsReview: r.needsReview.length };
  })),
  /** Aplica la sincronización de catálogo o empresa. Solo si la fuente está activada; lo nuevo o cambiado queda pendiente y sin clasificar. */
  syncSource: adminProcedure.input(z.object({ source: z.enum(AUTO_SOURCES) })).mutation(({ ctx, input }) => handle(async () => {
    const store = new TenantDbKnowledgeStore();
    const r = await runAutoSource(input.source, "apply", ctx.user.id);
    const status = r.applied ? "ok" : r.skippedReason ?? "blocked";
    await store.markSourceSynced?.(input.source, status).catch(() => undefined);
    return { applied: r.applied, blocked: r.skippedReason, error: r.error, counts: r.counts };
  })),
  /** Procedencia de una entrada (fuente, referencia, fecha, estado). Sirve a las entradas y al probador. */
  provenance: adminProcedure.input(z.object({ id: z.string().min(1).max(40) })).query(({ input }) => handle(() => svc().provenance(input.id))),
  setSource: adminProcedure.input(z.object({ source: z.string().min(1).max(80), enabled: z.boolean() })).mutation(({ ctx, input }) => handle(() => svc().setSourceEnabled(input.source, input.enabled, ctx.user.id))),
  /** Simulador: sin modelo de chat. Aplica la misma política que el consumidor real. */
  simulate: adminProcedure
    .input(z.object({ query: z.string().min(1).max(300), channel: z.enum(KNOWLEDGE_CHANNELS).default("whatsapp"), lang: z.string().max(8).nullish() }))
    .query(({ input }) => handle(async () => ({ ...(await svc().simulate(input.query, { channel: input.channel, role: "admin", canSeeRestricted: false, assistant: "simulator" }, { lang: input.lang })), integration: channelIntegration(input.channel, await knowledgeFlags(getTenantIdOrDefault())) }))),
});
