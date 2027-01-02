/**
 * API tRPC `studioCollections` (CAP-03): colecciones, campos, fichas, vista previa, importación CSV y lectura pública.
 *
 * - Gestión: administradores de la empresa (mismo permiso que el resto del CMS) y, con sesión corporativa, la capacidad de
 *   Studio de cada procedimiento (editar / publicar / administrar: server/internalTenants/studioPermissions.ts).
 * - Lectura pública (`public*`): sin sesión; la empresa sale del Host validado (contexto del servidor), jamás de un parámetro.
 *   Solo devuelven fichas PUBLICADAS; lo demás es «no encontrada» (404 real).
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { permissionProcedure, publicProcedure, router } from "./_core/trpc";
import { FIELD_TYPES, FIELD_ROLES, SCHEMA_TYPES, SORT_MODES, LIMITS } from "../shared/studio/collections";
import { CollectionsError } from "./studioCollectionsService";
import { CollectionsNotInstalled } from "./studioCollectionsStore";
import { collectionsService } from "./studioCollectionsRuntime";

const adminProcedure = permissionProcedure("settings.manage", ["admin"]);

const CODES: Record<CollectionsError["code"], TRPCError["code"]> = { invalid: "BAD_REQUEST", not_found: "NOT_FOUND", conflict: "CONFLICT", forbidden: "FORBIDDEN" };

async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CollectionsError) throw new TRPCError({ code: CODES[e.code], message: e.details && e.details.length > 1 ? `${e.message} (${e.details.length} avisos en total)` : e.message });
    if (e instanceof CollectionsNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    if (e instanceof Error && e.name === "PageBlocksError") throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    if (e instanceof Error && e.name === "CollectionsError") throw new TRPCError({ code: "CONFLICT", message: e.message });
    throw e;
  }
}

const actorOf = (u: { id?: number | string; name?: string | null; email?: string | null } | null | undefined) => ({ id: typeof u?.id === "number" ? u.id : u?.id != null ? Number(u.id) || null : null, name: u?.name ?? u?.email ?? null });
const id = z.number().int().positive();
const slugStr = z.string().min(1).max(80);
const fieldInput = z.object({
  key: z.string().max(40).optional(),
  label: z.string().min(1).max(80),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
  options: z.array(z.string().max(80)).max(LIMITS.options).optional(),
  relation: z.string().max(40).optional(),
  role: z.enum(FIELD_ROLES).nullish(),
  help: z.string().max(200).optional(),
});
const entryInput = z.object({
  title: z.string().max(LIMITS.title + 20),
  category: z.string().max(80).optional(),
  data: z.record(z.string(), z.unknown()).default({}),
  seoTitle: z.string().max(200).optional(),
  seoDescription: z.string().max(400).optional(),
  socialImage: z.string().max(2000).optional(),
  noindex: z.boolean().optional(),
});

/** Dirección pública y marca de la empresa en curso (para canonical y datos estructurados), desde el contexto del servidor. */
async function siteInfo(): Promise<{ origin: string; brand: string }> {
  const [{ publicBaseUrl }, { getSystemSetting }] = await Promise.all([import("./_core/productIdentity"), import("./config")]);
  return { origin: publicBaseUrl().replace(/\/+$/, ""), brand: (await getSystemSetting("brand_name", "").catch(() => "")) || "" };
}

const svc = () => collectionsService();

