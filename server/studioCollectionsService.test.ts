/**
 * Colecciones de Studio (CAP-03): servicio con almacén en memoria. Ciclo de la ficha (borrador, publicar, despublicar, eliminar),
 * cambios de dirección con 301, 404 real, sitemap, versiones, CSV, aislamiento entre dos empresas y permisos.
 * La BD real (SQL de studioCollectionsStore.ts) se ejercita en studioCollections.mysql.test.ts (CI con MySQL).
 */
import { describe, expect, it } from "vitest";
import { CollectionsService, CollectionsError, NO_PRICE_ADAPTER, type CollectionRow, type CollectionStore, type EntryRow, type Ports, type PriceAdapter, type VersionRow } from "./studioCollectionsService";
import { CLASSIFIED_COLLECTIONS_PROCEDURES, studioLevelFor, studioLevelAllowed, studioPermissionsFor } from "./internalTenants/studioPermissions";
import { studioCollectionsRouter } from "./studioCollectionsRouter";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { splitEntryPath, type FieldDef } from "../shared/studio/collections";
import { classifyPublicPath, resolvePublicRoute, type PublicRouteDeps } from "./_core/publicRoutes";

// ─── Almacén en memoria (una «empresa») ───────────────────────────────────────

class MemStore implements CollectionStore {
  cols: CollectionRow[] = [];
  entries: EntryRow[] = [];
  vers: VersionRow[] = [];
  seq = 0;
  async listCollections() { return this.cols.map((c) => ({ ...c })); }
  async getCollectionById(id: number) { return this.cols.find((c) => c.id === id) ?? null; }
  async getCollectionBySlug(slug: string) { return this.cols.find((c) => c.slug === slug) ?? null; }
  async getCollectionByPrefix(prefix: string) { return this.cols.find((c) => c.prefix === prefix) ?? null; }
  async insertCollection(c: Parameters<CollectionStore["insertCollection"]>[0], _a: number | null, now: number) { const id = ++this.seq; this.cols.push({ ...c, id, version: 1, createdAt: now, updatedAt: now }); return id; }
  async updateCollection(id: number, p: Parameters<CollectionStore["updateCollection"]>[1], now: number) { const c = this.cols.find((x) => x.id === id)!; Object.assign(c, p, { updatedAt: now, version: c.version + 1 }); }
  async replaceFields(id: number, fields: FieldDef[], now: number) { const c = this.cols.find((x) => x.id === id)!; c.fields = fields; c.updatedAt = now; }
  async deleteCollection(id: number) { this.cols = this.cols.filter((c) => c.id !== id); }
  async listEntries(cid: number, f: { status?: string; category?: string; q?: string } = {}) {
    return this.entries.filter((e) => e.collectionId === cid && (!f.status || e.status === f.status) && (!f.category || e.category === f.category) && (!f.q || e.title.toLowerCase().includes(f.q.toLowerCase()))).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((e) => ({ ...e }));
  }
  async countEntries(cid: number) { const es = await this.listEntries(cid); return { entries: es.length, published: es.filter((e) => e.status === "published").length }; }
  async publishedStamp(cid: number) { const es = await this.listEntries(cid, { status: "published" }); return `${es.length}.${Math.max(0, ...es.map((e) => e.updatedAt))}.${es.reduce((n, e) => n + e.version, 0)}`; }
  keyReads = 0;
  loaded: number[] = [];
  async listPublishedKeys(cid: number, dateKey: string | undefined) {
    this.keyReads++;
    return (await this.listEntries(cid, { status: "published" })).filter((e) => e.published).map((e) => ({ id: e.id, title: e.published!.content.title, date: String((dateKey && e.published!.content.data[dateKey]) || ""), sortOrder: e.sortOrder, publishedAt: e.publishedAt ?? 0 }));
  }
  async getPublishedByIds(ids: number[]) { this.loaded.push(ids.length); return this.entries.filter((e) => ids.includes(e.id) && e.published).map((e) => ({ id: e.id, published: e.published! })); }
  async getEntryById(id: number) { const e = this.entries.find((x) => x.id === id); return e ? { ...e } : null; }
  async getEntryBySlug(cid: number, slug: string) { const e = this.entries.find((x) => x.collectionId === cid && x.slug === slug); return e ? { ...e } : null; }
  async insertEntry(e: Parameters<CollectionStore["insertEntry"]>[0], _a: number | null, now: number) {
    if (this.entries.some((x) => x.collectionId === e.collectionId && x.slug === e.slug)) throw new Error("Duplicate entry");
    const id = ++this.seq; this.entries.push({ ...e, id, status: "draft", published: null, publishedAt: null, version: 1, createdAt: now, updatedAt: now }); return id;
  }
  async updateEntry(id: number, p: Parameters<CollectionStore["updateEntry"]>[1], expected: number | null, now: number) {
    const e = this.entries.find((x) => x.id === id); if (!e) return false;
    if (expected != null && e.version !== expected) return false;
    Object.assign(e, p, { updatedAt: now, version: e.version + 1 }); return true;
  }
  async deleteEntry(id: number) { this.entries = this.entries.filter((e) => e.id !== id); this.vers = this.vers.filter((v) => v.entryId !== id); }
  async addVersion(v: VersionRow) { this.vers = this.vers.filter((x) => !(x.entryId === v.entryId && x.version === v.version)); this.vers.push(v); }
  async listVersions(id: number) { return this.vers.filter((v) => v.entryId === id).sort((a, b) => b.version - a.version); }
  async pruneVersions(id: number, keep: number) { const keepV = new Set((await this.listVersions(id)).slice(0, keep).map((v) => v.version)); this.vers = this.vers.filter((v) => v.entryId !== id || keepV.has(v.version)); }
}

