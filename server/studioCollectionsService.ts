/**
 * Colecciones y fichas dinámicas de Elephant Studio (CAP-03): lógica de negocio sobre un almacén y unos puertos
 * inyectables (el mismo código corre con la BD de la empresa y con almacenes en memoria en las pruebas).
 *
 * - Una empresa = una BD: el almacén real (studioCollectionsStore.ts) solo ve las colecciones de la empresa en curso.
 *   Aquí no hay `tenant_id`, ni empresa que llegue por parámetro.
 * - La ficha pública se sirve SOLO desde la instantánea publicada de la entrada y desde los bloques PUBLICADOS de la
 *   plantilla; el borrador solo lo ve el editor (vista previa).
 * - Cambiar la dirección de una ficha publicada crea una redirección 301; despublicar o eliminar deja un 404 real
 *   (y, si la persona lo pide, una redirección).
 */
import type { PageBlock } from "../shared/pageBlocks";
import {
  LIMITS, SCHEMA_TYPES, SORT_MODES, bindEntryToBlocks, brokenFieldLinks, buildEntrySeo, collectionSlugProblem, defaultTemplateBlocks,
  entryPath, entrySlugProblem, entryToCsvRow, listingItems, planCsvImport, prefixProblem, slugify, sortRows, templateSlugFor, toCsv, validateEntry,
  validateFieldDefs,
  type CollectionDef, type EntryContent, type EntryData, type EntrySeo, type EntryStatus, type FieldDef, type ListRow, type ListingOptions,
  type ResolvedPrice, type SchemaType, type SortMode, type EntryInputRaw,
} from "../shared/studio/collections";

export type CollectionsErrorCode = "invalid" | "not_found" | "conflict" | "forbidden";
export class CollectionsError extends Error {
  constructor(message: string, readonly code: CollectionsErrorCode = "invalid", readonly details?: string[]) {
    super(message);
    this.name = "CollectionsError";
  }
}

export type PublicListing = { items: ReturnType<typeof listingItems>; typeLabel: string; modeLabel: string; found: boolean };
const LISTING_MAX = 120;
const LISTING_CACHE_MS = 30_000;
const LISTING_CACHE_ENTRIES = 200;
const listingCache = new Map<string, { at: number; value: PublicListing }>();

export interface CollectionRow extends CollectionDef { id: number; version: number; createdAt: number; updatedAt: number }
export interface PublishedSnapshot { slug: string; content: EntryContent }
/** Lo mínimo de una ficha publicada para ordenar el listado: sin su contenido. */
export interface PublishedKey { id: number; title: string; date: string; sortOrder: number; publishedAt: number }
export interface EntryRow {
  id: number;
  collectionId: number;
  slug: string;
  title: string;
  category: string;
  sortOrder: number;
  data: EntryData;
  seoTitle: string;
  seoDescription: string;
  socialImage: string;
  noindex: boolean;
  status: EntryStatus;
  published: PublishedSnapshot | null;
  publishedAt: number | null;
  version: number;
  createdAt: number;
  updatedAt: number;
}
export interface VersionRow { entryId: number; version: number; snapshot: PublishedSnapshot; author: number | null; createdAt: number }

