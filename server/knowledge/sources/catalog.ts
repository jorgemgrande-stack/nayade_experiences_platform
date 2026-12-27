/**
 * Fuente «catalog» de Elephant Knowledge: productos y servicios PUBLICADOS de la propia empresa (su BD de tenant).
 *
 *  - Copia solo información DOCUMENTAL: nombre, descripción, características, condiciones, servicios incluidos, destinatarios y enlace.
 *  - NO copia nada dinámico (precio, impuestos, descuentos, disponibilidad, stock, fechas, promociones, variantes): ni siquiera se
 *    lee de la BD. Esos datos se consultan en vivo mediante `server/knowledge/dynamic.ts`, enlazados por `conflictKey`
 *    («product:<tipo>:<id>»). El texto de cada entrada lo recuerda para que el asistente no improvise un precio.
 *  - «Público» = el criterio del sitemap y de la recepcionista: `isActive = 1 AND isPublished = 1` (en las tablas que no tienen
 *    publicación, solo activo, como en el sitemap).
 *  - El catálogo comercial de Big Elephant (server/catalog/**, planes de la plataforma) NO es proveedor de esta fuente.
 *
 * Las entradas nacen `imported` + `pending_review` + nivel NULL. Las ubicaciones son datos corporativos: viven en `company.ts`.
 */
import { sql } from "drizzle-orm";
import { productPath } from "../../../shared/storefront";
import type { KnowledgeStore } from "../store";
import { productRef, type ProductType } from "../dynamic";
import { syncSource, type SourceDoc, type SyncMode, type SyncReport } from "./sync";

export const CATALOG_SOURCE = "catalog";

/**
 * LISTA BLANCA de columnas que el lector real puede seleccionar, por tabla. Es la única puerta: tarifas internas, costes de compra,
 * márgenes, comisiones, proveedores o notas internas NO figuran aquí y por tanto jamás salen de la base de datos. Una prueba
 * (catalogWhitelist.test.ts) compara cada SELECT de este fichero con esta lista y con una lista negra de nombres peligrosos.
 */
export const CATALOG_ALLOWED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  experiences: ["id", "slug", "title", "shortDescription", "description", "duration", "minPersons", "maxPersons", "difficulty", "includes", "excludes", "requirements"],
  lego_packs: ["id", "slug", "title", "subtitle", "shortDescription", "description", "targetAudience", "category"],
  room_types: ["id", "slug", "name", "shortDescription", "description", "maxAdults", "maxChildren", "maxOccupancy", "surfaceM2", "amenities"],
  spa_treatments: ["id", "slug", "name", "shortDescription", "description", "benefits", "durationMinutes", "maxPersons"],
  restaurants: ["id", "slug", "name", "shortDesc", "longDesc", "cuisine", "menuUrl", "maxGroupSize", "cancellationHours", "cancellationPolicy"],
  categories: ["id", "slug", "name", "description"],
};

export interface CatalogRecord {
  type: ProductType | "category";
  id: number;
  slug: string | null;
  name: string;
  shortDescription: string | null;
  description: string | null;
  /** Características (comodidades, beneficios, dificultad, duración…) ya redactadas como texto. */
  features: string[];
  includes: string[];
  excludes: string[];
  /** Condiciones: requisitos, política de cancelación… */
  conditions: string[];
  audience: string | null;
  /** Enlace informativo (cocina, carta…). */
  extraUrl?: string | null;
}

/** Lector inyectable: SQL parametrizado en la BD del tenant en producción, memoria en pruebas. Devuelve solo lo publicado. */
export interface CatalogReader {
  list(): Promise<CatalogRecord[]>;
}

const PRICE_NOTE = "El precio, impuestos, descuentos, disponibilidad y variantes no figuran aquí: se consultan en vivo y, si no se pueden comprobar, hay que confirmarlos con el equipo.";

const list = (title: string, items: string[]) => (items.length ? `${title}:\n${items.map((i) => `- ${i}`).join("\n")}` : "");