/** Una empresa: su almacén, sus páginas-plantilla y sus redirecciones (nada se comparte entre empresas). */
function company(prices: PriceAdapter = NO_PRICE_ADAPTER, scope?: string) {
  const store = new MemStore();
  const templates = new Map<string, { published: PageBlock[] | null; draft: PageBlock[] }>();
  const redirects: Array<{ from: string; to: string; kind: "rename" | "create" }> = [];
  let clock = 1_000;
  const ports: Ports = {
    sanitizeRich: (h) => h.replace(/<script[\s\S]*?<\/script>/gi, ""),
    pages: {
      async ensureTemplate(slug, _t, blocks) { if (!templates.has(slug)) templates.set(slug, { published: null, draft: blocks }); },
      async templateBlocks(slug, draft) { const t = templates.get(slug); return t ? (draft ? t.draft : t.published) : null; },
      async removeTemplate(slug) { templates.delete(slug); },
    },
    redirects: { async rename(from, to) { redirects.push({ from, to, kind: "rename" }); }, async create(from, to) { redirects.push({ from, to, kind: "create" }); } },
    prices,
    now: () => (clock += 10),
    ...(scope ? { cacheScope: () => scope } : {}),
  };
  return { svc: new CollectionsService(store, ports), store, templates, redirects, site: { origin: "https://acme.test", brand: "Acme" } };
}

const FIELDS = [
  { key: "cargo", label: "Cargo", type: "text", required: true },
  { key: "bio", label: "Bio", type: "rich", required: false, role: "summary" },
  { key: "tarifa", label: "Tarifa", type: "price", required: false, role: "price" },
  { key: "nivel", label: "Nivel", type: "select", required: false, options: ["Junior", "Senior"] },
];
const ACTOR = { id: 7, name: "Admin" };

async function setup(c = company()) {
  const col = await c.svc.create({ name: "Equipo", categories: ["Técnica", "Dirección"], schemaType: "Person", fields: FIELDS }, ACTOR);
  return { ...c, col };
}
async function newEntry(c: Awaited<ReturnType<typeof setup>>, title: string, data: Record<string, unknown> = { cargo: "CTO" }, extra: object = {}) {
  return c.svc.saveEntry({ collectionId: c.col.id, title, data, ...extra }, ACTOR);
}

