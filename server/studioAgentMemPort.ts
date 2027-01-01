import { normalizeBlocks, PageBlocksError } from "./_core/pageBlocks";
import { templateBlocks, type PageBlock, type PageTemplateKey } from "../shared/pageBlocks";
import { GlobalBlocksError } from "./studioGlobalBlocksService";
import { AgentConflict, AgentToolError, type AgentPagePort, type AgentVersionInfo } from "./studioAgentTools";

/** Repositorio en memoria con la semántica del real: revisión del borrador, publicación con versiones y conflicto optimista. */
export class MemStore {
  pages = new Map<string, { title: string; published: PageBlock[] | null; draft: PageBlock[] | null; rev: number; versions: Array<{ id: number; blocks: PageBlock[]; author: string }> }>();
  seq = 0;
  add(slug: string, published: unknown[]) { this.pages.set(slug, { title: slug, published: normalizeBlocks(published), draft: null, rev: 0, versions: [] }); }
  port(): AgentPagePort {
    const tok = (s: string) => { const p = this.pages.get(s)!; return `${s}:${p.rev}.${p.versions.length}`; };
    const fresh = (s: string, base: string) => { if (tok(s) !== base) throw new AgentConflict(tok(s)); };
    return {
      listPages: async () => Array.from(this.pages.entries()).map(([slug, p]) => ({ slug, title: p.title, metaTitle: this.meta.get(slug)?.metaTitle ?? null, metaDescription: this.meta.get(slug)?.metaDescription ?? null, isPublished: !!p.published, hasDraft: !!p.draft, isHome: slug === "inicio", updatedAt: null, inHeader: this.menu.has(`header:${slug}`), inFooter: this.menu.has(`footer:${slug}`) })),
      getEditor: async (s) => { const p = this.pages.get(s); if (!p) return null; return { slug: s, title: p.title, isPublished: !!p.published, blocks: p.draft ?? p.published ?? [], source: p.draft ? "draft" : p.published ? "published" : "empty", draftSavedAt: null, token: tok(s) }; },
      getPublished: async (s) => this.pages.get(s)?.published ?? null,
      saveDraft: async (s, blocks, g) => { fresh(s, g.baseToken); const p = this.pages.get(s)!; p.draft = blocks; p.rev = Math.max(p.rev + 1, ++this.seq); return { token: tok(s) }; },
      publish: async (s, author, g) => { fresh(s, g.baseToken); const p = this.pages.get(s)!; p.published = p.draft; p.draft = null; p.rev++; p.versions.unshift({ id: ++this.seq, blocks: p.published!, author }); return { token: tok(s) }; },
      listVersions: async (s): Promise<AgentVersionInfo[]> => this.pages.get(s)!.versions.map((v, i) => ({ id: v.id, number: v.id, publishedAt: null, author: v.author, note: "Publicada", blockCount: v.blocks.length, isCurrent: i === 0 })),
      restoreVersion: async (s, id, g) => { fresh(s, g.baseToken); const p = this.pages.get(s)!; const v = p.versions.find((x) => x.id === id); if (!v) throw new Error("no"); p.draft = v.blocks; p.rev++; return { token: tok(s) }; },
      discardDraft: async (s) => { this.pages.get(s)!.draft = null; },
      listMedia: async () => [{ id: 1, url: "/local-storage/a.jpg", name: "a.jpg", mimeType: "image/jpeg", size: 10 }],
      uploadMedia: async (i: { name: string; mimeType: string; data: Buffer }) => {
        if (i.data.length > this.mediaMax) throw new AgentToolError("VALIDACION", "La imagen pesa demasiado.");
        if (i.mimeType === "image/svg+xml" && /<script/i.test(i.data.toString("utf8"))) throw new AgentToolError("VALIDACION", "SVG no seguro.");
        this.media.push({ name: i.name, mimeType: i.mimeType, size: i.data.length });
        return { id: this.media.length, url: `/files/${this.media.length}`, size: i.data.length };
      },
      capturePage: async (i: { path: string; device: string }) => { this.captures.push(i); return { jpeg: this.captureJpeg, width: 100, height: 50 }; },
      ...this.extras(),
    };
  }
  /** Páginas, globales y ajustes del sitio en memoria, con las mismas reglas de error que el servicio real. */
  media: Array<{ name: string; mimeType: string; size: number }> = [];
  mediaMax = 150_000;
  captures: Array<{ path: string; device: string }> = [];
  captureJpeg: Buffer = Buffer.from("x");
  meta = new Map<string, { metaTitle: string | null; metaDescription: string | null }>();
  menu = new Set<string>();
  /** Para las pruebas: la página se crea pero el enlace del menú no se puede añadir */
  menuWarning: string | null = null;
  home = "inicio";
  chrome = new Map<string, string>();
  globalsRows: Array<{ id: number; key: string; name: string; description: string | null; category: string; status: string; version: number; publishedVersion: number; draft: PageBlock[]; published: PageBlock[] | null; liveUses: number }> = [];
  private extras() {
    const gs = (g: MemStore["globalsRows"][number]) => ({ id: g.id, key: g.key, name: g.name, description: g.description, category: g.category, status: g.status, version: g.version, publishedVersion: g.publishedVersion, pending: g.status !== "published" || JSON.stringify(g.draft) !== JSON.stringify(g.published), livePages: g.liveUses, draftPages: 0 });
    const need = (id: number) => { const g = this.globalsRows.find((x) => x.id === id); if (!g) throw new GlobalBlocksError("NOT_FOUND", "Ese bloque global ya no existe."); return g; };
    return {
      createPage: async (i: { title: string; slug: string; template: PageTemplateKey; metaDescription?: string | null; addToMenu: boolean }) => {
        if (this.pages.has(i.slug)) throw new PageBlocksError("Ya existe una página con esa dirección.");
        this.pages.set(i.slug, { title: i.title, published: null, draft: normalizeBlocks(templateBlocks(i.template, i.title)), rev: 1, versions: [] });
        this.meta.set(i.slug, { metaTitle: i.title, metaDescription: i.metaDescription ?? null });
        if (i.addToMenu && this.menuWarning) return { slug: i.slug, menuWarning: this.menuWarning };
        if (i.addToMenu) this.menu.add(`header:${i.slug}`);
        return { slug: i.slug };
      },
      updatePageSettings: async (i: { slug: string; newSlug?: string; title: string; metaTitle?: string | null; metaDescription?: string | null }) => {
        const p = this.pages.get(i.slug);
        if (!p) throw new PageBlocksError("La página no existe.");
        const to = i.newSlug ?? i.slug;
        if (to !== i.slug && this.pages.has(to)) throw new PageBlocksError("Esa dirección ya está en uso.");
        p.title = i.title;
        this.meta.set(to, { metaTitle: i.metaTitle ?? null, metaDescription: i.metaDescription ?? null });
        if (to !== i.slug) { this.pages.set(to, p); this.pages.delete(i.slug); this.meta.delete(i.slug); }
        return { slug: to };
      },
      duplicatePage: async (slug: string) => {
        const p = this.pages.get(slug);
        if (!p) throw new PageBlocksError("La página no existe.");
        const copy = `${slug}-copia`;
        this.pages.set(copy, { title: `${p.title} (copia)`, published: null, draft: JSON.parse(JSON.stringify(p.draft ?? p.published ?? [])), rev: 1, versions: [] });
        return { slug: copy };
      },
      setPageInMenu: async (slug: string, zone: "header" | "footer", inMenu: boolean) => { if (inMenu) this.menu.add(`${zone}:${slug}`); else this.menu.delete(`${zone}:${slug}`); },
      setHomePage: async (slug: string) => { this.home = slug; },
      getSiteChrome: async () => Object.fromEntries(Array.from(this.chrome.entries())),
      saveSiteChrome: async (clean: Record<string, string>) => { Object.keys(clean).forEach((k) => this.chrome.set(k, clean[k])); return Object.keys(clean); },
      listGlobals: async () => this.globalsRows.map(gs),
      getGlobal: async (id: number) => { const g = need(id); return { ...gs(g), draft: g.draft, published: g.published }; },
      createGlobal: async (i: { name: string; description?: string | null; category?: string; blocks: unknown[] }) => {
        const g = { id: this.globalsRows.length + 1, key: i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: i.name, description: i.description ?? null, category: i.category ?? "other", status: "draft", version: 1, publishedVersion: 0, draft: normalizeBlocks(i.blocks), published: null, liveUses: 0 };
        this.globalsRows.push(g);
        return { id: g.id, key: g.key, version: g.version };
      },
      saveGlobalDraft: async (i: { id: number; expectedVersion: number; blocks?: unknown[]; name?: string }) => {
        const g = need(i.id);
        if (g.version !== i.expectedVersion) throw new GlobalBlocksError("CONFLICT", "Otra persona cambió este bloque global.");
        if (i.blocks) g.draft = normalizeBlocks(i.blocks);
        if (i.name) g.name = i.name;
        g.version++;
        return { version: g.version };
      },
      publishGlobal: async (i: { id: number; confirmLivePages?: number }) => {
        const g = need(i.id);
        if (g.liveUses > 0 && i.confirmLivePages !== g.liveUses) throw new GlobalBlocksError("CONFIRM_REQUIRED", "Confirma el alcance: se verá en páginas publicadas.");
        g.status = "published"; g.published = g.draft; g.publishedVersion++;
        return { publishedVersion: g.publishedVersion, livePages: g.liveUses, draftPages: 0 };
      },
      unpublishGlobal: async (i: { id: number }) => { const g = need(i.id); g.status = "draft"; return { livePages: g.liveUses }; },
    };
  }
}
