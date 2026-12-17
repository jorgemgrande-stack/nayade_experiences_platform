/**
 * D2 — BORRADOR de la proyección PUBLICADA del catálogo de planes (server/catalog → documento de sitio publicado).
 *
 * Es lo que una web de empresa podría leer de «planes y tarifas» sin copiar nunca un importe a mano. NO registra ninguna
 * fuente, NO crea concesiones y NO toca el catálogo: es una función pura sobre el documento YA publicado (`SiteDocument`).
 *
 * Reglas (cerrado por defecto):
 *  - Solo documentos publicados (`preview: false`). Un documento de vista previa se rechaza entero.
 *  - Cada precio sale con MONEDA, PERIODO, TRATAMIENTO DE IVA (excluido/incluido + tipo) y VIGENCIA explícitos. Un precio al que le
 *    falte algo, con importe no entero o ≤ 0, con una moneda no admitida o marcado borrador NO entra: queda en `rejected` con el motivo.
 *  - Un plan sin ningún precio válido NO se proyecta como plan con tarifa (queda en `rejected`), nunca se «inventa» un importe.
 *  - Invalidación al retirar: cada proyección lleva la versión del catálogo. Si una versión nueva retira un plan o un precio, la
 *    proyección anterior deja de valer (`ProjectionHolder.apply`) y `contractableTariff` lo detecta por versión caducada.
 *  - Contratar nunca recibe un importe: `contractableTariff` devuelve el de la proyección vigente, o lanza `TariffError`.
 */
import crypto from "node:crypto";
import type { SiteDocument } from "../web/service";

/** Monedas admitidas por la proyección (ampliable solo con decisión de Dirección). */
export const SUPPORTED_CURRENCIES = ["EUR"] as const;
export type PlanPeriod = "month" | "year";
export type TaxTreatment = "excluded" | "included";
export type CommercialStatus = "coming_soon" | "in_preparation" | "on_request" | "available";

export interface PlanPrice {
  kind: "monthly" | "yearly";
  period: PlanPeriod;
  amountCents: number;
  currency: string;
  tax: { treatment: TaxTreatment; rateBp: number };
  /** Vigencia: desde que se publicó la versión del catálogo y hasta que otra versión la sustituya o retire (null = vigente). */
  validFrom: number;
  validUntil: number | null;
  catalogVersion: string;
}

/** Condiciones comerciales del plan (lo que cambia lo que la persona contrata, no cómo se cuenta en la web). */
export interface PlanTerms {
  billingModel: unknown;
  limits: unknown;
  quotas: unknown;
  includes: unknown;
  dependencies: unknown;
  capabilities: unknown;
  thirdPartyCosts: unknown;
}
export interface PlanProjection {
  key: string;
  name: string;
  family: string;
  commercialStatus: CommercialStatus;
  prices: PlanPrice[];
  terms: PlanTerms;
  /** Huella de lo comercial (estado, tarifas con moneda/periodo/IVA, condiciones). NO incluye textos editoriales. */
  commercialFingerprint: string;
}

const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/** Huella comercial de un plan: dos versiones del catálogo con la misma huella solo se diferencian en lo editorial. */
export function fingerprintOf(p: Pick<PlanProjection, "key" | "commercialStatus" | "prices" | "terms">): string {
  const prices = p.prices.map((x) => ({ kind: x.kind, amountCents: x.amountCents, currency: x.currency, tax: x.tax })).sort((a, b) => (a.kind < b.kind ? -1 : 1));
  return crypto.createHash("sha256").update(canon({ key: p.key, status: p.commercialStatus, prices, terms: p.terms })).digest("hex").slice(0, 16);
}

export interface RejectedEntry {
  key: string;
  priceKind?: string;
  reason: string;
}

export interface PlanCatalogProjection {
  version: string;
  generatedAt: number;
  plans: PlanProjection[];
  rejected: RejectedEntry[];
}

export class ProjectionError extends Error {
  constructor(readonly code: "preview_document" | "invalid_document", message: string) {
    super(message);
  }
}