describe("colecciones", () => {
  it("crea la colección con su plantilla en borrador y valida nombre, prefijo y campos", async () => {
    const c = await setup();
    expect(c.col).toMatchObject({ slug: "equipo", prefix: "equipo", templateSlug: "ficha-plantilla-equipo" });
    expect(c.templates.get("ficha-plantilla-equipo")?.published).toBeNull();
    expect(c.templates.get("ficha-plantilla-equipo")?.draft.length).toBeGreaterThan(1);
    await expect(c.svc.create({ name: "Otra", prefix: "equipo" }, ACTOR)).rejects.toMatchObject({ code: "conflict" });
    await expect(c.svc.create({ name: "Blog", prefix: "blog" }, ACTOR)).rejects.toThrow(/otra parte de tu web/);
    await expect(c.svc.create({ name: "X", fields: [{ key: "a", label: "A", type: "select", options: [] }] }, ACTOR)).rejects.toBeInstanceOf(CollectionsError);
    await expect(c.svc.create({ name: "  " }, ACTOR)).rejects.toBeInstanceOf(CollectionsError);
  });
  it("no deja quitar una categoría en uso y el cambio de prefijo redirige las fichas publicadas", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "CTO" }, { category: "Técnica" });
    await expect(c.svc.update(c.col.id, { categories: ["Dirección"] }, ACTOR)).rejects.toMatchObject({ code: "conflict" });
    await c.svc.publish(e.id, ACTOR);
    await c.svc.update(c.col.id, { prefix: "personas" }, ACTOR);
    expect(c.redirects).toContainEqual({ from: "/equipo/ana", to: "/personas/ana", kind: "rename" });
    expect(await c.svc.publicExists("personas", "ana")).toBe(true);
    expect(await c.svc.publicExists("equipo", "ana")).toBe(false);
  });
  it("eliminar la colección borra fichas y plantilla (404 real)", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana"); await c.svc.publish(e.id, ACTOR);
    expect(await c.svc.remove(c.col.id, ACTOR)).toEqual({ removedEntries: 1 });
    expect(await c.svc.publicExists("equipo", "ana")).toBe(false);
    expect(c.templates.has("ficha-plantilla-equipo")).toBe(false);
  });
  it("cambiar los campos avisa si la plantilla enlaza un campo que desaparece", async () => {
    const c = await setup();
    c.templates.get("ficha-plantilla-equipo")!.draft = [createBlock("text", { title: "", html: "{{campo.cargo}}" })];
    const r = await c.svc.saveFields(c.col.id, [{ key: "nivel", label: "Nivel", type: "text", required: false }], ACTOR);
    expect(r.templateIssues).toEqual(["cargo"]);
    await expect(c.svc.saveFields(c.col.id, [{ key: "a", label: "A", type: "wat" }], ACTOR)).rejects.toBeInstanceOf(CollectionsError);
  });
});

