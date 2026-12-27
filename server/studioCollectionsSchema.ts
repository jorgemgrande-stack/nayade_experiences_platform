/**
 * Esquema Drizzle de las colecciones de Studio (migración 0115). Documenta el modelo y sirve a consultas tipadas;
 * vive fuera de drizzle/schema.ts a propósito: las tablas las crea la migración SQL de la BD de cada empresa,
 * no drizzle-kit. El acceso real usa SQL parametrizado (studioCollectionsStore.ts).
 */
import { bigint, int, json, mysqlTable, tinyint, varchar } from "drizzle-orm/mysql-core";

export const studioCollections = mysqlTable("studio_collections", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 40 }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  prefix: varchar("prefix", { length: 40 }).notNull(),
  templateSlug: varchar("template_slug", { length: 64 }).notNull(),
  categories: json("categories").notNull(),
  sortMode: varchar("sort_mode", { length: 16 }).notNull().default("manual"),
  schemaType: varchar("schema_type", { length: 16 }).notNull().default("none"),
  version: int("version").notNull().default(1),
  createdBy: int("created_by"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

export const studioCollectionFields = mysqlTable("studio_collection_fields", {
  id: int("id").autoincrement().primaryKey(),
  collectionId: int("collection_id").notNull(),
  fieldKey: varchar("field_key", { length: 40 }).notNull(),
  label: varchar("label", { length: 80 }).notNull(),
  type: varchar("type", { length: 16 }).notNull(),
  required: tinyint("required").notNull().default(0),
  options: json("options"),
  relation: varchar("relation", { length: 40 }),
  role: varchar("role", { length: 16 }),
  help: varchar("help", { length: 200 }),
  sortOrder: int("sort_order").notNull().default(0),
});

export const studioCollectionEntries = mysqlTable("studio_collection_entries", {
  id: int("id").autoincrement().primaryKey(),
  collectionId: int("collection_id").notNull(),
  slug: varchar("slug", { length: 80 }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  category: varchar("category", { length: 80 }).notNull().default(""),
  sortOrder: int("sort_order").notNull().default(0),
  data: json("data").notNull(),
  seoTitle: varchar("seo_title", { length: 120 }).notNull().default(""),
  seoDescription: varchar("seo_description", { length: 300 }).notNull().default(""),
  socialImage: varchar("social_image", { length: 2000 }).notNull().default(""),
  noindex: tinyint("noindex").notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default("draft"),
  published: json("published"),
  publishedAt: bigint("published_at", { mode: "number" }),
  publishedBy: int("published_by"),
  version: int("version").notNull().default(1),
  createdBy: int("created_by"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

export const studioCollectionEntryVersions = mysqlTable("studio_collection_entry_versions", {
  id: int("id").autoincrement().primaryKey(),
  entryId: int("entry_id").notNull(),
  version: int("version").notNull(),
  snapshot: json("snapshot").notNull(),
  author: int("author"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});
