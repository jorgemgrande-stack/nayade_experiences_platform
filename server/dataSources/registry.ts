/**
 * Registro de fuentes de datos y acceso con concesiones (D0). Toda lectura pasa por `read`/`readOne`:
 * decide el acceso, recorta los campos, aplica el máximo y deja constancia de la consulta.
 */
import { decideAccess, projectItem, visibleFields, type AccessDecision, type DataSource, type SourceCollection, type SourceContext, type SourceItem, type SourceQuery } from "./model";
import type { DataGrantReader } from "./store";

export interface AccessAudit {
  tenantId: string;
  sourceKey: string;
  collection: string;
  allowed: boolean;
  reason?: string;
  items: number;
  draft: boolean;
  grantId: number | null;
  at: number;
}

export class DataAccessError extends Error {
  constructor(public readonly reason: Exclude<AccessDecision, { allowed: true }>["reason"]) {
    super(`Acceso a la fuente denegado: ${reason}`);
  }
}

export class DataSourceRegistry {
  private sources = new Map<string, DataSource>();
  constructor(
    private readonly grants: DataGrantReader,
    private readonly audit: (a: AccessAudit) => void = () => {},
    private readonly now: () => number = Date.now,
  ) {}

  register(source: DataSource): this {
    if (this.sources.has(source.key)) throw new Error(`Fuente duplicada: ${source.key}`);
    this.sources.set(source.key, source);
    return this;
  }

  /** Lo que el inspector ofrece a esa empresa: solo fuentes propias y las concedidas. Nunca el resto. */
  async describeFor(tenantId: string): Promise<Array<{ key: string; label: string; supportsDraft: boolean; collections: SourceCollection[] }>> {
    const grants = await this.grants.listForGrantee("tenant", tenantId);
    const out = [];
    for (const s of Array.from(this.sources.values())) {
      const collections = s.collections.filter((c) => decideAccess(s, c.key, tenantId, grants, this.now()).allowed);
      if (collections.length) out.push({ key: s.key, label: s.label, supportsDraft: s.supportsDraft, collections });
    }
    return out;
  }

  private async access(ctx: SourceContext, sourceKey: string, collection: string) {
    const source = this.sources.get(sourceKey);
    const grants = source && source.access === "granted" ? await this.grants.listForGrantee("tenant", ctx.tenantId) : [];
    const decision = decideAccess(source, collection, ctx.tenantId, grants, this.now(), ctx.draft);
    return { source, decision };
  }

  async read(ctx: SourceContext, sourceKey: string, collection: string, query: SourceQuery = {}): Promise<SourceItem[]> {
    const { source, decision } = await this.access(ctx, sourceKey, collection);
    const base = { tenantId: ctx.tenantId, sourceKey, collection, draft: ctx.draft, at: this.now() };
    if (!decision.allowed || !source) {
      this.audit({ ...base, allowed: false, reason: decision.allowed ? "unknown_source" : decision.reason, items: 0, grantId: null });
      throw new DataAccessError(decision.allowed ? "unknown_source" : decision.reason);
    }
    const col = source.collections.find((c) => c.key === collection)!;
    const cap = decision.limits.maxItems;
    const limit = Math.min(query.limit ?? cap ?? 100, cap ?? 100, 500);
    const rows = await source.list(ctx, collection, { ...query, limit });
    const fields = visibleFields(col, decision.limits);
    const items = rows.slice(0, limit).map((r) => projectItem(r, fields));
    this.audit({ ...base, allowed: true, items: items.length, grantId: decision.grantId });
    return items;
  }

  async readOne(ctx: SourceContext, sourceKey: string, collection: string, itemKey: string): Promise<SourceItem | null> {
    const { source, decision } = await this.access(ctx, sourceKey, collection);
    const base = { tenantId: ctx.tenantId, sourceKey, collection, draft: ctx.draft, at: this.now() };
    if (!decision.allowed || !source) {
      this.audit({ ...base, allowed: false, reason: decision.allowed ? "unknown_source" : decision.reason, items: 0, grantId: null });
      throw new DataAccessError(decision.allowed ? "unknown_source" : decision.reason);
    }
    const col = source.collections.find((c) => c.key === collection)!;
    const row = await source.get(ctx, collection, itemKey);
    this.audit({ ...base, allowed: true, items: row ? 1 : 0, grantId: decision.grantId });
    return row ? projectItem(row, visibleFields(col, decision.limits)) : null;
  }
}
