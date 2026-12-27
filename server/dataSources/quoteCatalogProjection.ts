/**
 * CAP-09 — proyección PÚBLICA del catálogo publicado para el cotizador (solo lectura, función pura sobre el documento ya publicado).
 *
 * Misma política que la de planes (`planCatalogProjection`), más ancha: ítems, dependencias, paquetes y cuotas. No crea concesiones,
 * no toca el catálogo y no calcula nada: solo decide QUÉ campos públicos salen y descarta lo dudoso.
 *  - Solo documentos publicados (`preview: false`); una vista previa se rechaza entera.
 *  - Nunca salen productos internos (`catalog.internalOnly`), retirados de la venta (`catalog.legacy`), «no publicados» ni de familias
 *    de consumo. Lo que dependa de uno de ellos (paquete, «requiere», herencia) se descarta con él.
 *  - Una tarifa sale solo si es recurrente, no es borrador, tiene importe entero > 0, moneda admitida e IVA EXPLÍCITO y EXCLUIDO.
 *    Dos tarifas del mismo periodo, o mensual y anual con distinta moneda o IVA: ninguna (ambiguo). Sin tarifa válida: sin precio
 *    (el cotizador lo presenta «a presupuesto»); jamás un importe inventado.
 *  - No salen costes, márgenes, límites narrativos ni textos editoriales.
 */
import type { SiteDocument } from "../web/service";
import { parseQuoteCatalog, type QuoteCatalogView, type QuoteItemView } from "../../shared/studio/quoteCatalogView";
import { ProjectionError, SUPPORTED_CURRENCIES } from "./planCatalogProjection";

/** Familias que entran (las de consumo, `usage`, no se cotizan). */
const FAMILIES: ReadonlySet<string> = new Set(["core_plan", "extension", "industry_module", "service", "net_module", "net_bundle", "connect", "connect_bundle", "extra", "addon"]);
const STATUSES = new Set(["coming_soon", "in_preparation", "on_request", "available"]);
type Raw = Record<string, unknown> & { key: string; family: string; prices?: Array<Record<string, unknown>> };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function priceOf(p: Raw, kind: "monthly" | "yearly"): { cents: number; currency: string; rateBp: number; unit: string | null } | null | "ambiguous" {
  const found = (p.prices ?? []).filter((x) => x.kind === kind && x.draft !== true);
  if (found.length === 0) return null;
  if (found.length > 1) return "ambiguous";
  const x = found[0];
  const currency = typeof x.currency === "string" ? x.currency.toUpperCase() : "";
  const ok = typeof x.amountCents === "number" && Number.isInteger(x.amountCents) && x.amountCents > 0 && (SUPPORTED_CURRENCIES as readonly string[]).includes(currency) &&
    typeof x.taxRateBp === "number" && Number.isInteger(x.taxRateBp) && x.taxRateBp >= 0 && x.taxRateBp <= 10_000 && x.taxIncluded === false;
  return ok ? { cents: x.amountCents as number, currency, rateBp: x.taxRateBp as number, unit: typeof x.unit === "string" && x.unit ? x.unit : null } : "ambiguous";
}

export function projectQuoteCatalog(site: Pick<SiteDocument, "version" | "generatedAt" | "preview" | "catalog">): QuoteCatalogView {
  if (site.preview) throw new ProjectionError("preview_document", "La proyección solo se genera desde el catálogo PUBLICADO, no desde una vista previa.");
  if (!site.version || !Array.isArray(site.catalog?.products)) throw new ProjectionError("invalid_document", "Documento de catálogo no válido.");
  const rows: unknown[] = [];
  // Componentes retirados de la venta (`legacy`): ya no salen, ni como producto ni como componente de un paquete (el paquete que los sustituye se vende por su precio).
  const retired = new Set((site.catalog.products as unknown as Raw[]).filter((p) => rec(p.catalog).legacy).map((p) => p.key));
  for (const p of site.catalog.products as unknown as Raw[]) {
    const cat = rec(p.catalog);
    if (!FAMILIES.has(p.family) || cat.internalOnly === true || cat.legacy || !STATUSES.has(String(cat.commercialStatus ?? "on_request"))) continue;
    const mr = priceOf(p, "monthly"), yr = priceOf(p, "yearly");
    const m = mr === "ambiguous" ? null : mr, y = yr === "ambiguous" ? null : yr;
    const bad = mr === "ambiguous" || yr === "ambiguous" || (!!m && !!y && (m.currency !== y.currency || m.rateBp !== y.rateBp));
    const basis = bad ? null : (m ?? y);
    rows.push({
      key: p.key,
      name: typeof p.name === "string" ? p.name : p.key,
      family: p.family,
      commercialStatus: String(cat.commercialStatus ?? "on_request"),
      planned: (p.technicalStatus ?? "planned") === "planned",
      scope: cat.scope === "site" ? "site" : "company",
      unit: bad ? null : (m?.unit ?? y?.unit ?? null),
      monthlyCents: !bad && m ? m.cents : null,
      yearlyCents: !bad && y ? y.cents : null,
      currency: basis ? basis.currency : null,
      taxRateBp: basis ? basis.rateBp : null,
      requires: Array.isArray(p.dependencies) ? p.dependencies : [],
      bundleOf: Array.isArray(cat.bundleOf) ? (cat.bundleOf as unknown[]).filter((k) => !(typeof k === "string" && retired.has(k))) : [],
      compatibleWith: Array.isArray(p.compatibleWith) ? p.compatibleWith : [],
      inherits: typeof cat.inherits === "string" ? cat.inherits : null,
      quotas: Array.isArray(cat.quotas) ? (cat.quotas as unknown[]).map((q) => ({ metric: rec(q).metric, included: rec(q).included })) : [],
      addonFor: cat.addonFor ? { metric: rec(cat.addonFor).metric, step: rec(cat.addonFor).step, plans: Array.isArray(rec(cat.addonFor).plans) ? rec(cat.addonFor).plans : [] } : null,
    });
  }
  const parsed = parseQuoteCatalog({ version: site.version, items: rows });
  if (!parsed.ok) throw new ProjectionError("invalid_document", `Catálogo sin datos suficientes para cotizar: ${parsed.reason}`);
  return parsed.catalog;
}

export type QuoteRow = QuoteItemView & { catalogVersion: string };
