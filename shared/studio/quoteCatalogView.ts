/**
 * CAP-09 (cotizador) — vista PÚBLICA del catálogo para cotizar: forma, validación estricta y límites.
 *
 * Es la forma que sale de `GET /api/public/quote-catalog` y la única que entiende el motor (`quoteEngine.ts`). Aquí no hay
 * importes: llegan del catálogo central ya proyectado. Cualquier dato ausente, incompleto o raro NO se rellena: el producto
 * afectado se descarta (queda en `rejected`) y, si falta algo esencial, el catálogo entero se considera «no disponible».
 * Módulo puro, sin red, sin dependencias.
 */

export const QUOTE_SOURCE_KEY = "catalogo-cotizador";

export const QUOTE_FAMILIES = ["core_plan", "extension", "industry_module", "usage", "service", "net_module", "net_bundle", "connect", "connect_bundle", "extra", "addon"] as const;
export type QuoteFamily = (typeof QUOTE_FAMILIES)[number];
export const QUOTE_BUNDLE_FAMILIES: readonly QuoteFamily[] = ["net_bundle", "connect_bundle"];
/** Estados que la proyección pública puede llevar («no publicado» nunca sale). */
export type QuoteCommercialStatus = "coming_soon" | "in_preparation" | "on_request" | "available";
export const QUOTE_STATUSES: readonly QuoteCommercialStatus[] = ["coming_soon", "in_preparation", "on_request", "available"];
export type QuoteMetric = "users" | "sites" | "storage_gb" | "fiscal_entities";

export const QUOTE_LIMITS = {
  users: { min: 0, max: 100_000 },
  sites: { min: 1, max: 1_000 },
  storageGb: { min: 0, max: 100_000 },
  quantity: { min: 1, max: 1_000 },
} as const;

export const QUOTE_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

/** Un producto del catálogo, solo con campos públicos. Importes en céntimos enteros, SIN IVA. */
export interface QuoteItemView {
  key: string;
  name: string;
  family: QuoteFamily;
  commercialStatus: QuoteCommercialStatus;
  /** Estado técnico «planificado»: todavía no se puede entregar. */
  planned: boolean;
  /** Ámbito: por empresa o por sede. */
  scope: "company" | "site";
  /** Unidad de cobro de la tarifa recurrente («por integración»…); null = sin unidad. */
  unit: string | null;
  monthlyCents: number | null;
  yearlyCents: number | null;
  currency: string | null;
  /** Tipo de IVA en puntos básicos que trae el catálogo (el motor no codifica ninguno). */
  taxRateBp: number | null;
  requires: string[];
  bundleOf: string[];
  compatibleWith: string[];
  /** Planes: el plan del que hereda cuotas. */
  inherits: string | null;
  /** Planes: cuota incluida por métrica; `null` = por contrato. */
  quotas: Array<{ metric: QuoteMetric; included: number | null }>;
  /** Ampliaciones: métrica, tamaño del tramo y planes a los que aplica (vacío = todos). */
  addonFor: { metric: QuoteMetric; step: number; plans: string[] } | null;
}

export interface QuoteCatalogView {
  version: string;
  items: QuoteItemView[];
  /** Descartados al validar (clave y motivo). Nunca se cotizan. */
  rejected: Array<{ key: string; reason: string }>;
}

export type CatalogParse = { ok: true; catalog: QuoteCatalogView } | { ok: false; reason: string };

const METRICS: readonly QuoteMetric[] = ["users", "sites", "storage_gb", "fiscal_entities"];
const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isCents = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 100_000_000;
const keyList = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string" && QUOTE_KEY_RE.test(x)) ? Array.from(new Set(v as string[])) : null);

