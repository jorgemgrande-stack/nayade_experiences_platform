/**
 * Repositorio EN MEMORIA de los bloques globales de UNA empresa: solo para pruebas. Cada instancia es una empresa distinta
 * (su propio almacén de globales y de páginas), como en producción, donde cada empresa tiene su base de datos.
 */
import { blocksToHtml } from "./_core/pageBlocks";
import type { PageBlock } from "../shared/pageBlocks";
import { collectGlobalRefs, type GlobalUsage } from "../shared/studio/globalBlocks";
import type { GlobalRow, GlobalVersionRow, GlobalsRepo } from "./studioGlobalBlocksService";

export interface MemoryPage {
  slug: string;
  title: string;
  isPublished: boolean;
  published: PageBlock[];
  draft: PageBlock[] | null;
  content: string;
  updatedAt: number;
}

export class MemoryGlobalsRepo implements GlobalsRepo {
  readonly rows: GlobalRow[] = [];
  readonly versions: GlobalVersionRow[] = [];
  readonly pages: MemoryPage[] = [];
  private seq = 0;
  private vseq = 0;

  addPage(p: Partial<MemoryPage> & { slug: string }): MemoryPage {
    const page: MemoryPage = { title: p.slug, isPublished: true, published: [], draft: null, content: "", updatedAt: 0, ...p };
    this.pages.push(page);
    return page;
  }

  async list() { return this.rows.map((r) => structuredClone(r)); }
  async getById(id: number) { const r = this.rows.find((x) => x.id === id); return r ? structuredClone(r) : null; }
  async getByKeys(keys: string[]) { return this.rows.filter((r) => keys.includes(r.key)).map((r) => structuredClone(r)); }
  async insert(row: Omit<GlobalRow, "id">) {
    const r = { ...structuredClone(row), id: ++this.seq } as GlobalRow;
    this.rows.push(r);
    return structuredClone(r);
  }
  async update(id: number, patch: Partial<Omit<GlobalRow, "id" | "key">>, expectVersion?: number) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) return false;
    if (expectVersion !== undefined && r.version !== expectVersion) return false;
    Object.assign(r, structuredClone(patch));
    return true;
  }
  async remove(id: number) {
    const i = this.rows.findIndex((r) => r.id === id);
    if (i >= 0) this.rows.splice(i, 1);
    for (let j = this.versions.length - 1; j >= 0; j--) if (this.versions[j].globalId === id) this.versions.splice(j, 1);
  }
  async addVersion(v: Omit<GlobalVersionRow, "id">) { this.versions.push({ ...structuredClone(v), id: ++this.vseq }); }
  async listVersions(globalId: number) { return this.versions.filter((v) => v.globalId === globalId).sort((a, b) => b.versionNumber - a.versionNumber).map((v) => structuredClone(v)); }
  async getVersion(globalId: number, n: number) { const v = this.versions.find((x) => x.globalId === globalId && x.versionNumber === n); return v ? structuredClone(v) : null; }
  async pruneVersions(globalId: number, keep: number) {
    const mine = this.versions.filter((v) => v.globalId === globalId).sort((a, b) => b.versionNumber - a.versionNumber);
    for (const v of mine.slice(keep)) this.versions.splice(this.versions.indexOf(v), 1);
  }

  async usages(key?: string): Promise<GlobalUsage[]> {
    const out: GlobalUsage[] = [];
    for (const p of this.pages) {
      for (const [where, blocks] of [["published", p.published], ["draft", p.draft ?? []]] as const) {
        for (const r of collectGlobalRefs(blocks)) if (r.key && (!key || r.key === key)) out.push({ key: r.key, pageSlug: p.slug, pageTitle: p.title, pagePublished: p.isPublished, in: where, blockId: r.blockId, accent: r.accent });
      }
    }
    return out;
  }

  async refreshPublishedPages(slugs: string[], expand: (blocks: PageBlock[]) => Promise<PageBlock[]>) {
    for (const p of this.pages) {
      if (!slugs.includes(p.slug) || !p.isPublished) continue;
      p.content = blocksToHtml(await expand(p.published));
      p.updatedAt = Date.now();
    }
  }

  async rewriteRefs(key: string, replace: (blocks: PageBlock[]) => PageBlock[]) {
    const published: string[] = [];
    const drafts: string[] = [];
    for (const p of this.pages) {
      if (collectGlobalRefs(p.published).some((r) => r.key === key)) { p.published = replace(p.published); published.push(p.slug); }
      if (p.draft && collectGlobalRefs(p.draft).some((r) => r.key === key)) { p.draft = replace(p.draft); drafts.push(p.slug); }
    }
    return { published, drafts };
  }

  async withLock<T>(_key: string, fn: () => Promise<T>) { return fn(); }
}