describe("ciclo de la ficha", () => {
  it("nace en borrador, no es pública y los obligatorios solo se exigen al publicar", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana López", {});
    expect(e).toMatchObject({ slug: "ana-lopez", status: "draft" });
    expect(await c.svc.publicExists("equipo", "ana-lopez")).toBe(false);
    expect(await c.svc.resolvePublic("equipo", "ana-lopez", c.site)).toBeNull();
    await expect(c.svc.publish(e.id, ACTOR)).rejects.toThrow(/Cargo/);
    await c.svc.saveEntry({ collectionId: c.col.id, id: e.id, title: "Ana López", data: { cargo: "CTO" } }, ACTOR);
    const p = await c.svc.publish(e.id, ACTOR);
    expect(p.status).toBe("published");
    expect(await c.svc.publicExists("equipo", "ana-lopez")).toBe(true);
  });
  it("lo publicado no cambia al editar el borrador hasta volver a publicar", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "CTO" }); await c.svc.publish(e.id, ACTOR);
    await c.svc.saveEntry({ collectionId: c.col.id, id: e.id, title: "Ana Nueva", data: { cargo: "CEO" } }, ACTOR);
    let pub = await c.svc.resolvePublic("equipo", "ana", c.site);
    expect(pub?.title).toBe("Ana");
    expect(JSON.stringify(pub?.blocks)).toContain("CTO");
    expect(JSON.stringify(pub?.blocks)).not.toContain("CEO");
    await c.svc.publish(e.id, ACTOR);
    pub = await c.svc.resolvePublic("equipo", "ana", c.site);
    expect(pub?.title).toBe("Ana Nueva");
    expect(JSON.stringify(pub?.blocks)).toContain("CEO");
  });
  it("la plantilla publicada gobierna TODAS las fichas; una nueva publicación la cambia para todas", async () => {
    const c = await setup();
    const a = await newEntry(c, "Ana", { cargo: "CTO" }); const b = await newEntry(c, "Luis", { cargo: "COO" });
    await c.svc.publish(a.id, ACTOR); await c.svc.publish(b.id, ACTOR);
    c.templates.get("ficha-plantilla-equipo")!.published = [createBlock("text", { title: "Versión 1", html: "<p>{{campo.titulo}} · {{campo.cargo}}</p>" })];
    const [p1, p2] = [await c.svc.resolvePublic("equipo", "ana", c.site), await c.svc.resolvePublic("equipo", "luis", c.site)];
    expect(JSON.stringify(p1!.blocks)).toContain("Ana · CTO");
    expect(JSON.stringify(p2!.blocks)).toContain("Luis · COO");
    c.templates.get("ficha-plantilla-equipo")!.published = [createBlock("text", { title: "Versión 2", html: "<h2>{{campo.cargo}}</h2>" })];
    for (const [slug, cargo] of [["ana", "CTO"], ["luis", "COO"]] as const) {
      const p = await c.svc.resolvePublic("equipo", slug, c.site);
      expect(JSON.stringify(p!.blocks)).toContain(`<h2>${cargo}</h2>`);
    }
  });
  it("vista previa: usa el borrador de la ficha y de la plantilla, aunque no esté publicada", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "CTO" });
    c.templates.get("ficha-plantilla-equipo")!.draft = [createBlock("text", { title: "", html: "<p>BORRADOR {{campo.cargo}}</p>" })];
    const pv = await c.svc.preview(e.id, c.site);
    expect(JSON.stringify(pv.blocks)).toContain("BORRADOR CTO");
    expect(await c.svc.resolvePublic("equipo", "ana", c.site)).toBeNull();
  });
  it("SEO propio, canonical y datos estructurados salen de la ficha publicada", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "CTO", bio: "<p>Líder técnica</p>" }, { seoTitle: "Ana, CTO", seoDescription: "Desc propia", socialImage: "https://cdn.test/s.png" });
    await c.svc.publish(e.id, ACTOR);
    const p = (await c.svc.resolvePublic("equipo", "ana", c.site))!;
    expect(p.seo).toMatchObject({ title: "Ana, CTO", description: "Desc propia", canonical: "https://acme.test/equipo/ana", image: "https://cdn.test/s.png" });
    expect(JSON.parse(p.seo.jsonLd!)["@type"]).toBe("Person");
  });
  it("el HTML de los campos con formato pasa por el saneador", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "CTO", bio: "<p>ok</p><script>alert(1)</script>" });
    expect((await c.svc.entry(e.id)).entry.data.bio).toBe("<p>ok</p>");
  });
  it("conflicto de edición: otra persona guardó antes", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana");
    await c.svc.saveEntry({ collectionId: c.col.id, id: e.id, title: "Ana B", data: { cargo: "x" }, expectedVersion: e.version }, ACTOR);
    await expect(c.svc.saveEntry({ collectionId: c.col.id, id: e.id, title: "Ana C", data: { cargo: "y" }, expectedVersion: e.version }, ACTOR)).rejects.toMatchObject({ code: "conflict" });
  });
  it("direcciones únicas por colección y válidas", async () => {
    const c = await setup();
    await newEntry(c, "Ana");
    expect((await newEntry(c, "Ana")).slug).toBe("ana-2");
    await expect(newEntry(c, "Otra", { cargo: "x" }, { slug: "ana" })).rejects.toMatchObject({ code: "conflict" });
    await expect(newEntry(c, "Otra", { cargo: "x" }, { slug: "Mala Dirección" })).rejects.toBeInstanceOf(CollectionsError);
  });
});

