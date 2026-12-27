/**
 * Fuentes de Elephant Knowledge sobre el contenido PUBLICADO de Elephant Studio que no son páginas (esas las cubre `studio.ts`):
 *
 *  - «studio_collections»: fichas publicadas de las colecciones (`studio_collection_entries.published`). Solo lo publicado: el borrador
 *    (`data`) no se lee. Una ficha despublicada o en borrador no entra. Los campos de precio son referencias, nunca importes: se omiten.
 *  - «studio_catalog»: planes propios de la empresa publicados (`tenant_plans`, solo `status = 'published'`). Nombre, descripción y qué incluye.
 *    El IMPORTE no se copia (dato dinámico): el texto lo recuerda y se confirma con el equipo.
 *  - «studio_global»: bloques globales publicados (`studio_global_blocks.published_blocks`), nunca el borrador (`draft_blocks`).
 *
 * Todas nacen desactivadas, importadas, pendientes de revisión y sin clasificar (ver `sync.ts`). El contenido es dato no confiable:
 * se reduce a texto plano y no se interpreta como instrucción. Sin IA ni red. La BD es la de la empresa en curso (aislamiento).
 */
import { sql } from "drizzle-orm";
import type { KnowledgeStore } from "../store";
import { extractBlocks, htmlToText, stripControl, type WalkInput } from "./studioBlocks";
import { syncSource, type SourceDoc, type SyncMode, type SyncReport } from "./sync";

export const STUDIO_COLLECTIONS_SOURCE = "studio_collections";
export const STUDIO_CATALOG_SOURCE = "studio_catalog";
export const STUDIO_GLOBAL_SOURCE = "studio_global";

/** Columnas que los lectores reales pueden seleccionar. Nada de borradores, autores ni importes. */
export const STUDIO_CONTENT_ALLOWED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  studio_collections: ["id", "slug", "name", "categories"],
  studio_collection_fields: ["collection_id", "field_key", "label", "type", "sort_order"],
  studio_collection_entries: ["collection_id", "slug", "status", "published"],
  tenant_plans: ["id", "plan_key", "name", "description", "commercial_status", "plan_includes", "status", "sort_order"],
  studio_global_blocks: ["block_key", "name", "description", "status", "published_blocks"],
};

const PRICE_NOTE = "El importe no figura aquí: se consulta en el catálogo vigente y, si no se puede comprobar, hay que confirmarlo con el equipo.";

const clean = (s: unknown, max = 4000): string => (typeof s === "string" ? stripControl(htmlToText(s)).trim().slice(0, max) : typeof s === "number" && Number.isFinite(s) ? String(s) : "");

// ── Colecciones ─────────────────────────────────────────────────────────────
export interface CollectionField { key: string; label: string; type: string }
export interface CollectionDef { slug: string; name: string; fields: CollectionField[] }
export interface PublishedEntry { collectionSlug: string; slug: string; title: string; category: string; data: Record<string, unknown> }

export interface CollectionsReader {
  /** Solo fichas con status = published y snapshot publicado. */
  entries(): Promise<{ collections: CollectionDef[]; entries: PublishedEntry[] }>;
}

/** Texto legible de un valor de campo según su tipo. Precio, relación, imagen y galería no aportan texto documental. */
export function fieldText(f: CollectionField, v: unknown): string {
  if (v == null || v === "") return "";
  switch (f.type) {
    case "text": case "select": case "date": return clean(v, 500);
    case "rich": return clean(v, 6000);
    case "number": return typeof v === "number" ? String(v) : clean(v, 40);
    case "boolean": return v === true ? "Sí" : v === false ? "No" : "";
    case "features": return Array.isArray(v) ? v.map((x) => clean(x, 200)).filter(Boolean).map((x) => `- ${x}`).join("\n") : "";
    case "faq": return Array.isArray(v) ? v.map((x) => { const o = x as Record<string, unknown>; const q = clean(o?.q, 300); const a = clean(o?.a, 3000); return q && a ? `${q}\n${a}` : ""; }).filter(Boolean).join("\n\n") : "";
    case "link": { const o = v as Record<string, unknown>; const label = clean(o?.label, 120); return label; }
    default: return ""; // price (solo referencia), relation, image, gallery
  }
}