/** Almacén de datos de la empresa en curso. */
export interface CollectionStore {
  listCollections(): Promise<CollectionRow[]>;
  getCollectionById(id: number): Promise<CollectionRow | null>;
  getCollectionBySlug(slug: string): Promise<CollectionRow | null>;
  getCollectionByPrefix(prefix: string): Promise<CollectionRow | null>;
  insertCollection(c: Omit<CollectionRow, "id" | "version" | "createdAt" | "updatedAt">, actor: number | null, now: number): Promise<number>;
  updateCollection(id: number, patch: Partial<Pick<CollectionRow, "name" | "prefix" | "categories" | "sort" | "schemaType">>, now: number): Promise<void>;
  replaceFields(id: number, fields: FieldDef[], now: number): Promise<void>;
  deleteCollection(id: number): Promise<void>;
  listEntries(collectionId: number, f?: { status?: EntryStatus; category?: string; q?: string }): Promise<EntryRow[]>;
  /** Cuántas fichas hay y cuántas publicadas, sin traer su contenido. */
  countEntries(collectionId: number): Promise<{ entries: number; published: number }>;
  /** Huella de las fichas publicadas: cambia al publicar, retirar, editar o eliminar cualquiera de ellas. */
  publishedStamp(collectionId: number): Promise<string>;
  listPublishedKeys(collectionId: number, dateKey: string | undefined): Promise<PublishedKey[]>;
  getPublishedByIds(ids: number[]): Promise<Array<{ id: number; published: PublishedSnapshot }>>;
  getEntryById(id: number): Promise<EntryRow | null>;
  getEntryBySlug(collectionId: number, slug: string): Promise<EntryRow | null>;
  insertEntry(e: Omit<EntryRow, "id" | "version" | "createdAt" | "updatedAt" | "published" | "publishedAt" | "status">, actor: number | null, now: number): Promise<number>;
  updateEntry(id: number, patch: Partial<Omit<EntryRow, "id" | "collectionId" | "createdAt">>, expectedVersion: number | null, now: number): Promise<boolean>;
  deleteEntry(id: number): Promise<void>;
  addVersion(v: VersionRow): Promise<void>;
  listVersions(entryId: number): Promise<VersionRow[]>;
  pruneVersions(entryId: number, keep: number): Promise<void>;
}

export interface PriceOption { ref: string; label: string; price: ResolvedPrice | null }
/** Adaptador del precio vinculado al catálogo propio (referencia, nunca copia). */
export interface PriceAdapter {
  resolve(ref: string): Promise<ResolvedPrice | null>;
  options(): Promise<PriceOption[]>;
  /** Origen declarado en la interfaz: `catalog` = tienda de la empresa; `none` = aún no hay catálogo integrado. */
  readonly source: "catalog" | "none";
}
/** Adaptador por defecto: sin catálogo integrado, los campos de precio quedan preparados pero no resuelven nada. */
export const NO_PRICE_ADAPTER: PriceAdapter = { source: "none", resolve: async () => null, options: async () => [] };

export interface Ports {
  sanitizeRich(html: string): string;
  pages: {
    /** Crea la página plantilla (borrador) con estos bloques. No hace nada si ya existe. */
    ensureTemplate(slug: string, title: string, blocks: PageBlock[]): Promise<void>;
    /** Bloques de la plantilla: los publicados o, con `draft`, el borrador/lo actual del editor. `null`: sin plantilla publicada. */
    templateBlocks(slug: string, draft: boolean): Promise<PageBlock[] | null>;
    removeTemplate(slug: string): Promise<void>;
    /** ES-039: expande los componentes (bloques globales y sus valores) de la plantilla ANTES de enlazar los campos de la ficha, para que un campo dinámico de un componente se resuelva. */
    resolveGlobals?(blocks: PageBlock[]): Promise<PageBlock[]>;
  };
  redirects: {
    rename(fromPath: string, toPath: string, actor: Actor): Promise<void>;
    create(fromPath: string, toPath: string, actor: Actor): Promise<void>;
  };
  prices: PriceAdapter;
  now(): number;
  /** Identifica a la empresa en curso para la caché de listados; sin él no hay caché. */
  cacheScope?(): string;
}
export interface Actor { id?: number | null; name?: string | null }

const MAX_TITLE = LIMITS.title;
const norm = (s: string) => s.trim();

export interface CollectionInput {
  name: string;
  slug?: string;
  prefix?: string;
  categories?: string[];
  sort?: SortMode;
  schemaType?: SchemaType;
  fields?: unknown;
}

export interface PublicEntry {
  collection: { slug: string; name: string; prefix: string };
  slug: string;
  title: string;
  category: string;
  blocks: PageBlock[];
  seo: EntrySeo;
  updatedAt: number;
  publishedAt: number | null;
}

export class CollectionsService {
  constructor(private readonly store: CollectionStore, private readonly ports: Ports) {}

  // ─── Colecciones ────────────────────────────────────────────────────────────

  async list(): Promise<Array<CollectionRow & { entries: number; published: number }>> {
    const cols = await this.store.listCollections();
    return Promise.all(cols.map(async (c) => ({ ...c, ...(await this.store.countEntries(c.id)) })));
  }