describe("cambio de dirección, despublicación y eliminación", () => {
  it("cambiar el slug de una ficha PUBLICADA crea un 301 y la antigua deja de existir; en borrador no hay redirección", async () => {
    const c = await setup();
    const draft = await newEntry(c, "Borrador", { cargo: "x" });
    await c.svc.saveEntry({ collectionId: c.col.id, id: draft.id, slug: "nuevo-borrador", title: "Borrador", data: { cargo: "x" } }, ACTOR);
    expect(c.redirects).toHaveLength(0);
    const e = await newEntry(c, "Ana", { cargo: "CTO" }); await c.svc.publish(e.id, ACTOR);
    await c.svc.saveEntry({ collectionId: c.col.id, id: e.id, slug: "ana-lopez", title: "Ana", data: { cargo: "CTO" } }, ACTOR);
    expect(c.redirects).toEqual([{ from: "/equipo/ana", to: "/equipo/ana-lopez", kind: "rename" }]);
    expect(await c.svc.publicExists("equipo", "ana")).toBe(false);
    expect(await c.svc.publicExists("equipo", "ana-lopez")).toBe(true);
    await expect(c.svc.saveEntry({ collectionId: c.col.id, id: e.id, slug: "nuevo-borrador", title: "x", data: { cargo: "x" } }, ACTOR)).rejects.toMatchObject({ code: "conflict" });
  });
  it("despublicar: 404 real, fuera del sitemap, con redirección opcional", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana"); await c.svc.publish(e.id, ACTOR);
    expect((await c.svc.sitemapEntries()).map((x) => x.path)).toEqual(["/equipo/ana"]);
    await c.svc.unpublish(e.id, {}, ACTOR);
    expect(await c.svc.publicExists("equipo", "ana")).toBe(false);
    expect(await c.svc.resolvePublic("equipo", "ana", c.site)).toBeNull();
    expect(await c.svc.sitemapEntries()).toEqual([]);
    expect(c.redirects).toEqual([]);
    await c.svc.publish(e.id, ACTOR);
    await c.svc.unpublish(e.id, { redirectTo: "/equipo" }, ACTOR);
    expect(c.redirects).toEqual([{ from: "/equipo/ana", to: "/equipo", kind: "create" }]);
    await c.svc.publish(e.id, ACTOR);
    await expect(c.svc.unpublish(e.id, { redirectTo: "javascript:alert(1)" }, ACTOR)).rejects.toBeInstanceOf(CollectionsError);
    await expect(c.svc.unpublish(e.id, { redirectTo: "//evil.test" }, ACTOR)).rejects.toBeInstanceOf(CollectionsError);
  });
  it("eliminar: 404 real y redirección solo si se pide y estaba publicada", async () => {
    const c = await setup();
    const pub = await newEntry(c, "Ana"); await c.svc.publish(pub.id, ACTOR);
    const draft = await newEntry(c, "Borrador", { cargo: "x" });
    await c.svc.removeEntry(pub.id, { redirectTo: "https://otra.test/equipo" }, ACTOR);
    await c.svc.removeEntry(draft.id, { redirectTo: "/equipo" }, ACTOR);
    expect(c.redirects).toEqual([{ from: "/equipo/ana", to: "https://otra.test/equipo", kind: "create" }]);
    expect(await c.svc.publicExists("equipo", "ana")).toBe(false);
    await expect(c.svc.entry(pub.id)).rejects.toMatchObject({ code: "not_found" });
  });
  it("«no indexar» deja la ficha fuera del sitemap pero accesible", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "CTO" }, { noindex: true }); await c.svc.publish(e.id, ACTOR);
    expect(await c.svc.publicExists("equipo", "ana")).toBe(true);
    expect(await c.svc.sitemapEntries()).toEqual([]);
  });
});

describe("versiones", () => {
  it("cada publicación deja una versión y se puede recuperar al borrador sin publicar", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana", { cargo: "v1" }); await c.svc.publish(e.id, ACTOR);
    await c.svc.saveEntry({ collectionId: c.col.id, id: e.id, title: "Ana", data: { cargo: "v2" } }, ACTOR); await c.svc.publish(e.id, ACTOR);
    const vs = await c.svc.versions(e.id);
    expect(vs).toHaveLength(2);
    const old = vs[vs.length - 1];
    const back = await c.svc.restore(e.id, old.version);
    expect(back.data.cargo).toBe("v1");
    expect(JSON.stringify((await c.svc.resolvePublic("equipo", "ana", c.site))!.blocks)).toContain("v2");
    await expect(c.svc.restore(e.id, 999)).rejects.toMatchObject({ code: "not_found" });
  });
  it("conserva como máximo 30 versiones", async () => {
    const c = await setup();
    const e = await newEntry(c, "Ana");
    for (let i = 0; i < 35; i++) await c.svc.publish(e.id, ACTOR);
    expect((await c.svc.versions(e.id)).length).toBe(30);
  });
});

