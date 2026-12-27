/**
 * Fuente de datos «catalogo-propio» (solo lectura): el catálogo comercial de LA PROPIA empresa.
 *  - `access: "own"`: no necesita concesión; el aislamiento lo da la empresa del contexto del servidor (`SourceContext.tenantId`, que sale
 *    de `_core/tenant.ts` o del host resuelto, NUNCA de un parámetro o cabecera del navegador). Una empresa solo lee sus datos.
 *  - Sin fallback: una empresa sin catálogo propio obtiene listas VACÍAS; jamás el catálogo de Big Elephant (`catalogo-planes`).
 *  - Mismos nombres de campo que `catalogo-planes` en `planes` y `tarifas`, para que `projectionFromRows` y el cliente no cambien.
 *  - Solo datos PUBLICADOS (`supportsDraft: false`): los borradores los gestiona el editor por `studioCatalog.*`, no esta fuente.
 *  - `productos`: adaptador de lectura sobre `experiences` y `packs` de la propia empresa (no hay tablas duplicadas).
 *  - Caché por empresa (clave = empresa del contexto) con vida corta; `invalidate(tenantId)` la vacía al guardar.
 */
import type { DataSource, SourceCollection, SourceContext, SourceItem, SourceQuery } from "./model";
import { tariffKey } from "./planPriceRef";
import { OWN_SOURCE_KEY, type OwnCommercialStatus, type OwnPriceKind } from "../../shared/studio/ownCatalog";

export { OWN_SOURCE_KEY };

export interface OwnPublishedPlan {
  key: string;
  name: string;
  commercialStatus: OwnCommercialStatus;
  limits: string[];
  includes: string[];
  prices: Array<{ kind: OwnPriceKind; amountCents: number; currency: string; taxIncluded: boolean; taxRateBp: number }>;
}
export interface OwnProductRow {
  key: string;
  kind: "experience" | "pack";
  name: string;
  slug: string;
  amountCents: number;
  currency: string;
  taxRateBp: number;
  offerMode: string;
}
export interface OwnCatalogSnapshot {
  /** Huella de lo publicado (cambia con cualquier alta, edición o retirada). */
  version: string;
  plans: OwnPublishedPlan[];
  products: OwnProductRow[];
}
/** Lector de los datos publicados de UNA empresa. La implementación real exige que `tenantId` sea la empresa del contexto. */
export interface OwnCatalogReader {
  load(tenantId: string): Promise<OwnCatalogSnapshot>;
}

const f = (key: string, label: string, type: "text" | "number" | "boolean" | "list" | "money" | "date", pub = true) => ({ key, label, type, public: pub });

export const OWN_CATALOG_COLLECTIONS: SourceCollection[] = [
  {
    key: "planes",
    label: "Planes propios",
    fields: [
      f("name", "Nombre", "text"), f("commercialStatus", "Estado comercial", "text"), f("tariffs", "Tarifas (identificadores)", "list"),
      f("limits", "Límites del plan", "list", false), f("includes", "Qué incluye", "list", false),
    ],
  },
  {
    key: "tarifas",
    label: "Tarifas de los planes propios",
    fields: [
      f("plan", "Plan", "text"), f("tariff", "Periodicidad", "text"), f("period", "Periodo", "text"), f("amountCents", "Importe (céntimos)", "number"),
      f("currency", "Moneda", "text"), f("taxTreatment", "IVA", "text"), f("taxRateBp", "Tipo de IVA (puntos básicos)", "number"),
      f("commercialStatus", "Estado comercial", "text"), f("catalogVersion", "Versión del catálogo", "text", false),
    ],
  },
  {
    key: "productos",
    label: "Productos de la tienda",
    fields: [
      f("name", "Nombre", "text"), f("kind", "Tipo", "text"), f("slug", "Dirección", "text"), f("amountCents", "Importe (céntimos)", "number"),
      f("currency", "Moneda", "text"), f("taxRateBp", "Tipo de IVA (puntos básicos)", "number"), f("offerMode", "Cómo se ofrece", "text"),
    ],
  },
];

export interface OwnCatalogSourceOptions { ttlMs?: number; now?: () => number }

export class OwnCatalogSource implements DataSource {
  readonly key = OWN_SOURCE_KEY;
  readonly label = "Catálogo propio de la empresa";
  readonly access = "own" as const;
  readonly supportsDraft = false;
  readonly collections = OWN_CATALOG_COLLECTIONS;
  /** Una entrada por empresa: la clave es SIEMPRE la empresa del contexto, nunca compartida. */
  private cache = new Map<string, { at: number; snap: OwnCatalogSnapshot }>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(private readonly reader: OwnCatalogReader, opts: OwnCatalogSourceOptions = {}) {
    this.ttlMs = opts.ttlMs ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  /** Vacía la caché de UNA empresa (se llama al guardar su catálogo). */
  invalidate(tenantId: string): void { this.cache.delete(tenantId); }
  invalidateAll(): void { this.cache.clear(); }

  private async snapshot(ctx: SourceContext): Promise<OwnCatalogSnapshot> {
    if (!ctx.tenantId) throw new Error("Sin empresa en el contexto");
    const hit = this.cache.get(ctx.tenantId);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.snap;
    const snap = await this.reader.load(ctx.tenantId);
    this.cache.set(ctx.tenantId, { at: this.now(), snap });
    return snap;
  }

  async version(ctx: SourceContext): Promise<string> { return (await this.snapshot(ctx)).version; }

  private async items(ctx: SourceContext, collection: string): Promise<SourceItem[]> {
    const s = await this.snapshot(ctx);
    if (collection === "planes") {
      return s.plans.map((p) => ({ key: p.key, name: p.name, commercialStatus: p.commercialStatus, tariffs: p.prices.map((x) => tariffKey(p.key, x.kind as never)), limits: p.limits, includes: p.includes }));
    }
    if (collection === "productos") return s.products.map((p) => ({ ...p }));
    return s.plans.flatMap((p) =>
      p.prices.map((x) => ({
        key: tariffKey(p.key, x.kind as never), plan: p.key, tariff: x.kind, period: x.kind === "monthly" ? "month" : x.kind === "yearly" ? "year" : "once",
        amountCents: x.amountCents, currency: x.currency, taxTreatment: x.taxIncluded ? "included" : "excluded", taxRateBp: x.taxRateBp,
        commercialStatus: p.commercialStatus, catalogVersion: s.version,
      })),
    );
  }

  async list(ctx: SourceContext, collection: string, query: SourceQuery): Promise<SourceItem[]> {
    let rows = await this.items(ctx, collection);
    if (query.keys?.length) rows = rows.filter((r) => query.keys!.includes(r.key));
    return rows.slice(0, query.limit ?? rows.length);
  }

  async get(ctx: SourceContext, collection: string, itemKey: string): Promise<SourceItem | null> {
    return (await this.items(ctx, collection)).find((r) => r.key === itemKey) ?? null;
  }
}