  async get(id: number): Promise<CollectionRow> {
    const c = await this.store.getCollectionById(id);
    if (!c) throw new CollectionsError("La colección no existe.", "not_found");
    return c;
  }

  private cleanCategories(list: string[] | undefined): string[] {
    const out = Array.from(new Set((list ?? []).map((c) => norm(String(c)).slice(0, 80)).filter(Boolean)));
    if (out.length > LIMITS.categories) throw new CollectionsError(`Máximo ${LIMITS.categories} categorías.`);
    return out;
  }

  async create(input: CollectionInput, actor: Actor): Promise<CollectionRow> {
    const name = norm(input.name ?? "").slice(0, 120);
    if (!name) throw new CollectionsError("Indica el nombre de la colección.");
    const slug = input.slug ? input.slug : slugify(name, 40);
    const sp = collectionSlugProblem(slug);
    if (sp) throw new CollectionsError(sp);
    const prefix = input.prefix ? input.prefix : slug;
    const pp = prefixProblem(prefix);
    if (pp) throw new CollectionsError(pp);
    if (await this.store.getCollectionBySlug(slug)) throw new CollectionsError("Ya tienes una colección con ese nombre interno.", "conflict");
    if (await this.store.getCollectionByPrefix(prefix)) throw new CollectionsError("Ya hay una colección con ese prefijo de dirección.", "conflict");
    const all = await this.store.listCollections();
    const fv = validateFieldDefs(input.fields ?? [], [...all.map((c) => c.slug), slug]);
    if (!fv.ok) throw new CollectionsError(fv.error);
    const sort = (SORT_MODES as readonly string[]).includes(input.sort ?? "") ? (input.sort as SortMode) : "manual";
    const schemaType = (SCHEMA_TYPES as readonly string[]).includes(input.schemaType ?? "") ? (input.schemaType as SchemaType) : "none";
    const def: CollectionDef = { slug, name, prefix, templateSlug: templateSlugFor(slug), categories: this.cleanCategories(input.categories), sort, schemaType, fields: fv.fields };
    const now = this.ports.now();
    const id = await this.store.insertCollection(def, actor.id ?? null, now);
    await this.store.replaceFields(id, def.fields, now);
    // La plantilla nace como borrador con una maqueta automática ya enlazada a los campos; se rediseña en el editor de bloques
    await this.ports.pages.ensureTemplate(def.templateSlug, `Ficha: ${name}`, defaultTemplateBlocks(def));
    return this.get(id);
  }

  /** Cambia nombre, prefijo, categorías, orden y datos estructurados. El cambio de prefijo redirige (301) las fichas publicadas. */
  async update(id: number, patch: Partial<Pick<CollectionInput, "name" | "prefix" | "categories" | "sort" | "schemaType">>, actor: Actor): Promise<CollectionRow> {
    const cur = await this.get(id);
    // Foto de lo anterior: el almacén puede devolver el mismo objeto que luego se modifica
    const oldPrefix = cur.prefix;
    const p: Parameters<CollectionStore["updateCollection"]>[1] = {};
    if (patch.name !== undefined) {
      const name = norm(patch.name).slice(0, 120);
      if (!name) throw new CollectionsError("Indica el nombre de la colección.");
      p.name = name;
    }
    if (patch.categories !== undefined) {
      const cats = this.cleanCategories(patch.categories);
      // Una categoría en uso no se puede quitar sin decidir qué pasa con sus fichas
      const used = new Set((await this.store.listEntries(id)).map((e) => e.category).filter(Boolean));
      const lost = Array.from(used).filter((c) => !cats.includes(c));
      if (lost.length) throw new CollectionsError(`Hay fichas en las categorías: ${lost.join(", ")}. Cámbialas de categoría antes de quitarlas.`, "conflict");
      p.categories = cats;
    }
    if (patch.sort !== undefined) {
      if (!(SORT_MODES as readonly string[]).includes(patch.sort)) throw new CollectionsError("El orden no es válido.");
      p.sort = patch.sort;
    }
    if (patch.schemaType !== undefined) {
      if (!(SCHEMA_TYPES as readonly string[]).includes(patch.schemaType)) throw new CollectionsError("El tipo de datos estructurados no es válido.");
      p.schemaType = patch.schemaType;
    }
    if (patch.prefix !== undefined && patch.prefix !== cur.prefix) {
      const pp = prefixProblem(patch.prefix);
      if (pp) throw new CollectionsError(pp);
      if (await this.store.getCollectionByPrefix(patch.prefix)) throw new CollectionsError("Ya hay una colección con ese prefijo de dirección.", "conflict");
      p.prefix = patch.prefix;
    }
    await this.store.updateCollection(id, p, this.ports.now());
    if (p.prefix) {
      for (const e of await this.store.listEntries(id, { status: "published" })) await this.ports.redirects.rename(entryPath(oldPrefix, e.slug), entryPath(p.prefix, e.slug), actor);
    }
    return this.get(id);
  }