describe("listado público y relaciones", () => {
  it("solo muestra fichas PUBLICADAS, con orden, filtro por selección y enlace a la ficha", async () => {
    const c = await setup();
    for (const [t, nivel] of [["Beta", "Senior"], ["Alfa", "Junior"], ["Gamma", "Junior"]] as const) { const e = await newEntry(c, t, { cargo: "x", nivel }, { category: "Técnica" }); if (t !== "Gamma") await c.svc.publish(e.id, ACTOR); }
    const l = await c.svc.publicListing("equipo", { typeField: "nivel", sort: "title", groupByCategory: true, buttonLabel: "Ver" });
    expect(l.found).toBe(true);
    expect(l.items.map((i) => i.title)).toEqual(["Alfa", "Beta"]);
    expect(l.items[0]).toMatchObject({ type: "Junior", group: "Técnica", linkUrl: "/equipo/alfa" });
    expect(l.typeLabel).toBe("Nivel");
    // un campo de tipo inexistente se ignora (no filtra por datos ajenos)
    expect((await c.svc.publicListing("equipo", { typeField: "cargo" })).items[0].type).toBe("Técnica");
    expect(await c.svc.publicListing("no-existe")).toMatchObject({ found: false, items: [] });
  });
  it("carga el contenido solo de las fichas que muestra", async () => {
    const c = await setup();
    for (const t of ["Carla", "Ana", "Bea"]) await c.svc.publish((await newEntry(c, t)).id, ACTOR);
    const l = await c.svc.publicListing("equipo", { sort: "title", maxItems: 2 });
    expect(l.items.map((i) => i.title)).toEqual(["Ana", "Bea"]);
    expect(c.store.loaded).toEqual([2]);
  });
  it("la caché no sirve contenido anterior a un cambio ni de otra empresa", async () => {
    const c = await setup(company(NO_PRICE_ADAPTER, "empresa-cache-a"));
    const e = await newEntry(c, "Ana");
    await c.svc.publish(e.id, ACTOR);
    await c.svc.publicListing("equipo");
    expect((await c.svc.publicListing("equipo")).items).toHaveLength(1);
    expect(c.store.keyReads).toBe(1);
    await c.svc.unpublish(e.id, {}, ACTOR);
    expect((await c.svc.publicListing("equipo")).items).toEqual([]);
    const otra = await setup(company(NO_PRICE_ADAPTER, "empresa-cache-b"));
    expect((await otra.svc.publicListing("equipo")).items).toEqual([]);
  });
  it("una relación solo enlaza fichas publicadas", async () => {
    const c = await setup();
    await c.svc.saveFields(c.col.id, [...FIELDS, { key: "jefe", label: "Jefe", type: "relation", relation: "equipo", required: false }], ACTOR);
    c.templates.get("ficha-plantilla-equipo")!.published = [createBlock("text", { title: "", html: "<p>{{campo.jefe}}</p>" })];
    const boss = await newEntry(c, "Eva", { cargo: "CEO" });
    const e = await newEntry(c, "Ana", { cargo: "CTO", jefe: "eva" }); await c.svc.publish(e.id, ACTOR);
    expect(JSON.stringify((await c.svc.resolvePublic("equipo", "ana", c.site))!.blocks)).not.toContain("Eva");
    await c.svc.publish(boss.id, ACTOR);
    expect(JSON.stringify((await c.svc.resolvePublic("equipo", "ana", c.site))!.blocks)).toContain("href=\\\"/equipo/eva\\\"");
  });
});

describe("precio vinculado al catálogo propio", () => {
  const adapter = (table: Record<string, { amountCents: number; currency: string }>): PriceAdapter => ({ source: "catalog", resolve: async (ref) => table[ref] ?? null, options: async () => Object.keys(table).map((ref) => ({ ref, label: ref, price: table[ref] })) });
  it("es una referencia: si cambia el catálogo, cambia la ficha sin tocarla; sin catálogo no muestra precio", async () => {
    const table: Record<string, { amountCents: number; currency: string }> = { "product:1": { amountCents: 5000, currency: "EUR" } };
    const c = await setup(company(adapter(table)));
    c.templates.get("ficha-plantilla-equipo")!.published = [createBlock("text", { title: "Precio", html: "<p>{{campo.tarifa}}</p>" })];
    const e = await newEntry(c, "Ana", { cargo: "x", tarifa: { ref: "product:1" } }); await c.svc.publish(e.id, ACTOR);
    expect(JSON.stringify((await c.svc.resolvePublic("equipo", "ana", c.site))!.blocks)).toMatch(/50,00/);
    table["product:1"] = { amountCents: 7500, currency: "EUR" };
    expect(JSON.stringify((await c.svc.resolvePublic("equipo", "ana", c.site))!.blocks)).toMatch(/75,00/);
    delete table["product:1"];
    const gone = await c.svc.resolvePublic("equipo", "ana", c.site);
    expect(JSON.stringify(gone!.blocks)).not.toMatch(/€|EUR/);
    // el servidor guarda la referencia, nunca un importe que llegue del navegador
    const stored = (await c.svc.entry(e.id)).entry.data.tarifa;
    expect(stored).toEqual({ ref: "product:1" });
    await expect(newEntry(c, "Mala", { cargo: "x", tarifa: { ref: "0.01" } })).rejects.toBeInstanceOf(CollectionsError);
  });
  it("el adaptador por defecto (sin catálogo) deja la interfaz preparada y no inventa precios", async () => {
    expect(NO_PRICE_ADAPTER.source).toBe("none");
    expect(await NO_PRICE_ADAPTER.resolve("product:1")).toBeNull();
    expect(await NO_PRICE_ADAPTER.options()).toEqual([]);
  });
});