const KIND: Record<CatalogRecord["type"], SourceDoc["kind"]> = { experience: "product", pack: "product", room_type: "product", spa: "service", restaurant: "service", category: "info" };
const CATEGORY_LABEL: Record<CatalogRecord["type"], string> = { experience: "Experiencia", pack: "Pack", room_type: "Alojamiento", spa: "Tratamiento de spa", restaurant: "Restaurante", category: "Categoría" };
const PATHS: Record<CatalogRecord["type"], ((slug: string) => string) | null> = {
  experience: (s) => productPath(s), pack: (s) => `/lego-packs/detalle/${s}`, room_type: (s) => `/hotel/${s}`, spa: (s) => `/spa/${s}`, restaurant: (s) => `/restaurantes/${s}`, category: null,
};

export function recordToDoc(r: CatalogRecord, opts: { siteBaseUrl?: string | null } = {}): SourceDoc {
  const dynamicType = r.type !== "category";
  const body = [
    r.shortDescription, r.description && r.description !== r.shortDescription ? r.description : null,
    r.audience ? `Dirigido a: ${r.audience}` : "", list("Características", r.features), list("Incluye", r.includes), list("No incluye", r.excludes), list("Condiciones", r.conditions),
    dynamicType ? PRICE_NOTE : "",
  ].filter((x) => x && String(x).trim()).join("\n\n");
  const path = r.slug && PATHS[r.type] ? PATHS[r.type]!(r.slug) : null;
  const base = (opts.siteBaseUrl ?? "").replace(/\/+$/, "");
  return {
    sourceRef: `${r.type}:${r.id}`,
    kind: KIND[r.type],
    title: r.name,
    content: body,
    category: CATEGORY_LABEL[r.type],
    url: r.extraUrl ?? (base && path ? `${base}${path}` : null),
    conflictKey: dynamicType ? productRef(r.type as ProductType, r.id) : `category:${r.id}`,
    // El texto no contiene ningún dato dinámico copiado.
    dynamic: false,
  };
}

// ── Lectores ────────────────────────────────────────────────────────────────
export class MemoryCatalogReader implements CatalogReader {
  constructor(public records: CatalogRecord[] = [], public failWith: Error | null = null) {}
  async list() { if (this.failWith) throw this.failWith; return this.records; }
}

type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const str = (v: unknown) => (v == null || String(v).trim() === "" ? null : String(v).trim());
const arr = (v: unknown): string[] => {
  let x = v;
  if (typeof x === "string") { try { x = JSON.parse(x); } catch { return []; } }
  return Array.isArray(x) ? x.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim()) : [];
};

/**
 * Lector real. NINGUNA consulta selecciona precio, descuento, impuesto, stock ni fechas: lo dinámico no se lee aquí.
 * Todo con parámetros de consulta fijos; la BD es la del tenant en curso (getTenantDatabase), por tanto aislada por empresa.
 */