  /**
   * Guarda los campos. Quitar o cambiar un campo no borra los datos de las fichas publicadas (siguen en su publicación);
   * en los borradores, el dato huérfano se descarta la próxima vez que se guarde la ficha.
   */
  async saveFields(id: number, fields: unknown, _actor: Actor): Promise<{ collection: CollectionRow; templateIssues: string[] }> {
    const cur = await this.get(id);
    const all = await this.store.listCollections();
    const fv = validateFieldDefs(fields, all.map((c) => c.slug));
    if (!fv.ok) throw new CollectionsError(fv.error);
    await this.store.replaceFields(id, fv.fields, this.ports.now());
    const blocks = await this.ports.pages.templateBlocks(cur.templateSlug, true);
    const templateIssues = blocks ? brokenFieldLinks(blocks, fv.fields) : [];
    return { collection: await this.get(id), templateIssues };
  }

  /** Elimina la colección, sus fichas y su plantilla. Las fichas publicadas dejan de existir (404 real). */
  async remove(id: number, _actor: Actor): Promise<{ removedEntries: number }> {
    const cur = await this.get(id);
    const entries = await this.store.listEntries(id);
    for (const e of entries) await this.store.deleteEntry(e.id);
    await this.store.deleteCollection(id);
    await this.ports.pages.removeTemplate(cur.templateSlug).catch(() => {});
    return { removedEntries: entries.length };
  }

  /** Estado de la plantilla: enlaces rotos y si ya está publicada. */
  async templateHealth(id: number): Promise<{ templateSlug: string; published: boolean; brokenLinks: string[] }> {
    const c = await this.get(id);
    const [pub, draft] = await Promise.all([this.ports.pages.templateBlocks(c.templateSlug, false), this.ports.pages.templateBlocks(c.templateSlug, true)]);
    return { templateSlug: c.templateSlug, published: !!pub, brokenLinks: brokenFieldLinks(draft ?? pub ?? [], c.fields) };
  }

  // ─── Fichas ─────────────────────────────────────────────────────────────────

  async entries(collectionId: number, f: { status?: EntryStatus; category?: string; q?: string } = {}): Promise<EntryRow[]> {
    await this.get(collectionId);
    return this.store.listEntries(collectionId, f);
  }

  async entry(id: number): Promise<{ entry: EntryRow; collection: CollectionRow }> {
    const entry = await this.store.getEntryById(id);
    if (!entry) throw new CollectionsError("La ficha no existe.", "not_found");
    return { entry, collection: await this.get(entry.collectionId) };
  }

  private stripUnknown(def: CollectionRow, raw: EntryInputRaw): EntryInputRaw {
    const known = new Set(def.fields.map((f) => f.key));
    const data = raw.data && typeof raw.data === "object" ? Object.fromEntries(Object.entries(raw.data as Record<string, unknown>).filter(([k]) => known.has(k))) : {};
    return { ...raw, data };
  }

  private async uniqueSlug(collectionId: number, base: string, selfId?: number): Promise<string> {
    let slug = base || "ficha";
    for (let n = 2; ; n++) {
      const hit = await this.store.getEntryBySlug(collectionId, slug);
      if (!hit || hit.id === selfId) return slug;
      slug = `${base.slice(0, 76)}-${n}`;
    }
  }

