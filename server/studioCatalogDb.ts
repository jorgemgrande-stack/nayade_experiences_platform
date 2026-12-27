/**
 * Catálogo propio de la empresa: almacén SQL (tablas `tenant_plans` y `tenant_plan_prices`, migración 0114) y lector de lo publicado
 * para la fuente `catalogo-propio`. Todo va a la base de datos de la empresa EN CURSO (`getTenantDatabase()` sin argumento: la empresa
 * sale del contexto del servidor); nunca se acepta una empresa de fuera. SQL parametrizado; los nombres de columna son fijos.
 * Sin las tablas (migración sin aplicar) → `CatalogNotInstalled` en el editor y catálogo VACÍO en la fuente (nunca otro catálogo).
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "./_core/dbRegistry";
import { peekTenantContext } from "./_core/tenant";
import { isMissingTable } from "./knowledge/store";
import { DuplicatePlanKey, OwnCatalogService, type OwnCatalogStore } from "./studioCatalog";
import { OwnCatalogSource, type OwnCatalogReader, type OwnCatalogSnapshot, type OwnProductRow, type OwnPublishedPlan } from "./dataSources/ownCatalogSource";
import {
  OWN_COMMERCIAL_STATUSES, OWN_PRICE_KINDS, type OwnCommercialStatus, type OwnPlan, type OwnPlanStatus, type OwnPrice, type OwnPriceKind, type OwnPriceStatus, type PlanFields, type PriceFields,
} from "../shared/studio/ownCatalog";

type Row = Record<string, any>;
type Db = NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];

export class CatalogNotInstalled extends Error {
  constructor() { super("El catálogo propio aún no está preparado: falta aplicar la actualización 0114_tenant_catalog en la base de datos de la empresa."); this.name = "CatalogNotInstalled"; }
}

const list = (v: unknown): string[] => {
  let a: unknown = v;
  if (typeof v === "string") { try { a = JSON.parse(v); } catch { a = []; } }
  return Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : [];
};
const num = (v: unknown): number | null => (v == null ? null : Number(v));

export const toPlan = (r: Row): OwnPlan => ({
  id: Number(r.id), key: String(r.plan_key), name: String(r.name ?? ""), description: String(r.description ?? ""),
  commercialStatus: ((OWN_COMMERCIAL_STATUSES as readonly string[]).includes(r.commercial_status) ? r.commercial_status : "retired") as OwnCommercialStatus,
  sortOrder: Number(r.sort_order ?? 0), includes: list(r.plan_includes), limits: list(r.plan_limits),
  status: (r.status === "published" ? "published" : "draft") as OwnPlanStatus, version: Number(r.version ?? 1), updatedAt: Number(r.updated_at ?? 0), publishedAt: num(r.published_at),
});
export const toPrice = (r: Row): OwnPrice => ({
  id: Number(r.id), planId: Number(r.plan_id), planKey: String(r.plan_key ?? ""),
  kind: ((OWN_PRICE_KINDS as readonly string[]).includes(r.kind) ? r.kind : "monthly") as OwnPriceKind,
  amountCents: Number(r.amount_cents), currency: String(r.currency ?? "EUR"), taxIncluded: Number(r.tax_included) === 1, taxRateBp: Number(r.tax_rate_bp ?? 0),
  status: (["draft", "published", "retired"].includes(r.status) ? r.status : "retired") as OwnPriceStatus, sortOrder: Number(r.sort_order ?? 0),
  createdAt: Number(r.created_at ?? 0), publishedAt: num(r.published_at), retiredAt: num(r.retired_at),
});

const isDuplicate = (e: unknown) => /ER_DUP_ENTRY|Duplicate entry/i.test(String((e as any)?.code ?? "") + String((e as any)?.message ?? "") + String((e as any)?.cause?.message ?? "") + String((e as any)?.cause?.code ?? ""));

async function withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  try { return await fn(db); } catch (e) { if (isMissingTable(e)) throw new CatalogNotInstalled(); throw e; }
}

const PRICE_SELECT = sql`SELECT p.*, pl.plan_key AS plan_key FROM tenant_plan_prices p JOIN tenant_plans pl ON pl.id = p.plan_id`;

export class TenantDbCatalogStore implements OwnCatalogStore {
  listPlans() { return withDb(async (db) => rowsOf(await db.execute(sql`SELECT * FROM tenant_plans ORDER BY sort_order, id`)).map(toPlan)); }
  listPrices() { return withDb(async (db) => rowsOf(await db.execute(sql`${PRICE_SELECT} ORDER BY p.plan_id, p.sort_order, p.id`)).map(toPrice)); }
  getPlan(id: number) { return withDb(async (db) => { const r = rowsOf(await db.execute(sql`SELECT * FROM tenant_plans WHERE id = ${id}`))[0]; return r ? toPlan(r) : null; }); }
  getPrice(id: number) { return withDb(async (db) => { const r = rowsOf(await db.execute(sql`${PRICE_SELECT} WHERE p.id = ${id}`))[0]; return r ? toPrice(r) : null; }); }

  insertPlan(p: PlanFields & { key: string; createdBy: number | null; now: number }) {
    return withDb(async (db) => {
      let res: any;
      try {
        res = await db.execute(sql`INSERT INTO tenant_plans (plan_key, name, description, commercial_status, sort_order, plan_includes, plan_limits, status, version, created_by, created_at, updated_at)
          VALUES (${p.key}, ${p.name}, ${p.description || null}, ${p.commercialStatus}, ${p.sortOrder}, ${JSON.stringify(p.includes)}, ${JSON.stringify(p.limits)}, 'draft', 1, ${p.createdBy}, ${p.now}, ${p.now})`);
      } catch (e) { if (isDuplicate(e)) throw new DuplicatePlanKey(); throw e; }
      return toPlan(rowsOf(await db.execute(sql`SELECT * FROM tenant_plans WHERE id = ${Number(res[0]?.insertId)}`))[0]);
    });
  }

  updatePlan(id: number, expectedVersion: number, p: PlanFields, now: number) {
    return withDb(async (db) => {
      const res: any = await db.execute(sql`UPDATE tenant_plans SET name = ${p.name}, description = ${p.description || null}, commercial_status = ${p.commercialStatus}, sort_order = ${p.sortOrder},
        plan_includes = ${JSON.stringify(p.includes)}, plan_limits = ${JSON.stringify(p.limits)}, version = version + 1, updated_at = ${now} WHERE id = ${id} AND version = ${expectedVersion}`);
      if (!Number(res[0]?.affectedRows)) return null;
      return toPlan(rowsOf(await db.execute(sql`SELECT * FROM tenant_plans WHERE id = ${id}`))[0]);
    });
  }

  setPlanStatus(id: number, status: "draft" | "published", now: number) {
    return withDb(async (db) => {
      await db.execute(sql`UPDATE tenant_plans SET status = ${status}, version = version + 1, updated_at = ${now}, published_at = CASE WHEN ${status} = 'published' THEN COALESCE(published_at, ${now}) ELSE published_at END WHERE id = ${id}`);
      const r = rowsOf(await db.execute(sql`SELECT * FROM tenant_plans WHERE id = ${id}`))[0];
      return r ? toPlan(r) : null;
    });
  }

  deletePlan(id: number) { return withDb(async (db) => { await db.execute(sql`DELETE FROM tenant_plans WHERE id = ${id} AND status = 'draft' AND published_at IS NULL`); }); }

  insertPrice(p: PriceFields & { planId: number; createdBy: number | null; now: number }) {
    return withDb(async (db) => {
      const res: any = await db.execute(sql`INSERT INTO tenant_plan_prices (plan_id, kind, amount_cents, currency, tax_included, tax_rate_bp, status, sort_order, created_by, created_at)
        VALUES (${p.planId}, ${p.kind}, ${p.amountCents}, ${p.currency}, ${p.taxIncluded ? 1 : 0}, ${p.taxRateBp}, 'draft', 0, ${p.createdBy}, ${p.now})`);
      return toPrice(rowsOf(await db.execute(sql`${PRICE_SELECT} WHERE p.id = ${Number(res[0]?.insertId)}`))[0]);
    });
  }

  updateDraftPrice(id: number, p: PriceFields) {
    return withDb(async (db) => {
      // Solo borradores: el importe de una tarifa publicada o retirada es inmutable (la condición va en el propio UPDATE)
      const res: any = await db.execute(sql`UPDATE tenant_plan_prices SET kind = ${p.kind}, amount_cents = ${p.amountCents}, currency = ${p.currency}, tax_included = ${p.taxIncluded ? 1 : 0}, tax_rate_bp = ${p.taxRateBp} WHERE id = ${id} AND status = 'draft'`);
      if (!Number(res[0]?.affectedRows)) return null;
      return toPrice(rowsOf(await db.execute(sql`${PRICE_SELECT} WHERE p.id = ${id}`))[0]);
    });
  }

  deleteDraftPrice(id: number) { return withDb(async (db) => { await db.execute(sql`DELETE FROM tenant_plan_prices WHERE id = ${id} AND status = 'draft'`); }); }

  publishPrice(id: number, now: number) {
    return withDb(async (db) => {
      await db.transaction(async (tx) => {
        const cur = rowsOf(await tx.execute(sql`SELECT plan_id, kind, status FROM tenant_plan_prices WHERE id = ${id} FOR UPDATE`))[0];
        if (!cur || cur.status !== "draft") return;
        await tx.execute(sql`UPDATE tenant_plan_prices SET status = 'retired', retired_at = ${now} WHERE plan_id = ${cur.plan_id} AND kind = ${cur.kind} AND status = 'published'`);
        await tx.execute(sql`UPDATE tenant_plan_prices SET status = 'published', published_at = ${now} WHERE id = ${id} AND status = 'draft'`);
      });
      const r = rowsOf(await db.execute(sql`${PRICE_SELECT} WHERE p.id = ${id}`))[0];
      return r ? toPrice(r) : null;
    });
  }

  retirePrice(id: number, now: number) {
    return withDb(async (db) => {
      await db.execute(sql`UPDATE tenant_plan_prices SET status = 'retired', retired_at = ${now} WHERE id = ${id} AND status = 'published'`);
      const r = rowsOf(await db.execute(sql`${PRICE_SELECT} WHERE p.id = ${id}`))[0];
      return r ? toPrice(r) : null;
    });
  }
}

/** Importe «decimal» de la tienda (p. ej. «29.50») en céntimos enteros; null si no es válido. */
const centsOf = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};
const bpOf = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0; };