export class TenantDbCatalogReader implements CatalogReader {
  async list(): Promise<CatalogRecord[]> {
    const { getTenantDatabase } = await import("../../_core/dbRegistry");
    const d = await getTenantDatabase();
    if (!d) throw new Error("Base de datos no disponible");
    const out: CatalogRecord[] = [];

    for (const r of rowsOf(await d.execute(sql`
      SELECT id, slug, title, shortDescription, description, duration, minPersons, maxPersons, difficulty, includes, excludes, requirements
        FROM experiences WHERE isActive = 1 AND isPublished = 1 AND slug NOT LIKE '%-copia-%' ORDER BY sortOrder, id`))) {
      const features = [r.duration ? `Duración: ${r.duration}` : "", r.minPersons || r.maxPersons ? `Personas: ${[r.minPersons && `desde ${r.minPersons}`, r.maxPersons && `hasta ${r.maxPersons}`].filter(Boolean).join(" ")}` : "", r.difficulty ? `Dificultad: ${r.difficulty}` : ""].filter(Boolean);
      out.push({ type: "experience", id: Number(r.id), slug: str(r.slug), name: String(r.title), shortDescription: str(r.shortDescription), description: str(r.description), features, includes: arr(r.includes), excludes: arr(r.excludes), conditions: str(r.requirements) ? [String(r.requirements).trim()] : [], audience: null });
    }
    for (const r of rowsOf(await d.execute(sql`
      SELECT id, slug, title, subtitle, shortDescription, description, targetAudience, category FROM lego_packs WHERE isActive = 1 AND isPublished = 1 ORDER BY sortOrder, id`))) {
      out.push({ type: "pack", id: Number(r.id), slug: str(r.slug), name: String(r.title), shortDescription: str(r.shortDescription) ?? str(r.subtitle), description: str(r.description), features: r.category ? [`Tipo de pack: ${r.category}`] : [], includes: [], excludes: [], conditions: [], audience: str(r.targetAudience) });
    }
    for (const r of rowsOf(await d.execute(sql`
      SELECT id, slug, name, shortDescription, description, maxAdults, maxChildren, maxOccupancy, surfaceM2, amenities FROM room_types WHERE isActive = 1 ORDER BY sortOrder, id`))) {
      const features = [r.maxOccupancy ? `Ocupación máxima: ${r.maxOccupancy}` : "", r.surfaceM2 ? `Superficie: ${r.surfaceM2} m²` : "", ...arr(r.amenities)].filter(Boolean);
      out.push({ type: "room_type", id: Number(r.id), slug: str(r.slug), name: String(r.name), shortDescription: str(r.shortDescription), description: str(r.description), features, includes: [], excludes: [], conditions: [], audience: null });
    }
    for (const r of rowsOf(await d.execute(sql`
      SELECT id, slug, name, shortDescription, description, benefits, durationMinutes, maxPersons FROM spa_treatments WHERE isActive = 1 ORDER BY sortOrder, id`))) {
      const features = [r.durationMinutes ? `Duración: ${r.durationMinutes} min` : "", r.maxPersons ? `Personas por sesión: hasta ${r.maxPersons}` : ""].filter(Boolean);
      out.push({ type: "spa", id: Number(r.id), slug: str(r.slug), name: String(r.name), shortDescription: str(r.shortDescription), description: str(r.description), features, includes: arr(r.benefits), excludes: [], conditions: [], audience: null });
    }
    for (const r of rowsOf(await d.execute(sql`
      SELECT id, slug, name, shortDesc, longDesc, cuisine, menuUrl, maxGroupSize, cancellationHours, cancellationPolicy FROM restaurants WHERE isActive = 1 ORDER BY sortOrder, id`))) {
      const features = [r.cuisine ? `Cocina: ${r.cuisine}` : "", r.maxGroupSize ? `Grupo máximo: ${r.maxGroupSize}` : ""].filter(Boolean);
      const conditions = [str(r.cancellationPolicy), r.cancellationHours ? `Cancelación: hasta ${r.cancellationHours} h antes` : null].filter((x): x is string => !!x);
      out.push({ type: "restaurant", id: Number(r.id), slug: str(r.slug), name: String(r.name), shortDescription: str(r.shortDesc), description: str(r.longDesc), features, includes: [], excludes: [], conditions, audience: null, extraUrl: /^https?:\/\//i.test(String(r.menuUrl ?? "")) ? String(r.menuUrl) : null });
    }
    for (const r of rowsOf(await d.execute(sql`SELECT id, slug, name, description FROM categories WHERE isActive = 1 ORDER BY sortOrder, id`))) {
      out.push({ type: "category", id: Number(r.id), slug: str(r.slug), name: String(r.name), shortDescription: null, description: str(r.description), features: [], includes: [], excludes: [], conditions: [], audience: null });
    }
    return out;
  }
}

export function syncCatalog(args: { store: KnowledgeStore; reader: CatalogReader; mode: SyncMode; siteBaseUrl?: string | null; actor?: number | null }): Promise<SyncReport> {
  return syncSource({
    store: args.store, source: CATALOG_SOURCE, mode: args.mode, actor: args.actor,
    read: async () => (await args.reader.list()).filter((r) => r.name.trim() !== "").map((r) => recordToDoc(r, { siteBaseUrl: args.siteBaseUrl })).filter((d) => d.content),
  });
}