  /**
   * Crea o actualiza una ficha (siempre como borrador de trabajo: lo publicado no cambia hasta «Publicar»).
   * Los campos obligatorios solo se exigen al publicar. `expectedVersion` evita pisar lo que otra persona guardó.
   */
  async saveEntry(input: { collectionId: number; id?: number; slug?: string; expectedVersion?: number } & EntryInputRaw, actor: Actor): Promise<EntryRow> {
    const col = await this.get(input.collectionId);
    const raw = this.stripUnknown(col, input);
    const relaxed: CollectionDef = { ...col, fields: col.fields.map((f) => ({ ...f, required: false })) };
    const v = validateEntry(relaxed, raw, this.ports.sanitizeRich);
    if (!v.ok) throw new CollectionsError(v.errors[0], "invalid", v.errors);
    const c = v.content;
    const now = this.ports.now();
    if (input.id) {
      const cur = await this.store.getEntryById(input.id);
      if (!cur || cur.collectionId !== col.id) throw new CollectionsError("La ficha no existe.", "not_found");
      let slug = cur.slug;
      if (input.slug && input.slug !== cur.slug) {
        const sp = entrySlugProblem(input.slug);
        if (sp) throw new CollectionsError(sp);
        if (await this.store.getEntryBySlug(col.id, input.slug)) throw new CollectionsError("Ya hay una ficha con esa dirección en esta colección.", "conflict");
        slug = input.slug;
      }
      const ok = await this.store.updateEntry(cur.id, { slug, title: c.title, category: c.category, data: c.data, seoTitle: c.seoTitle, seoDescription: c.seoDescription, socialImage: c.socialImage, noindex: c.noindex }, input.expectedVersion ?? null, now);
      if (!ok) throw new CollectionsError("Otra persona guardó esta ficha mientras la editabas. Recarga para ver sus cambios.", "conflict");
      // La dirección de una ficha PUBLICADA es la que está en vivo: cambiarla redirige la antigua (301)
      if (slug !== cur.slug && cur.status === "published") {
        await this.store.updateEntry(cur.id, { published: cur.published ? { ...cur.published, slug } : null }, null, now);
        await this.ports.redirects.rename(entryPath(col.prefix, cur.slug), entryPath(col.prefix, slug), actor);
      }
      return (await this.store.getEntryById(cur.id))!;
    }
    const base = input.slug ? input.slug : slugify(c.title, 80);
    const sp = entrySlugProblem(base);
    if (sp) throw new CollectionsError(sp);
    if (input.slug && (await this.store.getEntryBySlug(col.id, input.slug))) throw new CollectionsError("Ya hay una ficha con esa dirección en esta colección.", "conflict");
    if ((await this.store.listEntries(col.id)).length >= LIMITS.entries) throw new CollectionsError(`Una colección admite como máximo ${LIMITS.entries} fichas.`);
    const slug = input.slug ? input.slug : await this.uniqueSlug(col.id, base);
    const all = await this.store.listEntries(col.id);
    const id = await this.store.insertEntry({ collectionId: col.id, slug, title: c.title, category: c.category, sortOrder: all.reduce((m, e) => Math.max(m, e.sortOrder), 0) + 1, data: c.data, seoTitle: c.seoTitle, seoDescription: c.seoDescription, socialImage: c.socialImage, noindex: c.noindex }, actor.id ?? null, now);
    return (await this.store.getEntryById(id))!;
  }

  private contentOf(e: Pick<EntryRow, "title" | "category" | "data" | "seoTitle" | "seoDescription" | "socialImage" | "noindex">): EntryContent {
    return { title: e.title, category: e.category, data: e.data, seoTitle: e.seoTitle, seoDescription: e.seoDescription, socialImage: e.socialImage, noindex: e.noindex };
  }

  /** Publica la ficha: valida TODO (obligatorios incluidos), guarda la instantánea pública y una versión del historial. */
  async publish(id: number, actor: Actor): Promise<EntryRow> {
    const { entry, collection } = await this.entry(id);
    const v = validateEntry(collection, this.stripUnknown(collection, { ...entry }), this.ports.sanitizeRich);
    if (!v.ok) throw new CollectionsError(`No se puede publicar: ${v.errors[0]}`, "invalid", v.errors);
    const now = this.ports.now();
    const snapshot: PublishedSnapshot = { slug: entry.slug, content: v.content };
    await this.store.updateEntry(id, { status: "published", published: snapshot, publishedAt: entry.publishedAt ?? now }, null, now);
    // La versión del historial es la de la fila tras guardar (el almacén la incrementa en cada cambio)
    const fresh = (await this.store.getEntryById(id))!;
    await this.store.addVersion({ entryId: id, version: fresh.version, snapshot, author: actor.id ?? null, createdAt: now });
    await this.store.pruneVersions(id, LIMITS.versions);
    return (await this.store.getEntryById(id))!;
  }