type RawProduct = Record<string, unknown> & { key: string; family: string; prices?: Array<Record<string, unknown>> };

const isStatus = (v: unknown): v is CommercialStatus => v === "coming_soon" || v === "in_preparation" || v === "on_request" || v === "available";

export interface ProjectOptions {
  /** Familias que se proyectan (por defecto, solo planes de Elephant Core). */
  families?: readonly string[];
  /** Monedas admitidas. Por defecto solo EUR; ampliar exige decisión de Dirección y es una lista explícita (cerrada por defecto). */
  currencies?: readonly string[];
}

/** Proyección de los planes del documento publicado. Rechaza documentos de vista previa. */
export function projectPlans(site: Pick<SiteDocument, "version" | "generatedAt" | "preview" | "catalog">, opts: ProjectOptions = {}): PlanCatalogProjection {
  if (site.preview) throw new ProjectionError("preview_document", "La proyección solo se genera desde el catálogo PUBLICADO, no desde una vista previa.");
  if (!site.version || !Array.isArray(site.catalog?.products)) throw new ProjectionError("invalid_document", "Documento de catálogo no válido.");
  const families = opts.families ?? ["core_plan"];
  const currencies = (opts.currencies ?? SUPPORTED_CURRENCIES).map((c) => c.toUpperCase());
  const plans: PlanProjection[] = [];
  const rejected: RejectedEntry[] = [];
  for (const p of site.catalog.products as unknown as RawProduct[]) {
    if (!families.includes(p.family)) continue;
    const prices: PlanPrice[] = [];
    for (const raw of p.prices ?? []) {
      const kind = raw.kind;
      const reject = (reason: string) => rejected.push({ key: p.key, priceKind: String(kind), reason });
      if (kind !== "monthly" && kind !== "yearly") continue; // solo tarifas recurrentes de plan
      if (raw.draft === true) { reject("precio en borrador"); continue; }
      const amount = raw.amountCents;
      if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) { reject("importe no válido"); continue; }
      const currency = typeof raw.currency === "string" ? raw.currency.toUpperCase() : "";
      if (!currencies.includes(currency)) { reject("moneda no admitida o ausente"); continue; }
      const rate = raw.taxRateBp;
      if (typeof rate !== "number" || !Number.isInteger(rate) || rate < 0 || rate > 10_000 || typeof raw.taxIncluded !== "boolean") { reject("tratamiento de IVA no explícito"); continue; }
      prices.push({
        kind,
        period: kind === "monthly" ? "month" : "year",
        amountCents: amount,
        currency,
        tax: { treatment: raw.taxIncluded ? "included" : "excluded", rateBp: rate },
        validFrom: site.generatedAt,
        validUntil: null,
        catalogVersion: site.version,
      });
    }
    // Un periodo no puede tener dos tarifas distintas: ambiguo = ninguna
    const dup = prices.some((x, i) => prices.findIndex((y) => y.kind === x.kind) !== i);
    if (dup) { rejected.push({ key: p.key, reason: "dos tarifas para el mismo periodo" }); continue; }
    if (!prices.length) { rejected.push({ key: p.key, reason: "sin ninguna tarifa válida" }); continue; }
    const cat = p.catalog as { commercialStatus?: unknown } | undefined;
    const c = (p.catalog ?? {}) as Record<string, unknown>;
    const terms: PlanTerms = { billingModel: p.billingModel ?? null, limits: p.limits ?? [], quotas: c.quotas ?? [], includes: p.includes ?? [], dependencies: p.dependencies ?? [], capabilities: c.capabilities ?? [], thirdPartyCosts: p.thirdPartyCosts ?? null };
    const base = { key: p.key, commercialStatus: isStatus(cat?.commercialStatus) ? cat.commercialStatus : ("on_request" as CommercialStatus), prices, terms };
    plans.push({ ...base, name: typeof p.name === "string" ? p.name : p.key, family: p.family, commercialFingerprint: fingerprintOf(base) });
  }
  return { version: site.version, generatedAt: site.generatedAt, plans, rejected };
}

