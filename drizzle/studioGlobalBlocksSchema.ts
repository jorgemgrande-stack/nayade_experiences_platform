/**
 * Elephant Studio CAP-20: tablas de los bloques globales (migración db/migrations/0116_studio_global_blocks.sql).
 * Viven en la base de datos de cada empresa. Este archivo NO está en `drizzle/schema.ts` (carril nuevo de migraciones, como los
 * módulos de Knowledge): solo da tipos a `server/studioGlobalBlocksSqlRepo.ts`.
 */
import { bigint, int, json, mysqlTable, varchar } from "drizzle-orm/mysql-core";

export const studioGlobalBlocks = mysqlTable(
  "studio_global_blocks",
  {
    id: int("id").autoincrement().primaryKey(),
    blockKey: varchar("block_key", { length: 64 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    description: varchar("description", { length: 300 }),
    category: varchar("category", { length: 24 }).notNull().default("other"),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    draftBlocks: json("draft_blocks").notNull(),
    publishedBlocks: json("published_blocks"),
    version: int("version").notNull().default(1),
    publishedVersion: int("published_version").notNull().default(0),
    createdBy: varchar("created_by", { length: 64 }),
    updatedBy: varchar("updated_by", { length: 64 }),
    publishedBy: varchar("published_by", { length: 64 }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    publishedAt: bigint("published_at", { mode: "number" }),
  },
);

export const studioGlobalBlockVersions = mysqlTable(
  "studio_global_block_versions",
  {
    id: int("id").autoincrement().primaryKey(),
    globalId: int("global_id").notNull(),
    versionNumber: int("version_number").notNull(),
    action: varchar("action", { length: 16 }).notNull().default("publish"),
    name: varchar("name", { length: 120 }).notNull(),
    blocks: json("blocks").notNull(),
    note: varchar("note", { length: 300 }),
    author: varchar("author", { length: 64 }),
    affected: json("affected").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
);

export type StudioGlobalBlockRow = typeof studioGlobalBlocks.$inferSelect;
export type StudioGlobalBlockVersionRow = typeof studioGlobalBlockVersions.$inferSelect;