  /** La ficha deja de verse (404 real, fuera del sitemap). Con `redirectTo`, la dirección antigua redirige a otra (301). */
  async unpublish(id: number, opts: { redirectTo?: string } = {}, actor: Actor = {}): Promise<EntryRow> {
    const { entry, collection } = await this.entry(id);
    if (entry.status !== "published") return entry;
    const target = this.checkRedirectTarget(opts.redirectTo);
    await this.store.updateEntry(id, { status: "unpublished" }, null, this.ports.now());
    if (target) await this.ports.redirects.create(entryPath(collection.prefix, entry.slug), target, actor);
    return (await this.store.getEntryById(id))!;
  }

  async removeEntry(id: number, opts: { redirectTo?: string } = {}, actor: Actor = {}): Promise<void> {
    const { entry, collection } = await this.entry(id);
    const target = this.checkRedirectTarget(opts.redirectTo);
    await this.store.deleteEntry(id);
    if (target && entry.status === "published") await this.ports.redirects.create(entryPath(collection.prefix, entry.slug), target, actor);
  }

  private checkRedirectTarget(t: string | undefined): string | null {
    if (!t) return null;
    const s = t.trim();
    if (!s) return null;
    if (!/^\/(?![\/\\])[^\s]*$/.test(s) && !/^https:\/\/[^\s]+$/i.test(s)) throw new CollectionsError("La redirección debe llevar a una ruta de tu web (por ejemplo /equipo) o a una dirección https://.");
    return s;
  }

  async versions(id: number): Promise<Array<{ version: number; createdAt: number; title: string; author: number | null }>> {
    await this.entry(id);
    return (await this.store.listVersions(id)).map((v) => ({ version: v.version, createdAt: v.createdAt, title: v.snapshot.content.title, author: v.author }));
  }

  /** Vuelve a una versión publicada: pasa al borrador de trabajo (no se publica hasta pulsar «Publicar»). */
  async restore(id: number, version: number): Promise<EntryRow> {
    const { entry } = await this.entry(id);
    const v = (await this.store.listVersions(id)).find((x) => x.version === version);
    if (!v) throw new CollectionsError("Esa versión ya no existe.", "not_found");
    const c = v.snapshot.content;
    await this.store.updateEntry(id, { title: c.title, category: c.category, data: c.data, seoTitle: c.seoTitle, seoDescription: c.seoDescription, socialImage: c.socialImage, noindex: c.noindex }, null, this.ports.now());
    return (await this.store.getEntryById(entry.id))!;
  }

  async reorder(collectionId: number, orderedIds: number[]): Promise<void> {
    await this.get(collectionId);
    const mine = new Set((await this.store.listEntries(collectionId)).map((e) => e.id));
    if (orderedIds.some((i) => !mine.has(i))) throw new CollectionsError("Alguna ficha no pertenece a esta colección.", "forbidden");
    const now = this.ports.now();
    for (const [i, id] of Array.from(orderedIds.entries())) await this.store.updateEntry(id, { sortOrder: i + 1 }, null, now);
  }

  // ─── Público ────────────────────────────────────────────────────────────────

  private async resolvePrices(def: CollectionDef, data: EntryData): Promise<Record<string, ResolvedPrice | null>> {
    const out: Record<string, ResolvedPrice | null> = {};
    for (const f of def.fields) {
      if (f.type === "price" && data[f.key] && typeof data[f.key] === "object") out[f.key] = await this.ports.prices.resolve((data[f.key] as { ref: string }).ref).catch(() => null);
      else if (f.type === "number" && f.role === "price" && typeof data[f.key] === "number") out[f.key] = null;
    }
    return out;
  }