describe("CSV", () => {
  it("comprueba sin escribir, importa válidas como borrador y actualiza solo si se pide", async () => {
    const c = await setup();
    const csv = ["título,categoría,cargo,nivel", "Ana,Técnica,CTO,Senior", "Luis,Nada,CTO,Senior", "Eva,Dirección,CEO,Junior"].join("\n");
    const dry = await c.svc.importCsv(c.col.id, csv, { apply: false }, ACTOR);
    expect(dry).toMatchObject({ created: 2, skipped: 1 });
    expect(await c.store.listEntries(c.col.id)).toHaveLength(0);
    const done = await c.svc.importCsv(c.col.id, csv, { apply: true }, ACTOR);
    expect(done).toMatchObject({ created: 2, skipped: 1 });
    const all = await c.store.listEntries(c.col.id);
    expect(all.map((e) => e.status)).toEqual(["draft", "draft"]);
    expect(await c.svc.publicExists("equipo", "ana")).toBe(false);
    const again = await c.svc.importCsv(c.col.id, "título,cargo\nAna,Nuevo", { apply: true }, ACTOR);
    expect(again).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    const upd = await c.svc.importCsv(c.col.id, "título,cargo\nAna,Nuevo", { apply: true, update: true }, ACTOR);
    expect(upd).toMatchObject({ updated: 1 });
    expect((await c.store.getEntryBySlug(c.col.id, "ana"))!.data.cargo).toBe("Nuevo");
    expect((await c.svc.importCsv(c.col.id, "cargo\nX", { apply: true }, ACTOR)).headerErrors.length).toBeGreaterThan(0);
    expect(await c.svc.exportCsv(c.col.id)).toContain("Ana");
  });
});