/** Qué planes o precios de `prev` ya no están en `next` (retirados): la proyección anterior deja de valer para ellos. */
export function retiredBetween(prev: PlanCatalogProjection, next: PlanCatalogProjection): Array<{ key: string; priceKind?: PlanPrice["kind"] }> {
  const out: Array<{ key: string; priceKind?: PlanPrice["kind"] }> = [];
  for (const p of prev.plans) {
    const n = next.plans.find((x) => x.key === p.key);
    if (!n) { out.push({ key: p.key }); continue; }
    for (const pr of p.prices) if (!n.prices.some((x) => x.kind === pr.kind)) out.push({ key: p.key, priceKind: pr.kind });
  }
  return out;
}

/** Mantiene la proyección vigente; aplicar una versión nueva invalida lo retirado y cierra la vigencia de lo anterior. */
export class ProjectionHolder {
  private current: PlanCatalogProjection | null = null;
  private retired = new Set<string>();

  get version(): string | null {
    return this.current?.version ?? null;
  }
  get projection(): PlanCatalogProjection | null {
    return this.current;
  }
  apply(next: PlanCatalogProjection): Array<{ key: string; priceKind?: PlanPrice["kind"] }> {
    const gone = this.current ? retiredBetween(this.current, next) : [];
    for (const g of gone) this.retired.add(g.priceKind ? `${g.key}:${g.priceKind}` : g.key);
    // Lo que vuelve a estar publicado deja de estar retirado
    for (const p of next.plans) {
      this.retired.delete(p.key);
      for (const pr of p.prices) this.retired.delete(`${p.key}:${pr.kind}`);
    }
    this.current = next;
    return gone;
  }
  isRetired(key: string, kind?: PlanPrice["kind"]) {
    return this.retired.has(key) || (!!kind && this.retired.has(`${key}:${kind}`));
  }
}

export class TariffError extends Error {
  constructor(readonly code: "no_projection" | "unknown_plan" | "retired" | "not_contractable" | "price_missing" | "stale_version", message: string) {
    super(message);
  }
}

export interface ContractableOptions {
  /** Estados comerciales que se pueden contratar online (por defecto solo «available»: cerrado por defecto). */
  contractable?: readonly CommercialStatus[];
  /** Versión del catálogo que vio quien contrata: si ya no es la vigente, hay que volver a mostrar la tarifa. */
  seenVersion?: string;
}

/**
 * Tarifa con la que se PUEDE contratar un plan. No recibe ningún importe: lo toma de la proyección vigente. Si el plan se retiró,
 * no está en estado contratable, no tiene esa tarifa o quien contrata vio una versión anterior, lanza `TariffError`.
 */
export function contractableTariff(holder: ProjectionHolder, planKey: string, kind: PlanPrice["kind"], opts: ContractableOptions = {}): PlanPrice {
  const proj = holder.projection;
  if (!proj) throw new TariffError("no_projection", "No hay catálogo publicado vigente: no se puede contratar.");
  if (holder.isRetired(planKey, kind)) throw new TariffError("retired", "Este plan o tarifa se ha retirado del catálogo.");
  const plan = proj.plans.find((p) => p.key === planKey);
  if (!plan) throw new TariffError("unknown_plan", "Plan desconocido o sin tarifa válida publicada.");
  if (opts.seenVersion !== undefined && opts.seenVersion !== proj.version) throw new TariffError("stale_version", "El catálogo ha cambiado desde que viste la tarifa: vuelve a revisarla.");
  const allowed = opts.contractable ?? ["available"];
  if (!allowed.includes(plan.commercialStatus)) throw new TariffError("not_contractable", "Este plan no se puede contratar en línea todavía.");
  const price = plan.prices.find((x) => x.kind === kind);
  if (!price) throw new TariffError("price_missing", "Este plan no tiene tarifa para ese periodo.");
  return price;
}