  private async resolveRelations(def: CollectionDef, data: EntryData): Promise<Record<string, { title: string; url: string } | null>> {
    const out: Record<string, { title: string; url: string } | null> = {};
    for (const f of def.fields) {
      if (f.type !== "relation" || typeof data[f.key] !== "string") continue;
      const other = f.relation ? await this.store.getCollectionBySlug(f.relation) : null;
      const e = other ? await this.store.getEntryBySlug(other.id, String(data[f.key])) : null;
      // Solo una ficha PUBLICADA se enlaza desde fuera: un borrador no se filtra por una relación
      out[f.key] = other && e && e.status === "published" && e.published ? { title: e.published.content.title, url: entryPath(other.prefix, e.published.slug) } : null;
    }
    return out;
  }

  private async render(col: CollectionRow, e: EntryRow, content: EntryContent, slug: string, draft: boolean, site: { origin: string; brand: string }): Promise<PublicEntry | null> {
    const tplRaw = (await this.ports.pages.templateBlocks(col.templateSlug, draft)) ?? defaultTemplateBlocks(col);
    const tpl = this.ports.pages.resolveGlobals ? await this.ports.pages.resolveGlobals(tplRaw) : tplRaw;
    const [prices, relations] = await Promise.all([this.resolvePrices(col, content.data), this.resolveRelations(col, content.data)]);
    const url = entryPath(col.prefix, slug);
    const blocks = bindEntryToBlocks(tpl, { def: col, title: content.title, category: content.category, slug, url, data: content.data, prices, relations });
    const seo = buildEntrySeo({ def: col, content, slug, origin: site.origin, brand: site.brand, publishedAt: e.publishedAt ?? undefined, updatedAt: e.updatedAt, prices });
    return { collection: { slug: col.slug, name: col.name, prefix: col.prefix }, slug, title: content.title, category: content.category, blocks, seo, updatedAt: e.updatedAt, publishedAt: e.publishedAt };
  }

  /** Ficha pública: solo PUBLICADA, desde su instantánea y la plantilla publicada. Cualquier otra cosa: `null` (404 real). */
  async resolvePublic(prefix: string, slug: string, site: { origin: string; brand: string }): Promise<PublicEntry | null> {
    const col = await this.store.getCollectionByPrefix(prefix);
    if (!col) return null;
    const e = await this.store.getEntryBySlug(col.id, slug);
    if (!e || e.status !== "published" || !e.published) return null;
    return this.render(col, e, e.published.content, e.slug, false, site);
  }

  /** Existencia barata (sin pintar) para decidir 200/404 y para el sitemap. */
  async publicExists(prefix: string, slug: string): Promise<boolean> {
    const col = await this.store.getCollectionByPrefix(prefix);
    if (!col) return false;
    const e = await this.store.getEntryBySlug(col.id, slug);
    return !!e && e.status === "published" && !!e.published;
  }

  /** Vista previa para el editor: el borrador de la ficha con el borrador de la plantilla. Nunca pública. */
  async preview(id: number, site: { origin: string; brand: string }): Promise<PublicEntry> {
    const { entry, collection } = await this.entry(id);
    const r = await this.render(collection, entry, this.contentOf(entry), entry.slug, true, site);
    return r!;
  }

  /** Fichas publicadas para el sitemap (sin las marcadas «no indexar»). */
  async sitemapEntries(): Promise<Array<{ path: string; lastmod: number }>> {
    const out: Array<{ path: string; lastmod: number }> = [];
    for (const c of await this.store.listCollections()) {
      for (const e of await this.store.listEntries(c.id, { status: "published" })) {
        if (!e.published || e.published.content.noindex) continue;
        out.push({ path: entryPath(c.prefix, e.published.slug), lastmod: e.updatedAt });
      }
    }
    return out;
  }