/**
 * Lector real de lo PUBLICADO de la empresa en curso. Exige que la empresa pedida sea la del contexto del servidor: si no coincide
 * (o falta el contexto en modo multi) se rechaza. Sin las tablas del catálogo → planes vacíos (sin fallback a otro catálogo).
 */
export class TenantDbCatalogReader implements OwnCatalogReader {
  async load(tenantId: string): Promise<OwnCatalogSnapshot> {
    const ctx = peekTenantContext();
    if (ctx && ctx.tenantId !== tenantId) throw new Error("La empresa pedida no es la del contexto del servidor");
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    let plans: OwnPublishedPlan[] = [];
    let stamp = "0:0";
    try {
      const planRows = rowsOf(await db.execute(sql`SELECT * FROM tenant_plans WHERE status = 'published' ORDER BY sort_order, id`)).map(toPlan);
      const priceRows = rowsOf(await db.execute(sql`${PRICE_SELECT} WHERE p.status = 'published' AND pl.status = 'published' ORDER BY p.plan_id, p.id`)).map(toPrice);
      plans = planRows.map((p) => ({
        key: p.key, name: p.name, commercialStatus: p.commercialStatus, limits: p.limits, includes: p.includes,
        prices: priceRows.filter((x) => x.planId === p.id).map((x) => ({ kind: x.kind, amountCents: x.amountCents, currency: x.currency, taxIncluded: x.taxIncluded, taxRateBp: x.taxRateBp })),
      }));
      stamp = `${Math.max(0, ...planRows.map((p) => p.updatedAt), ...priceRows.map((x) => x.publishedAt ?? 0))}:${planRows.length}.${priceRows.length}`;
    } catch (e) { if (!isMissingTable(e)) throw e; }
    const products: OwnProductRow[] = [];
    try {
      const ex = rowsOf(await db.execute(sql`SELECT id, slug, title, basePrice, currency, taxRate, offer_mode FROM experiences WHERE isPublished = 1 AND isActive = 1 ORDER BY sortOrder, id LIMIT 500`));
      for (const r of ex) { const c = centsOf(r.basePrice); if (c != null) products.push({ key: `experience-${r.id}`, kind: "experience", name: String(r.title), slug: String(r.slug), amountCents: c, currency: String(r.currency ?? "EUR"), taxRateBp: bpOf(r.taxRate), offerMode: String(r.offer_mode ?? "fixed") }); }
      const pk = rowsOf(await db.execute(sql`SELECT id, slug, title, basePrice, taxRate FROM packs WHERE isActive = 1 ORDER BY sortOrder, id LIMIT 500`));
      for (const r of pk) { const c = centsOf(r.basePrice); if (c != null) products.push({ key: `pack-${r.id}`, kind: "pack", name: String(r.title), slug: String(r.slug), amountCents: c, currency: "EUR", taxRateBp: bpOf(r.taxRate), offerMode: "fixed" }); }
    } catch (e) { if (!isMissingTable(e)) throw e; }
    return { version: `${stamp}:${products.length}`, plans, products };
  }
}

// --- Instancias del proceso (la caché de la fuente se clava por empresa; el servicio es sin estado) ---------------------------------
let source: OwnCatalogSource | null = null;
export function getOwnCatalogSource(): OwnCatalogSource {
  return (source ??= new OwnCatalogSource(new TenantDbCatalogReader()));
}
/** Vacía la caché de la empresa del contexto actual. */
export function invalidateOwnCatalog(tenantId?: string): void {
  const id = tenantId ?? peekTenantContext()?.tenantId;
  if (id) getOwnCatalogSource().invalidate(id); else getOwnCatalogSource().invalidateAll();
}
/** Servicio sobre la base de la empresa en curso; al guardar vacía SOLO la caché de esa empresa. */
export function ownCatalogService(): OwnCatalogService {
  const tenantId = peekTenantContext()?.tenantId;
  return new OwnCatalogService(new TenantDbCatalogStore(), Date.now, () => invalidateOwnCatalog(tenantId));
}
