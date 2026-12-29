/**
 * Elephant Studio ES-049: puerto de datos de producción para las herramientas de agentes. Es un adaptador FINO sobre `pageBuilderDb`
 * (las mismas funciones que llama el editor desde `cms.*`): la empresa la resuelve `getDb()` desde el contexto del servidor, así que
 * aquí no hay ningún identificador de empresa ni SQL propio.
 */
import { AgentConflict, type AgentPagePort } from "./studioAgentTools";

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

export async function pageBuilderPort(): Promise<AgentPagePort> {
  const db: Db = await import("./pageBuilderDb");
  return {
    async listPages() {
      return (await db.listSitePages()).map((p) => ({ slug: p.slug, title: p.title, isPublished: p.isPublished, hasDraft: p.hasDraft, isHome: p.isHome, updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString() : null }));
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
  };
}
