/**
 * Almacén SQL de las colecciones de Studio (migración 0115) en la BD de la empresa en curso.
 *
 * Sin `tenant_id`: cada empresa tiene su propia base de datos y `getDb()` devuelve la de la empresa del contexto validado
 * (Host → registro). Nada de aquí acepta una empresa por parámetro. SQL siempre parametrizado.
 * Sin las tablas (empresa sin migrar) → `CollectionsNotInstalled`, que el router convierte en un aviso claro.
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import type { CollectionRow, CollectionStore, EntryRow, PublishedKey, PublishedSnapshot, VersionRow } from "./studioCollectionsService";
import type { EntryData, EntryStatus, FieldDef, FieldRole, FieldType, SchemaType, SortMode } from "../shared/studio/collections";

export class CollectionsNotInstalled extends Error {
  constructor() {
    super("Las colecciones aún no están preparadas: falta aplicar la actualización 0115_studio_collections en la base de datos de la empresa.");
    this.name = "CollectionsNotInstalled";
  }
}

type Row = Record<string, any>;

async function exec(q: ReturnType<typeof sql>): Promise<unknown> {
  const d = await getDb();
  if (!d) throw new Error("Base de datos no disponible");
  try {
    return await d.execute(q);
  } catch (e) {
    const msg = String((e as { message?: string })?.message ?? "") + String((e as { cause?: { message?: string } })?.cause?.message ?? "");
    if (/studio_collection\w*['`" ]+.*doesn't exist|ER_NO_SUCH_TABLE.*studio_collection/i.test(msg) || /Table '[^']*studio_collection[^']*' doesn't exist/i.test(msg)) throw new CollectionsNotInstalled();
    throw e;
  }
}
const rows = async (q: ReturnType<typeof sql>): Promise<Row[]> => {
  const [r] = (await exec(q)) as [Row[]];
  return Array.isArray(r) ? r : [];
};
const write = async (q: ReturnType<typeof sql>): Promise<{ insertId: number; affected: number }> => {
  const [h] = (await exec(q)) as [{ insertId?: number; affectedRows?: number }];
  return { insertId: Number(h?.insertId ?? 0), affected: Number(h?.affectedRows ?? 0) };
};
const json = <T>(v: unknown, fb: T): T => {
  if (v == null) return fb;
  if (typeof v !== "string") return v as T;
  try { return JSON.parse(v) as T; } catch { return fb; }
};
const js = (v: unknown) => JSON.stringify(v ?? null);

function toField(r: Row): FieldDef {
  const f: FieldDef = { key: String(r.field_key), label: String(r.label), type: r.type as FieldType, required: !!Number(r.required) };
  const options = json<string[] | null>(r.options, null);
  if (options?.length) f.options = options;
  if (r.relation) f.relation = String(r.relation);
  if (r.role) f.role = r.role as FieldRole;
  if (r.help) f.help = String(r.help);
  return f;
}

function toCollection(r: Row, fields: Row[]): CollectionRow {
  return {
    id: Number(r.id), slug: String(r.slug), name: String(r.name), prefix: String(r.prefix), templateSlug: String(r.template_slug),
    categories: json<string[]>(r.categories, []), sort: String(r.sort_mode) as SortMode, schemaType: String(r.schema_type) as SchemaType,
    fields: fields.filter((f) => Number(f.collection_id) === Number(r.id)).map(toField), version: Number(r.version), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  };
}

function toEntry(r: Row): EntryRow {
  return {
    id: Number(r.id), collectionId: Number(r.collection_id), slug: String(r.slug), title: String(r.title), category: String(r.category ?? ""), sortOrder: Number(r.sort_order),
    data: json<EntryData>(r.data, {}), seoTitle: String(r.seo_title ?? ""), seoDescription: String(r.seo_description ?? ""), socialImage: String(r.social_image ?? ""), noindex: !!Number(r.noindex),
    status: String(r.status) as EntryStatus, published: json<PublishedSnapshot | null>(r.published, null), publishedAt: r.published_at == null ? null : Number(r.published_at),
    version: Number(r.version), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  };
}

async function loadCollections(where: ReturnType<typeof sql>): Promise<CollectionRow[]> {
  const cs = await rows(sql`SELECT * FROM studio_collections ${where} ORDER BY name ASC`);
  if (!cs.length) return [];
  const fs = await rows(sql`SELECT * FROM studio_collection_fields ORDER BY collection_id ASC, sort_order ASC, id ASC`);
  return cs.map((c) => toCollection(c, fs));
}

export class TenantDbCollectionStore implements CollectionStore {
  listCollections() { return loadCollections(sql``); }
  async getCollectionById(id: number) { return (await loadCollections(sql`WHERE id = ${id}`))[0] ?? null; }
  async getCollectionBySlug(slug: string) { return (await loadCollections(sql`WHERE slug = ${slug}`))[0] ?? null; }
  async getCollectionByPrefix(prefix: string) { return (await loadCollections(sql`WHERE prefix = ${prefix}`))[0] ?? null; }

  async insertCollection(c: Parameters<CollectionStore["insertCollection"]>[0], actor: number | null, now: number) {
    const { insertId } = await write(sql`INSERT INTO studio_collections (slug, name, prefix, template_slug, categories, sort_mode, schema_type, created_by, created_at, updated_at) VALUES (${c.slug}, ${c.name}, ${c.prefix}, ${c.templateSlug}, ${js(c.categories)}, ${c.sort}, ${c.schemaType}, ${actor}, ${now}, ${now})`);
    return insertId;
  }

  async updateCollection(id: number, p: Parameters<CollectionStore["updateCollection"]>[1], now: number) {
    const d = await getDb();
    if (!d) throw new Error("Base de datos no disponible");
    const sets = [sql`updated_at = ${now}`, sql`version = version + 1`];
    if (p.name !== undefined) sets.push(sql`name = ${p.name}`);
    if (p.prefix !== undefined) sets.push(sql`prefix = ${p.prefix}`);
    if (p.categories !== undefined) sets.push(sql`categories = ${js(p.categories)}`);
    if (p.sort !== undefined) sets.push(sql`sort_mode = ${p.sort}`);
    if (p.schemaType !== undefined) sets.push(sql`schema_type = ${p.schemaType}`);
    await write(sql`UPDATE studio_collections SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
  }

  async replaceFields(id: number, fields: FieldDef[], now: number) {
    await write(sql`DELETE FROM studio_collection_fields WHERE collection_id = ${id}`);
    for (const [i, f] of Array.from(fields.entries())) {
      await write(sql`INSERT INTO studio_collection_fields (collection_id, field_key, label, type, required, options, relation, role, help, sort_order) VALUES (${id}, ${f.key}, ${f.label}, ${f.type}, ${f.required ? 1 : 0}, ${f.options ? js(f.options) : null}, ${f.relation ?? null}, ${f.role ?? null}, ${f.help ?? null}, ${i})`);
    }
    await write(sql`UPDATE studio_collections SET updated_at = ${now}, version = version + 1 WHERE id = ${id}`);
  }

  async deleteCollection(id: number) {
    await write(sql`DELETE FROM studio_collection_entry_versions WHERE entry_id IN (SELECT id FROM studio_collection_entries WHERE collection_id = ${id})`);
    await write(sql`DELETE FROM studio_collection_entries WHERE collection_id = ${id}`);
    await write(sql`DELETE FROM studio_collection_fields WHERE collection_id = ${id}`);
    await write(sql`DELETE FROM studio_collections WHERE id = ${id}`);
  }

  async listEntries(collectionId: number, f: { status?: EntryStatus; category?: string; q?: string } = {}) {
    const conds = [sql`collection_id = ${collectionId}`];
    if (f.status) conds.push(sql`status = ${f.status}`);
    if (f.category) conds.push(sql`category = ${f.category}`);
    if (f.q) conds.push(sql`(title LIKE ${`%${f.q.replace(/[%_\\]/g, "\\$&")}%`} OR slug LIKE ${`%${f.q.replace(/[%_\\]/g, "\\$&")}%`})`);
    return (await rows(sql`SELECT * FROM studio_collection_entries WHERE ${sql.join(conds, sql` AND `)} ORDER BY sort_order ASC, id ASC`)).map(toEntry);
  }
  async countEntries(collectionId: number) {
    const [r] = await rows(sql`SELECT COUNT(*) AS n, COALESCE(SUM(status = 'published'), 0) AS p FROM studio_collection_entries WHERE collection_id = ${collectionId}`);
    return { entries: Number(r.n), published: Number(r.p) };
  }
  async publishedStamp(collectionId: number) {
    const [r] = await rows(sql`SELECT COUNT(*) AS n, COALESCE(MAX(updated_at), 0) AS m, COALESCE(SUM(version), 0) AS v FROM studio_collection_entries WHERE collection_id = ${collectionId} AND status = 'published'`);
    return `${Number(r.n)}.${Number(r.m)}.${Number(r.v)}`;
  }
  async listPublishedKeys(collectionId: number, dateKey: string | undefined): Promise<PublishedKey[]> {
    // Sin campo de fecha, una ruta que no existe: la columna sale vacía
    const path = `$.content.data.${dateKey ?? "sin_fecha"}`;
    const r = await rows(sql`SELECT id, sort_order, published_at, JSON_UNQUOTE(JSON_EXTRACT(published, '$.content.title')) AS title, IF(JSON_TYPE(JSON_EXTRACT(published, ${path})) = 'STRING', JSON_UNQUOTE(JSON_EXTRACT(published, ${path})), '') AS date_value FROM studio_collection_entries WHERE collection_id = ${collectionId} AND status = 'published' AND published IS NOT NULL ORDER BY sort_order ASC, id ASC`);
    return r.map((x) => ({ id: Number(x.id), title: String(x.title ?? ""), date: String(x.date_value ?? ""), sortOrder: Number(x.sort_order), publishedAt: x.published_at == null ? 0 : Number(x.published_at) }));
  }
  async getPublishedByIds(ids: number[]) {
    if (!ids.length) return [];
    const r = await rows(sql`SELECT id, published FROM studio_collection_entries WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) AND status = 'published'`);
    return r.flatMap((x) => {
      const published = json<PublishedSnapshot | null>(x.published, null);
      return published ? [{ id: Number(x.id), published }] : [];
    });
  }
  async getEntryById(id: number) { const r = await rows(sql`SELECT * FROM studio_collection_entries WHERE id = ${id}`); return r[0] ? toEntry(r[0]) : null; }
  async getEntryBySlug(collectionId: number, slug: string) { const r = await rows(sql`SELECT * FROM studio_collection_entries WHERE collection_id = ${collectionId} AND slug = ${slug}`); return r[0] ? toEntry(r[0]) : null; }

  async insertEntry(e: Parameters<CollectionStore["insertEntry"]>[0], actor: number | null, now: number) {
    try {
      const { insertId } = await write(sql`INSERT INTO studio_collection_entries (collection_id, slug, title, category, sort_order, data, seo_title, seo_description, social_image, noindex, status, created_by, created_at, updated_at) VALUES (${e.collectionId}, ${e.slug}, ${e.title}, ${e.category}, ${e.sortOrder}, ${js(e.data)}, ${e.seoTitle}, ${e.seoDescription}, ${e.socialImage}, ${e.noindex ? 1 : 0}, 'draft', ${actor}, ${now}, ${now})`);
      return insertId;
    } catch (err) {
      if (/ER_DUP_ENTRY|Duplicate entry/i.test(String((err as Error)?.message ?? "") + String((err as { cause?: Error })?.cause?.message ?? ""))) throw Object.assign(new Error("Ya hay una ficha con esa dirección en esta colección."), { name: "CollectionsError", code: "conflict" });
      throw err;
    }
  }

  async updateEntry(id: number, p: Parameters<CollectionStore["updateEntry"]>[1], expectedVersion: number | null, now: number) {
    const sets = [sql`updated_at = ${now}`, sql`version = version + 1`];
    if (p.slug !== undefined) sets.push(sql`slug = ${p.slug}`);
    if (p.title !== undefined) sets.push(sql`title = ${p.title}`);
    if (p.category !== undefined) sets.push(sql`category = ${p.category}`);
    if (p.sortOrder !== undefined) sets.push(sql`sort_order = ${p.sortOrder}`);
    if (p.data !== undefined) sets.push(sql`data = ${js(p.data)}`);
    if (p.seoTitle !== undefined) sets.push(sql`seo_title = ${p.seoTitle}`);
    if (p.seoDescription !== undefined) sets.push(sql`seo_description = ${p.seoDescription}`);
    if (p.socialImage !== undefined) sets.push(sql`social_image = ${p.socialImage}`);
    if (p.noindex !== undefined) sets.push(sql`noindex = ${p.noindex ? 1 : 0}`);
    if (p.status !== undefined) sets.push(sql`status = ${p.status}`);
    if (p.published !== undefined) sets.push(sql`published = ${p.published ? js(p.published) : null}`);
    if (p.publishedAt !== undefined) sets.push(sql`published_at = ${p.publishedAt}`);
    const where = expectedVersion != null ? sql`id = ${id} AND version = ${expectedVersion}` : sql`id = ${id}`;
    const r = await write(sql`UPDATE studio_collection_entries SET ${sql.join(sets, sql`, `)} WHERE ${where}`);
    return r.affected > 0;
  }

  async deleteEntry(id: number) {
    await write(sql`DELETE FROM studio_collection_entry_versions WHERE entry_id = ${id}`);
    await write(sql`DELETE FROM studio_collection_entries WHERE id = ${id}`);
  }

  async addVersion(v: VersionRow) {
    await write(sql`INSERT INTO studio_collection_entry_versions (entry_id, version, snapshot, author, created_at) VALUES (${v.entryId}, ${v.version}, ${js(v.snapshot)}, ${v.author}, ${v.createdAt}) ON DUPLICATE KEY UPDATE snapshot = VALUES(snapshot), author = VALUES(author), created_at = VALUES(created_at)`);
  }
  async listVersions(entryId: number) {
    return (await rows(sql`SELECT * FROM studio_collection_entry_versions WHERE entry_id = ${entryId} ORDER BY version DESC`)).map((r) => ({ entryId: Number(r.entry_id), version: Number(r.version), snapshot: json<PublishedSnapshot>(r.snapshot, null as never), author: r.author == null ? null : Number(r.author), createdAt: Number(r.created_at) }));
  }
  async pruneVersions(entryId: number, keep: number) {
    await write(sql`DELETE FROM studio_collection_entry_versions WHERE entry_id = ${entryId} AND version NOT IN (SELECT version FROM (SELECT version FROM studio_collection_entry_versions WHERE entry_id = ${entryId} ORDER BY version DESC LIMIT ${keep}) t)`);
  }
}