describe("aislamiento entre dos empresas", () => {
  it("misma colección y mismo slug: cada empresa solo ve lo suyo, en público, listado, sitemap y CSV", async () => {
    const a = await setup(); const b = await setup(company());
    const ea = await newEntry(a, "Ana", { cargo: "CTO de A" }); await a.svc.publish(ea.id, ACTOR);
    // La empresa B tiene la MISMA dirección /equipo/ana pero sin publicar
    const eb = await newEntry(b, "Ana", { cargo: "CTO de B" });
    expect(await a.svc.publicExists("equipo", "ana")).toBe(true);
    expect(await b.svc.publicExists("equipo", "ana")).toBe(false);
    expect(await b.svc.resolvePublic("equipo", "ana", b.site)).toBeNull();
    expect((await b.svc.publicListing("equipo")).items).toEqual([]);
    expect(await b.svc.sitemapEntries()).toEqual([]);
    expect(await b.svc.exportCsv(b.col.id)).not.toContain("CTO de A");
    await b.svc.publish(eb.id, ACTOR);
    expect(JSON.stringify((await a.svc.resolvePublic("equipo", "ana", a.site))!.blocks)).toContain("CTO de A");
    expect(JSON.stringify((await b.svc.resolvePublic("equipo", "ana", b.site))!.blocks)).toContain("CTO de B");
    expect(JSON.stringify((await b.svc.resolvePublic("equipo", "ana", b.site))!.blocks)).not.toContain("CTO de A");
    // Borrar en A no toca B
    await a.svc.remove(a.col.id, ACTOR);
    expect(await b.svc.publicExists("equipo", "ana")).toBe(true);
    // Plantillas y redirecciones también son de cada empresa
    expect(b.templates.has("ficha-plantilla-equipo")).toBe(true);
    expect(a.redirects).not.toBe(b.redirects);
  });
  it("una ficha de otra colección no se puede tocar desde esta (ni reordenar)", async () => {
    const c = await setup();
    const other = await c.svc.create({ name: "Casos" }, ACTOR);
    const e = await newEntry(c, "Ana");
    await expect(c.svc.saveEntry({ collectionId: other.id, id: e.id, title: "x", data: {} }, ACTOR)).rejects.toMatchObject({ code: "not_found" });
    await expect(c.svc.reorder(other.id, [e.id])).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("rutas públicas: 404 real", () => {
  const deps = (exists: (p: string, s: string) => boolean): PublicRouteDeps => ({
    multi: true,
    tenantPage: async () => null, dynamicPageExists: async () => false, blogLicensed: async () => false, blogPostPublished: async () => false, moduleAvailable: async () => false,
    collectionEntry: async (p, s) => exists(p, s),
  });
  it("/prefijo/slug: 200 solo si la ficha está publicada; si no, 404", async () => {
    expect(classifyPublicPath("/equipo/ana", true)).toEqual({ kind: "collectionEntry", prefix: "equipo", slug: "ana" });
    expect(await resolvePublicRoute("/equipo/ana", deps((p, s) => p === "equipo" && s === "ana"))).toEqual({ status: 200 });
    expect(await resolvePublicRoute("/equipo/otra", deps(() => false))).toEqual({ status: 404 });
    // sin comprobación disponible (empresa sin migrar), la ruta no existe como siempre
    expect(await resolvePublicRoute("/equipo/ana", { ...deps(() => true), collectionEntry: undefined })).toEqual({ status: 404 });
    // los privados y las rutas conocidas no cambian
    expect(classifyPublicPath("/admin/cms/colecciones", true).kind).toBe("app");
    expect(classifyPublicPath("/blog/algo", true).kind).toBe("blogPost");
    expect(classifyPublicPath("/tienda/curso", true).kind).not.toBe("collectionEntry");
  });
  it("cualquier fallo de la consulta no rompe la navegación", async () => {
    const d = { ...deps(() => true), collectionEntry: async () => { throw new Error("BD caída"); } };
    expect(await resolvePublicRoute("/equipo/ana", d)).toEqual({ status: 200 });
  });
  it("la dirección /prefijo/slug se parte igual en servidor y SEO", () => {
    expect(splitEntryPath("/equipo/ana")).toEqual({ prefix: "equipo", slug: "ana" });
  });
});

describe("permisos de Studio para colecciones", () => {
  const procs = Object.keys((studioCollectionsRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures);
  it("cada procedimiento de gestión está clasificado y los públicos no llevan nivel", () => {
    for (const p of procs) {
      const level = studioLevelFor(`studioCollections.${p}`);
      if (p.startsWith("public")) expect(level, p).toBeNull();
      else { expect(level, p).not.toBeNull(); expect(CLASSIFIED_COLLECTIONS_PROCEDURES, p).toContain(p); }
    }
    for (const p of CLASSIFIED_COLLECTIONS_PROCEDURES) expect(procs, p).toContain(p);
  });
  it("editar / publicar / administrar se separan; lo desconocido exige administrar", () => {
    expect(studioLevelFor("studioCollections.saveEntry")).toBe("edit");
    expect(studioLevelFor("studioCollections.previewEntry")).toBe("edit");
    expect(studioLevelFor("studioCollections.publishEntry")).toBe("publish");
    expect(studioLevelFor("studioCollections.unpublishEntry")).toBe("publish");
    expect(studioLevelFor("studioCollections.restoreVersion")).toBe("publish");
    for (const p of ["create", "update", "saveFields", "deleteCollection", "deleteEntry", "algoNuevo"]) expect(studioLevelFor(`studioCollections.${p}`), p).toBe("admin");
    const editor = new Set(["content.edit"] as const);
    expect(studioLevelAllowed(editor as never, studioLevelFor("studioCollections.saveEntry")!)).toBe(true);
    expect(studioLevelAllowed(editor as never, studioLevelFor("studioCollections.publishEntry")!)).toBe(false);
    expect(studioLevelAllowed(editor as never, studioLevelFor("studioCollections.deleteEntry")!)).toBe(false);
    const publisher = new Set(["content.publish"] as const);
    expect(studioPermissionsFor(publisher as never)).toMatchObject({ edit: true, publish: true, admin: false });
  });
});