  /**
   * Listado público de una colección: solo fichas PUBLICADAS, con los elementos de la «lista filtrable» existente.
   * Para ordenar se lee lo mínimo de cada ficha; el contenido completo, solo de las que se muestran. El resultado se guarda
   * unos segundos por empresa, y la huella de las publicadas impide servir uno anterior a un cambio.
   */
  async publicListing(collectionSlug: string, o: ListingOptions = {}): Promise<PublicListing> {
    const col = await this.store.getCollectionBySlug(collectionSlug);
    if (!col) return { items: [], typeLabel: "", modeLabel: "", found: false };
    const scope = this.ports.cacheScope?.();
    const key = scope === undefined ? null : JSON.stringify([scope, col.id, col.version, col.updatedAt, await this.store.publishedStamp(col.id), o.typeField, o.modeField, o.groupByCategory, o.sort, o.maxItems, o.buttonLabel]);
    const now = this.ports.now();
    const hit = key === null ? undefined : listingCache.get(key);
    if (hit && now - hit.at < LISTING_CACHE_MS) return hit.value;

    const dateKey = col.fields.find((f) => f.role === "date")?.key;
    const keys = await this.store.listPublishedKeys(col.id, dateKey);
    const shown = sortRows(
      keys.map((k) => ({ ...k, slug: "", category: "", data: (dateKey ? { [dateKey]: k.date } : {}) as EntryData })),
      (o.sort || col.sort) as SortMode, dateKey,
    ).slice(0, Math.max(1, Math.min(o.maxItems ?? LISTING_MAX, LISTING_MAX)));
    const snapshots = new Map((await this.store.getPublishedByIds(shown.map((k) => k.id))).map((e) => [e.id, e.published]));
    const rows: ListRow[] = shown.flatMap((k) => {
      const p = snapshots.get(k.id);
      return p ? [{ slug: p.slug, title: p.content.title, category: p.content.category, sortOrder: k.sortOrder, publishedAt: k.publishedAt, data: p.content.data }] : [];
    });
    const fieldLabel = (f?: string) => col.fields.find((x) => x.key === f && x.type === "select")?.label ?? "";
    const ok = (f?: string) => (f && col.fields.some((x) => x.key === f && x.type === "select") ? f : undefined);
    const opts: ListingOptions = { ...o, typeField: ok(o.typeField), modeField: ok(o.modeField) };
    const value = { items: listingItems(col, rows, opts), typeLabel: opts.typeField ? fieldLabel(opts.typeField) : "Categoría", modeLabel: fieldLabel(opts.modeField), found: true };
    if (key !== null) {
      if (listingCache.size >= LISTING_CACHE_ENTRIES) listingCache.delete(listingCache.keys().next().value!);
      listingCache.set(key, { at: now, value });
    }
    return value;
  }

  // ─── CSV ────────────────────────────────────────────────────────────────────

  async exportCsv(collectionId: number): Promise<string> {
    const col = await this.get(collectionId);
    const header = ["título", "dirección", "categoría", ...col.fields.map((f) => f.key)];
    const rows = (await this.store.listEntries(collectionId)).map((e) => entryToCsvRow(col, e));
    return toCsv([header, ...rows]);
  }

  /**
   * Importación CSV. Sin `apply`, solo informa (qué se crearía, qué se actualizaría, qué falla). Con `apply`, crea las fichas
   * válidas como BORRADOR (nunca publica) y, si `update`, actualiza las que ya existen con esa dirección.
   */
  async importCsv(collectionId: number, text: string, o: { apply: boolean; update?: boolean }, actor: Actor): Promise<{ created: number; updated: number; skipped: number; errors: Array<{ line: number; messages: string[] }>; headerErrors: string[] }> {
    const col = await this.get(collectionId);
    const plan = planCsvImport(col, text, this.ports.sanitizeRich);
    const result = { created: 0, updated: 0, skipped: 0, errors: [] as Array<{ line: number; messages: string[] }>, headerErrors: plan.headerErrors };
    if (plan.headerErrors.some((h) => h.startsWith("Falta") || h.startsWith("Máximo") || h.startsWith("El archivo"))) return result;
    for (const r of plan.rows) {
      if (r.errors.length) { result.errors.push({ line: r.line, messages: r.errors }); result.skipped++; continue; }
      const existing = await this.store.getEntryBySlug(collectionId, r.slug);
      if (existing && !o.update) { result.skipped++; result.errors.push({ line: r.line, messages: ["Ya existe una ficha con esa dirección (no se ha tocado)"] }); continue; }
      if (!o.apply) { existing ? result.updated++ : result.created++; continue; }
      await this.saveEntry({ collectionId, id: existing?.id, slug: r.slug, ...r.raw }, actor);
      existing ? result.updated++ : result.created++;
    }
    return result;
  }
}

export { SCHEMA_TYPES, SORT_MODES, MAX_TITLE };