export function collectionEntryToDoc(def: CollectionDef, e: PublishedEntry): SourceDoc | null {
  const parts = def.fields.map((f) => { const t = fieldText(f, e.data[f.key]); return t ? `${f.label}: ${t}` : ""; }).filter(Boolean);
  const hasPrice = def.fields.some((f) => f.type === "price");
  const content = [...parts, hasPrice ? PRICE_NOTE : ""].filter(Boolean).join("\n\n");
  const title = clean(e.title, 200);
  if (!title || !parts.length) return null;
  return { sourceRef: `collection:${def.slug}:${e.slug}`, kind: "info", title, content, category: clean(e.category, 80) || def.name, dynamic: false };
}

export class MemoryCollectionsReader implements CollectionsReader {
  constructor(public data: { collections: CollectionDef[]; entries: PublishedEntry[] } = { collections: [], entries: [] }, public failWith: Error | null = null) {}
  async entries() { if (this.failWith) throw this.failWith; return this.data; }
}

type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const parseJson = (v: unknown): unknown => { if (typeof v !== "string") return v ?? null; try { return JSON.parse(v); } catch { return null; } };

async function tenantDb() {
  const { getTenantDatabase } = await import("../../_core/dbRegistry");
  const d = await getTenantDatabase();
  if (!d) throw new Error("Base de datos no disponible");
  return d;
}

export class TenantDbCollectionsReader implements CollectionsReader {
  async entries() {
    const d = await tenantDb();
    const cols = rowsOf(await d.execute(sql`SELECT id, slug, name FROM studio_collections ORDER BY id`));
    const fields = rowsOf(await d.execute(sql`SELECT collection_id, field_key, label, type FROM studio_collection_fields ORDER BY collection_id, sort_order, id`));
    const bySlugId = new Map<number, string>();
    const collections: CollectionDef[] = cols.map((c) => {
      bySlugId.set(Number(c.id), String(c.slug));
      return { slug: String(c.slug), name: String(c.name), fields: fields.filter((f) => Number(f.collection_id) === Number(c.id)).map((f) => ({ key: String(f.field_key), label: String(f.label), type: String(f.type) })) };
    });
    // Solo lo publicado: la columna `data` (borrador) no se selecciona jamás.
    const rows = rowsOf(await d.execute(sql`SELECT collection_id, slug, published FROM studio_collection_entries WHERE status = ${"published"} AND published IS NOT NULL ORDER BY collection_id, id`));
    const entries: PublishedEntry[] = [];
    for (const r of rows) {
      const snap = parseJson(r.published) as { slug?: string; content?: { title?: string; category?: string; data?: Record<string, unknown> } } | null;
      const cs = bySlugId.get(Number(r.collection_id));
      if (!snap?.content || !cs) continue;
      entries.push({ collectionSlug: cs, slug: String(snap.slug ?? r.slug), title: String(snap.content.title ?? ""), category: String(snap.content.category ?? ""), data: (snap.content.data ?? {}) as Record<string, unknown> });
    }
    return { collections, entries };
  }
}

export function syncStudioCollections(args: { store: KnowledgeStore; reader: CollectionsReader; mode: SyncMode; actor?: number | null }): Promise<SyncReport> {
  return syncSource({
    store: args.store, source: STUDIO_COLLECTIONS_SOURCE, mode: args.mode, actor: args.actor,
    read: async () => {
      const { collections, entries } = await args.reader.entries();
      const defs = new Map(collections.map((c) => [c.slug, c]));
      return entries.map((e) => { const def = defs.get(e.collectionSlug); return def ? collectionEntryToDoc(def, e) : null; }).filter((d): d is SourceDoc => d !== null);
    },
  });
}

// ── Catálogo propio (planes publicados) ─────────────────────────────────────
export interface OwnPlan { id: number; key: string; name: string; description: string | null; commercialStatus: string; includes: string[] }
export interface OwnCatalogReader { plans(): Promise<OwnPlan[]> }

const COMMERCIAL_LABEL: Record<string, string> = { available: "Disponible", coming_soon: "Próximamente", waitlist: "Lista de espera", paused: "No disponible por ahora" };

