/**
 * Elephant Studio ES-049: puerto de datos de producción para las herramientas de agentes. Es un adaptador FINO sobre `pageBuilderDb`
 * (las mismas funciones que llama el editor desde `cms.*`): la empresa la resuelve `getDb()` desde el contexto del servidor, así que
 * aquí no hay ningún identificador de empresa ni SQL propio.
 */
import { AgentConflict, AgentToolError, type AgentPagePort } from "./studioAgentTools";

type Db = typeof import("./pageBuilderDb");

/** Traduce el conflicto de concurrencia del editor (`PageConflictError`) al del puerto. */
async function guarded<T>(db: Db, slug: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof db.PageConflictError) throw new AgentConflict(e.current.token);
    throw e;
  }
}

/** Servicio y repositorio de bloques globales de LA empresa de la petición (mismo repositorio SQL que el editor). */
async function globals() {
  const [svc, { sqlGlobalsRepo }] = await Promise.all([import("./studioGlobalBlocksService"), import("./studioGlobalBlocksSqlRepo")]);
  return { svc, repo: sqlGlobalsRepo() };
}

export async function pageBuilderPort(): Promise<AgentPagePort> {
  const db: Db = await import("./pageBuilderDb");
  return {
    async listPages() {
      return (await db.listSitePages()).map((p) => ({ slug: p.slug, title: p.title, isPublished: p.isPublished, hasDraft: p.hasDraft, isHome: p.isHome, updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : null, metaTitle: p.metaTitle ?? null, metaDescription: p.metaDescription ?? null, inHeader: p.inHeader, inFooter: p.inFooter, isLegal: p.isLegal }));
    },
    async getEditor(slug) {
      const e = await db.getPageEditor(slug);
      return e ? { slug: e.page.slug, title: e.page.title, isPublished: e.page.isPublished, blocks: e.blocks, source: e.source, draftSavedAt: e.draftSavedAt, token: e.token } : null;
    },
    getPublished: (slug) => db.getPublishedBlocks(slug),
    saveDraft: (slug, blocks, g) => guarded(db, slug, async () => ({ token: (await db.savePageDraft(slug, blocks, { baseToken: g.baseToken, owner: g.owner })).token })),
    publish: (slug, author, g) => guarded(db, slug, async () => ({ token: (await db.publishPage(slug, undefined, author, { baseToken: g.baseToken, owner: g.owner })).token })),
    listVersions: (slug) => db.listPageVersions(slug),
    restoreVersion: (slug, id, g) => guarded(db, slug, async () => ({ token: (await db.restorePageVersion(slug, id, { baseToken: g.baseToken, owner: g.owner })).token })),
    async discardDraft(slug) { await db.discardPageDraft(slug); },
    async listMedia() {
      const { getAllMediaFiles } = await import("./db");
      return (await getAllMediaFiles()).map((m) => ({ id: m.id, url: m.url, name: m.originalName, mimeType: m.mimeType ?? null, size: m.size ?? null }));
    },
    /** Misma subida que la interfaz (`/api/upload/image`): tipo, tamaño de la empresa, SVG seguro, cuota, aislamiento y registro en medios. */
    async uploadMedia(i, actorId) {
      const [{ assertImageAllowed, storeMediaImage, UploadImageError }, { TRPCError }] = await Promise.all([import("./uploadImage"), import("@trpc/server")]);
      try {
        await assertImageAllowed(i.mimeType, i.data.length);
        const r = await storeMediaImage({ buffer: i.data, mimetype: i.mimeType, originalname: i.name, uploadedBy: Number(actorId) || null });
        return { id: r.id, url: r.url, size: i.data.length };
      } catch (e) {
        if (e instanceof UploadImageError) throw new AgentToolError("VALIDACION", e.message);
        if (e instanceof TRPCError && e.code === "BAD_REQUEST") throw new AgentToolError("VALIDACION", e.message);
        throw e;
      }
    },
    /** Captura de la página PUBLICADA con el Chromium que ya lleva el producto (ver studioAgentCapture.ts). */
    async capturePage(i) {
      const [cap, guarded, { auditTarget }] = await Promise.all([import("./studioAgentCapture"), import("./guardedBrowser"), import("./cookieAudit/service")]);
      try {
        return await cap.captureOwnPage(i.path, i.device, { launch: () => guarded.launchGuardedBrowser(guarded.OWN_CAPTURE_PROXY_LIMITS), target: auditTarget });
      } catch (e) {
        if (e instanceof cap.CaptureError) throw new AgentToolError(e.busy ? "LIMITE" : "VALIDACION", e.message);
        throw e;
      }
    },
    // ── Paridad con el resto de Studio: las mismas funciones que llaman `cms.*`, `integrations.themeSave` y `studioGlobalBlocks.*` ──
    async createPage(i) { const r = await db.createSitePage(i); return { slug: r.slug, ...(r.menuWarning ? { menuWarning: r.menuWarning } : {}) }; },
    async updatePageSettings(i, actor) { const r = await db.updatePageSettings(i, { id: Number(actor.id) || null, name: actor.name }); return { slug: r.slug }; },
    async duplicatePage(slug) { const r = await db.duplicateSitePage(slug); return { slug: (r as { slug: string }).slug }; },
    async setPageInMenu(slug, zone, inMenu) { await db.setPageInMenu(slug, zone, inMenu); },
    async setHomePage(slug) { await db.setHomePage(slug); },
    async getSiteChrome() {
      const [{ getSystemSetting }, { SITE_CHROME_KEYS }] = await Promise.all([import("./config"), import("./_core/theme")]);
      const out: Record<string, string> = {};
      for (const k of SITE_CHROME_KEYS) out[k] = await getSystemSetting(k, "");
      // Con un borrador de cabecera y pie, se lee lo que se está preparando
      const { readChromeDraft, draftOverrides } = await import("./studioChromeDraftDb");
      const draft = await readChromeDraft();
      if (draft) Object.assign(out, draftOverrides(draft, out));
      return out;
    },
    async saveSiteChrome(clean) { return (await (await import("./studioChromeDraftDb")).saveChromeValues(clean)).saved; },
    async listGlobals() {
      const g = await globals();
      return (await g.svc.listGlobals(g.repo)).map(({ blocks: _b, blocksArePublished: _p, updatedAt: _u, publishedAt: _a, ...s }) => s);
    },
    async getGlobal(id) {
      const g = await globals();
      const r = await g.svc.getGlobal(g.repo, id);
      const scope = await g.svc.globalScope(g.repo, id);
      return { id: r.id, key: r.key, name: r.name, description: r.description, category: r.category, status: r.status, version: r.version, publishedVersion: r.publishedVersion, pending: r.pending, livePages: scope.livePages.length, draftPages: scope.draftPages.length, draft: r.draft, published: r.published };
    },
    async createGlobal(i, actorId) {
      const g = await globals();
      const r = await g.svc.createGlobal(g.repo, { id: actorId }, i as never);
      return { id: r.id, key: r.key, version: r.version };
    },
    async saveGlobalDraft(i, actorId) {
      const g = await globals();
      return { version: (await g.svc.saveGlobalDraft(g.repo, { id: actorId }, i as never)).version };
    },
    async publishGlobal(i, actorId) {
      const g = await globals();
      const r = await g.svc.publishGlobal(g.repo, { id: actorId }, i);
      return { publishedVersion: r.publishedVersion, livePages: r.scope.livePages.length, draftPages: r.scope.draftPages.length };
    },
    async unpublishGlobal(i, actorId) {
      const g = await globals();
      return { livePages: (await g.svc.unpublishGlobal(g.repo, { id: actorId }, i)).scope.livePages.length };
    },
  };
}