function parseItem(raw: unknown): { item: QuoteItemView } | { key: string; reason: string } {
  if (!isRec(raw) || typeof raw.key !== "string" || !QUOTE_KEY_RE.test(raw.key)) return { key: isRec(raw) && typeof raw.key === "string" ? raw.key.slice(0, 64) : "?", reason: "clave no válida" };
  const key = raw.key;
  const bad = (reason: string) => ({ key, reason });
  if (typeof raw.name !== "string" || !raw.name.trim()) return bad("sin nombre");
  if (!(QUOTE_FAMILIES as readonly string[]).includes(raw.family as string)) return bad("familia desconocida");
  if (!(QUOTE_STATUSES as readonly unknown[]).includes(raw.commercialStatus)) return bad("estado comercial no válido");
  if (typeof raw.planned !== "boolean") return bad("estado técnico ausente");
  if (raw.scope !== "company" && raw.scope !== "site") return bad("ámbito no válido");
  if (raw.unit !== null && raw.unit !== undefined && typeof raw.unit !== "string") return bad("unidad no válida");
  const monthly = raw.monthlyCents ?? null, yearly = raw.yearlyCents ?? null;
  if ((monthly !== null && !isCents(monthly)) || (yearly !== null && !isCents(yearly))) return bad("importe no válido");
  const hasPrice = monthly !== null || yearly !== null;
  const currency = raw.currency ?? null, tax = raw.taxRateBp ?? null;
  if (hasPrice && (typeof currency !== "string" || !CURRENCY_RE.test(currency) || typeof tax !== "number" || !Number.isInteger(tax) || tax < 0 || tax > 10_000)) return bad("moneda o IVA no explícitos");
  const requires = keyList(raw.requires ?? []), bundleOf = keyList(raw.bundleOf ?? []), compat = keyList(raw.compatibleWith ?? []);
  if (!requires || !bundleOf || !compat) return bad("referencias no válidas");
  const inherits = raw.inherits ?? null;
  if (inherits !== null && (typeof inherits !== "string" || !QUOTE_KEY_RE.test(inherits))) return bad("herencia no válida");
  if (!Array.isArray(raw.quotas ?? [])) return bad("cuotas no válidas");
  const quotas: QuoteItemView["quotas"] = [];
  for (const q of (raw.quotas ?? []) as unknown[]) {
    if (!isRec(q) || !METRICS.includes(q.metric as QuoteMetric) || !(q.included === null || (typeof q.included === "number" && Number.isInteger(q.included) && q.included >= 0))) return bad("cuota no válida");
    quotas.push({ metric: q.metric as QuoteMetric, included: q.included as number | null });
  }
  let addonFor: QuoteItemView["addonFor"] = null;
  if (raw.addonFor !== null && raw.addonFor !== undefined) {
    const a = raw.addonFor;
    const plans = isRec(a) ? keyList(a.plans ?? []) : null;
    if (!isRec(a) || !METRICS.includes(a.metric as QuoteMetric) || typeof a.step !== "number" || !Number.isInteger(a.step) || a.step < 1 || !plans) return bad("ampliación no válida");
    addonFor = { metric: a.metric as QuoteMetric, step: a.step, plans };
  }
  return {
    item: {
      key, name: raw.name.trim(), family: raw.family as QuoteFamily, commercialStatus: raw.commercialStatus as QuoteCommercialStatus, planned: raw.planned, scope: raw.scope,
      unit: typeof raw.unit === "string" && raw.unit ? raw.unit : null, monthlyCents: monthly as number | null, yearlyCents: yearly as number | null,
      currency: hasPrice ? (currency as string) : null, taxRateBp: hasPrice ? (tax as number) : null, requires, bundleOf, compatibleWith: compat, inherits, quotas, addonFor,
    },
  };
}

/**
 * Valida una proyección recibida (de la ruta, de una caché, de cualquier sitio). No lanza nunca. Un producto no válido se descarta,
 * y con él todo lo que lo referencia (paquete con componentes inexistentes, «requiere» de algo ausente, plan que hereda de nada):
 * una referencia rota nunca se interpreta. Sin versión, sin productos o sin ningún plan: catálogo no disponible.
 */
export function parseQuoteCatalog(raw: unknown): CatalogParse {
  if (!isRec(raw)) return { ok: false, reason: "forma no válida" };
  if (typeof raw.version !== "string" || !raw.version.trim()) return { ok: false, reason: "sin versión del catálogo" };
  if (!Array.isArray(raw.items) || raw.items.length === 0 || raw.items.length > 500) return { ok: false, reason: "sin productos" };
  const rejected: QuoteCatalogView["rejected"] = [];
  const byKey = new Map<string, QuoteItemView>();
  const dups = new Set<string>();
  for (const r of raw.items) {
    const p = parseItem(r);
    if ("item" in p) {
      if (byKey.has(p.item.key)) dups.add(p.item.key);
      else byKey.set(p.item.key, p.item);
    } else rejected.push(p);
  }
  for (const k of Array.from(dups)) { byKey.delete(k); rejected.push({ key: k, reason: "clave repetida" }); }
  // Referencias rotas: hasta punto fijo (quitar uno puede romper a otro)
  for (let changed = true; changed; ) {
    changed = false;
    for (const it of Array.from(byKey.values())) {
      const refs = [...it.requires, ...it.bundleOf, ...(it.inherits ? [it.inherits] : [])];
      const missing = refs.find((k) => !byKey.has(k));
      if (missing) { byKey.delete(it.key); rejected.push({ key: it.key, reason: `referencia a «${missing}» inexistente` }); changed = true; }
    }
  }
  const items = Array.from(byKey.values());
  if (!items.some((i) => i.family === "core_plan")) return { ok: false, reason: "sin planes válidos" };
  return { ok: true, catalog: { version: raw.version, items, rejected } };
}
