/**
 * Cotizador sobre el catálogo PROPIO de la empresa: proyección PURA de las filas de `catalogo-propio` (planes, tarifas y productos de
 * la tienda de ESA empresa) a la vista que entiende el motor (`QuoteCatalogView`). No lee ninguna base de datos ni el catálogo central:
 * recibe las filas que la fuente ya leyó con el contexto de la empresa, así que no existe ruta alguna hacia datos de otra empresa.
 *
 *  - Plan → rol «plan» (`core_plan`) con tarifa mensual y anual publicadas. La tarifa de pago único de un plan no se cotiza como plan.
 *  - Producto de la tienda → producto de pago único (`onceCents`) de la familia propia «experience» o «pack».
 *  - Una tarifa mensual y una anual con distinta moneda, IVA o tratamiento del IVA son ambiguas: el plan sale sin precio (a presupuesto).
 *  - El catálogo propio no define cuotas ni métricas: `config.metrics` queda vacío (el cotizador no pide usuarios, sedes ni almacenamiento).
 *  - Bases mixtas (p. ej. planes sin IVA y productos con IVA incluido): la línea con otra base queda «a presupuesto», nunca se mezcla.
 */
import { parseQuoteCatalog, type QuoteCatalogView } from "../../shared/studio/quoteCatalogView";
import { QUOTE_KEY_RE } from "../../shared/studio/quoteCatalogView";

type Row = Record<string, unknown>;
export interface OwnQuoteRows { version: string; plans: Row[]; tariffs: Row[]; products: Row[] }

import { OWN_QUOTE_FAMILIES } from "../../shared/studio/ownQuoteFamilies";
export { OWN_QUOTE_FAMILIES };
const SELLABLE = new Set(["available", "on_request", "coming_soon", "in_preparation"]);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const cents = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

export function projectOwnQuoteCatalog(rows: OwnQuoteRows): QuoteCatalogView | null {
  const items: unknown[] = [];
  for (const p of rows.plans) {
    const key = str(p.key);
    const status = str(p.commercialStatus);
    if (!QUOTE_KEY_RE.test(key) || !SELLABLE.has(status)) continue;
    const mine = rows.tariffs.filter((t) => t.plan === key);
    const pick = (kind: "monthly" | "yearly") => mine.filter((t) => t.tariff === kind);
    const m = pick("monthly"), y = pick("yearly");
    const one = (list: Row[]) => (list.length === 1 && cents(list[0].amountCents) !== null && /^[A-Z]{3}$/.test(str(list[0].currency)) && Number.isInteger(list[0].taxRateBp) ? list[0] : null);
    const mr = one(m), yr = one(y);
    const incl = (r: Row) => r.taxTreatment === "included";
    const bad = m.length > 1 || y.length > 1 || (m.length === 1 && !mr) || (y.length === 1 && !yr) ||
      (!!mr && !!yr && (mr.currency !== yr.currency || mr.taxRateBp !== yr.taxRateBp || incl(mr) !== incl(yr)));
    const basis = bad ? null : (mr ?? yr);
    items.push({
      key, name: str(p.name) || key, family: "core_plan", commercialStatus: status, planned: false, scope: "company", unit: null,
      monthlyCents: !bad && mr ? mr.amountCents : null, yearlyCents: !bad && yr ? yr.amountCents : null, onceCents: null,
      currency: basis ? basis.currency : null, taxRateBp: basis ? basis.taxRateBp : null, taxIncluded: basis ? incl(basis) : false,
      requires: [], bundleOf: [], compatibleWith: [], inherits: null, quotas: [], addonFor: null,
    });
  }
  for (const p of rows.products) {
    const key = str(p.key);
    const kind = p.kind === "pack" ? "pack" : p.kind === "experience" ? "experience" : null;
    const amount = cents(p.amountCents);
    if (!QUOTE_KEY_RE.test(key) || !kind) continue;
    const priced = amount !== null && /^[A-Z]{3}$/.test(str(p.currency)) && Number.isInteger(p.taxRateBp);
    items.push({
      key, name: str(p.name) || key, family: kind, commercialStatus: p.offerMode === "fixed" ? "available" : "on_request", planned: false, scope: "company", unit: null,
      monthlyCents: null, yearlyCents: null, onceCents: priced ? amount : null,
      // Los precios de la tienda llevan el IVA incluido (la plataforma lo extrae del precio, no lo suma)
      currency: priced ? p.currency : null, taxRateBp: priced ? p.taxRateBp : null, taxIncluded: priced,
      requires: [], bundleOf: [], compatibleWith: [], inherits: null, quotas: [], addonFor: null,
    });
  }
  const parsed = parseQuoteCatalog({ version: rows.version, items, config: { metrics: [], families: OWN_QUOTE_FAMILIES, mixedBasis: "on_quote" } });
  return parsed.ok ? parsed.catalog : null;
}