export function planToDoc(p: OwnPlan): SourceDoc | null {
  const name = clean(p.name, 200);
  if (!name) return null;
  const includes = p.includes.map((i) => clean(i, 200)).filter(Boolean);
  const content = [
    clean(p.description, 4000),
    COMMERCIAL_LABEL[p.commercialStatus] ? `Estado: ${COMMERCIAL_LABEL[p.commercialStatus]}` : "",
    includes.length ? `Incluye:\n${includes.map((i) => `- ${i}`).join("\n")}` : "",
    PRICE_NOTE,
  ].filter(Boolean).join("\n\n");
  return { sourceRef: `plan:${p.key}`, kind: "product", title: name, content, category: "Plan", conflictKey: `plan:${p.key}`, dynamic: false };
}

export class MemoryOwnCatalogReader implements OwnCatalogReader {
  constructor(public data: OwnPlan[] = [], public failWith: Error | null = null) {}
  async plans() { if (this.failWith) throw this.failWith; return this.data; }
}

export class TenantDbOwnCatalogReader implements OwnCatalogReader {
  async plans() {
    const d = await tenantDb();
    // Ninguna consulta toca `tenant_plan_prices`: los importes no se leen aquí.
    return rowsOf(await d.execute(sql`SELECT id, plan_key, name, description, commercial_status, plan_includes FROM tenant_plans WHERE status = ${"published"} ORDER BY sort_order, id`)).map((r) => {
      const inc = parseJson(r.plan_includes);
      return { id: Number(r.id), key: String(r.plan_key), name: String(r.name), description: r.description ?? null, commercialStatus: String(r.commercial_status ?? ""), includes: Array.isArray(inc) ? inc.filter((x): x is string => typeof x === "string") : [] };
    });
  }
}

export function syncStudioCatalog(args: { store: KnowledgeStore; reader: OwnCatalogReader; mode: SyncMode; actor?: number | null }): Promise<SyncReport> {
  return syncSource({
    store: args.store, source: STUDIO_CATALOG_SOURCE, mode: args.mode, actor: args.actor,
    read: async () => (await args.reader.plans()).map(planToDoc).filter((d): d is SourceDoc => d !== null),
  });
}

// ── Bloques globales publicados ─────────────────────────────────────────────
export interface PublishedGlobalBlock { key: string; name: string; description: string | null; blocks: WalkInput[] }
export interface GlobalBlocksReader { published(): Promise<PublishedGlobalBlock[]> }

export function globalBlockToDoc(g: PublishedGlobalBlock, now: number): SourceDoc | null {
  const ex = extractBlocks(g.blocks, now);
  const body = ex.lines.join("\n").trim();
  const name = clean(g.name, 200);
  if (!name || !body) return null;
  return { sourceRef: `global:${g.key}`, kind: "info", title: name, content: body, category: "Bloque global", dynamic: false };
}

export class MemoryGlobalBlocksReader implements GlobalBlocksReader {
  constructor(public data: PublishedGlobalBlock[] = [], public failWith: Error | null = null) {}
  async published() { if (this.failWith) throw this.failWith; return this.data; }
}

export class TenantDbGlobalBlocksReader implements GlobalBlocksReader {
  async published() {
    const d = await tenantDb();
    // Solo `published_blocks`: el borrador (`draft_blocks`) no se selecciona.
    return rowsOf(await d.execute(sql`SELECT block_key, name, description, published_blocks FROM studio_global_blocks WHERE status = ${"published"} AND published_blocks IS NOT NULL ORDER BY id`)).map((r) => {
      const b = parseJson(r.published_blocks);
      return { key: String(r.block_key), name: String(r.name ?? ""), description: r.description ?? null, blocks: Array.isArray(b) ? (b as WalkInput[]) : [] };
    });
  }
}

export function syncStudioGlobal(args: { store: KnowledgeStore; reader: GlobalBlocksReader; mode: SyncMode; actor?: number | null; now?: () => number }): Promise<SyncReport> {
  return syncSource({
    store: args.store, source: STUDIO_GLOBAL_SOURCE, mode: args.mode, actor: args.actor,
    read: async () => { const now = (args.now ?? Date.now)(); return (await args.reader.published()).map((g) => globalBlockToDoc(g, now)).filter((d): d is SourceDoc => d !== null); },
  });
}