export const studioCollectionsRouter = router({
  // ── Gestión (editor)
  list: adminProcedure.query(() => handle(() => svc().list())),
  get: adminProcedure.input(z.object({ id })).query(({ input }) => handle(() => svc().get(input.id))),
  create: adminProcedure
    .input(z.object({ name: z.string().min(1).max(120), slug: z.string().max(40).optional(), prefix: z.string().max(40).optional(), categories: z.array(z.string().max(80)).max(LIMITS.categories).optional(), sort: z.enum(SORT_MODES).optional(), schemaType: z.enum(SCHEMA_TYPES).optional(), fields: z.array(fieldInput).max(LIMITS.fields).optional() }))
    .mutation(({ ctx, input }) => handle(() => svc().create(input, actorOf(ctx.user)))),
  update: adminProcedure
    .input(z.object({ id, name: z.string().max(120).optional(), prefix: z.string().max(40).optional(), categories: z.array(z.string().max(80)).max(LIMITS.categories).optional(), sort: z.enum(SORT_MODES).optional(), schemaType: z.enum(SCHEMA_TYPES).optional() }))
    .mutation(({ ctx, input }) => { const { id: cid, ...patch } = input; return handle(() => svc().update(cid, patch, actorOf(ctx.user))); }),
  saveFields: adminProcedure.input(z.object({ id, fields: z.array(fieldInput).max(LIMITS.fields) })).mutation(({ ctx, input }) => handle(() => svc().saveFields(input.id, input.fields, actorOf(ctx.user)))),
  deleteCollection: adminProcedure.input(z.object({ id, confirmName: z.string().max(120) })).mutation(({ ctx, input }) =>
    handle(async () => {
      const c = await svc().get(input.id);
      if (input.confirmName.trim() !== c.name) throw new CollectionsError("Escribe el nombre de la colección para confirmar que quieres eliminarla con todas sus fichas.");
      return svc().remove(input.id, actorOf(ctx.user));
    })),
  /** Campos de la colección a la que pertenece una página plantilla (para «Enlazar con campo» en el editor). */
  byTemplate: adminProcedure.input(z.object({ slug: z.string().regex(/^[a-z0-9-]{1,64}$/) })).query(({ input }) => handle(async () => { const c = (await svc().list()).find((x) => x.templateSlug === input.slug); return c ? { id: c.id, name: c.name, prefix: c.prefix, fields: c.fields } : null; })),
  templateHealth: adminProcedure.input(z.object({ id })).query(({ input }) => handle(() => svc().templateHealth(input.id))),
  /** Productos del catálogo propio a los que puede enlazarse un campo de precio (referencia, no copia). */
  priceOptions: adminProcedure.query(() => handle(async () => {
    const { experiencesPriceAdapter } = await import("./studioCollectionsRuntime");
    return { source: experiencesPriceAdapter.source, options: await experiencesPriceAdapter.options() };
  })),

  // ── Fichas
  entries: adminProcedure.input(z.object({ collectionId: id, status: z.enum(["draft", "published", "unpublished"]).optional(), category: z.string().max(80).optional(), q: z.string().max(100).optional() })).query(({ input }) => handle(async () => {
    // La lista solo necesita saber qué ficha es cada una: su contenido se pide al abrirla (con miles, serían megas)
    const all = await svc().entries(input.collectionId, { status: input.status, category: input.category, q: input.q });
    return all.map((e) => ({ id: e.id, slug: e.slug, title: e.title, category: e.category, status: e.status, sortOrder: e.sortOrder, version: e.version, updatedAt: e.updatedAt }));
  })),
  entry: adminProcedure.input(z.object({ id })).query(({ input }) => handle(() => svc().entry(input.id))),
  saveEntry: adminProcedure
    .input(entryInput.extend({ collectionId: id, id: id.optional(), slug: z.string().max(80).optional(), expectedVersion: z.number().int().positive().optional() }))
    .mutation(({ ctx, input }) => handle(() => svc().saveEntry(input, actorOf(ctx.user)))),
  publishEntry: adminProcedure.input(z.object({ id })).mutation(({ ctx, input }) => handle(() => svc().publish(input.id, actorOf(ctx.user)))),
  unpublishEntry: adminProcedure.input(z.object({ id, redirectTo: z.string().max(500).optional() })).mutation(({ ctx, input }) => handle(() => svc().unpublish(input.id, { redirectTo: input.redirectTo }, actorOf(ctx.user)))),
  deleteEntry: adminProcedure.input(z.object({ id, redirectTo: z.string().max(500).optional() })).mutation(({ ctx, input }) => handle(() => svc().removeEntry(input.id, { redirectTo: input.redirectTo }, actorOf(ctx.user)))),
  entryVersions: adminProcedure.input(z.object({ id })).query(({ input }) => handle(() => svc().versions(input.id))),
  restoreVersion: adminProcedure.input(z.object({ id, version: z.number().int().positive() })).mutation(({ input }) => handle(() => svc().restore(input.id, input.version))),
  reorderEntries: adminProcedure.input(z.object({ collectionId: id, ids: z.array(id).max(LIMITS.entries) })).mutation(({ input }) => handle(() => svc().reorder(input.collectionId, input.ids))),
  /** Vista previa con el borrador de la ficha y de la plantilla (solo editor). */
  previewEntry: adminProcedure.input(z.object({ id })).query(({ input }) => handle(async () => svc().preview(input.id, await siteInfo()))),

  // ── CSV
  exportCsv: adminProcedure.input(z.object({ collectionId: id })).query(({ input }) => handle(() => svc().exportCsv(input.collectionId))),
  importCsv: adminProcedure
    .input(z.object({ collectionId: id, csv: z.string().max(2_000_000), apply: z.boolean().default(false), update: z.boolean().default(false) }))
    .mutation(({ ctx, input }) => handle(() => svc().importCsv(input.collectionId, input.csv, { apply: input.apply, update: input.update }, actorOf(ctx.user)))),

  // ── Público (sin sesión; solo fichas publicadas de la empresa del Host)
  publicEntry: publicProcedure
    .input(z.object({ prefix: z.string().regex(/^[a-z0-9-]{1,40}$/), slug: z.string().regex(/^[a-z0-9-]{1,80}$/) }))
    .query(({ input }) => handle(async () => {
      const site = await siteInfo();
      const r = await svc().resolvePublic(input.prefix, input.slug, site).catch((e) => { if (e instanceof CollectionsNotInstalled) return null; throw e; });
      if (!r) return null;
      // Datos de la empresa ({{nombre}}, {{telefono}}…) y bloques programados, como en cualquier página
      const { readSiteTokenData } = await import("./starterSiteDb");
      const { renderBlockTokens } = await import("./_core/pageBlocks");
      const { filterScheduledBlocks } = await import("../shared/pageBlocks");
      const tokens = await readSiteTokenData();
      const blocks = filterScheduledBlocks(renderBlockTokens(r.blocks, tokens) as never[], Date.now());
      const { attachPageBlockStates } = await import("./dataSources/attachPageBlockStates");
      return attachPageBlockStates({ ...r, blocks, metaTitle: r.seo.title, metaDescription: r.seo.description }, undefined);
    })),
  publicListing: publicProcedure
    .input(z.object({ collection: z.string().regex(/^[a-z0-9-]{1,40}$/), typeField: z.string().max(40).optional(), modeField: z.string().max(40).optional(), groupByCategory: z.boolean().optional(), sort: z.enum(SORT_MODES).optional(), maxItems: z.number().int().min(1).max(120).optional(), buttonLabel: z.string().max(60).optional() }))
    .query(({ input }) => handle(async () => {
      const { collection, ...opts } = input;
      return svc().publicListing(collection, opts).catch((e) => { if (e instanceof CollectionsNotInstalled) return { items: [], typeLabel: "", modeLabel: "", found: false }; throw e; });
    })),
  /** Colecciones (nombre y clave) y sus campos de selección, para el selector del bloque «Listado de colección». */
  collectionChoices: adminProcedure.query(() => handle(async () => (await svc().list()).map((c) => ({ slug: c.slug, name: c.name, selects: c.fields.filter((f) => f.type === "select").map((f) => ({ key: f.key, label: f.label })) })))),
});
