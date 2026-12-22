/**
 * CAP-09 — catálogo SINTÉTICO para las pruebas del cotizador. Reproduce la ESTRUCTURA de los casos de aceptación c01–c10 (cuotas por plan,
 * ampliaciones, dependencias, paquetes, estados comerciales) con importes de prueba; no es el catálogo real ni se ha copiado de él.
 * Las tarifas de los planes coinciden con lo publicado en los casos solo porque esos totales son el criterio de aceptación.
 */
import type { SiteDocument } from "../web/service";

export type SynthSite = Pick<SiteDocument, "version" | "generatedAt" | "preview" | "catalog">;
type Price = { kind: string; amountCents: number; unit?: string | null; draft?: boolean; taxIncluded?: boolean; currency?: string; taxRateBp?: number };
export interface SynthProduct {
  key: string; family: string; name?: string; prices?: Price[]; dependencies?: string[]; compatibleWith?: string[]; technicalStatus?: string; thirdPartyCosts?: string;
  catalog?: Record<string, unknown>;
}
const fullPrice = (p: Price) => ({ unit: null, currency: "EUR", taxRateBp: 2100, taxIncluded: false, ...p });
export const prod = (p: SynthProduct) => ({ name: p.name ?? p.key, technicalStatus: "available", dependencies: [], compatibleWith: [], sortOrder: 1, ...p, prices: (p.prices ?? []).map(fullPrice), catalog: { commercialStatus: "available", scope: "company", ...p.catalog } });
const m = (amountCents: number, unit?: string): Price => ({ kind: "monthly", amountCents, ...(unit ? { unit } : {}) });
const y = (amountCents: number): Price => ({ kind: "yearly", amountCents });

export const synthProducts = (): ReturnType<typeof prod>[] => [
  prod({ key: "essential", name: "Essential", family: "core_plan", prices: [m(2900), y(27900)], catalog: { quotas: [{ metric: "users", included: 3 }, { metric: "sites", included: 1 }, { metric: "storage_gb", included: 5 }] } }),
  prod({ key: "business", name: "Business", family: "core_plan", prices: [m(7900), y(75900)], catalog: { quotas: [{ metric: "users", included: 15 }, { metric: "sites", included: 5 }, { metric: "storage_gb", included: 50 }] } }),
  prod({ key: "enterprise", name: "Enterprise", family: "core_plan", prices: [m(19900)], catalog: { commercialStatus: "on_request", quotas: [{ metric: "users", included: null }, { metric: "sites", included: null }, { metric: "storage_gb", included: null }] } }),
  prod({ key: "addon-user-essential", family: "addon", prices: [m(600, "por usuario")], catalog: { addonFor: { metric: "users", step: 1, plans: ["essential"] } } }),
  prod({ key: "addon-user-business", family: "addon", prices: [m(500, "por usuario")], catalog: { addonFor: { metric: "users", step: 1, plans: ["business"] } } }),
  prod({ key: "addon-site-business", family: "addon", prices: [m(1200, "por sede")], catalog: { addonFor: { metric: "sites", step: 1, plans: ["business"] } } }),
  prod({ key: "addon-storage-10gb", family: "addon", prices: [m(500, "por 10 GB")], catalog: { addonFor: { metric: "storage_gb", step: 10, plans: [] } } }),
  prod({ key: "connect-tax", family: "connect", prices: [m(1900)] }),
  prod({ key: "connect-fin-a", family: "connect", prices: [m(2700)] }),
  prod({ key: "connect-fin-b", family: "connect", prices: [m(3000)] }),
  prod({ key: "connect-pack-finance", family: "connect_bundle", prices: [m(4500)], catalog: { commercialStatus: "on_request", bundleOf: ["connect-fin-a", "connect-fin-b"] } }),
  prod({ key: "hotel-net-pms", family: "net_module", prices: [m(6900)], catalog: { scope: "site" } }),
  prod({ key: "hotel-net-channel-manager", family: "net_module", prices: [m(4900)], dependencies: ["hotel-net-pms"], catalog: { scope: "site" } }),
  prod({ key: "hotel-net-housekeeping", family: "net_module", prices: [m(2800)], dependencies: ["hotel-net-pms"], catalog: { scope: "site" } }),
  prod({ key: "hotel-net-complete", family: "net_bundle", prices: [m(11900)], catalog: { scope: "site", commercialStatus: "on_request", bundleOf: ["hotel-net-pms", "hotel-net-channel-manager", "hotel-net-housekeeping"] } }),
  prod({ key: "restaurant-net-floor", family: "net_module", prices: [m(4200)], catalog: { scope: "site" } }),
  prod({ key: "restaurant-net-kds", family: "net_module", prices: [m(3500)], dependencies: ["restaurant-net-floor"], catalog: { scope: "site" } }),
  prod({ key: "restaurant-net-complete", family: "net_bundle", prices: [m(5900)], catalog: { scope: "site", commercialStatus: "on_request", bundleOf: ["restaurant-net-floor", "restaurant-net-kds"] } }),
  prod({ key: "extra-contracts-esign", family: "extra", prices: [m(1500)] }),
  prod({ key: "connect-integration", family: "connect", prices: [m(800, "por integración")] }),
  prod({ key: "connect-future", family: "connect", prices: [m(1000)], catalog: { commercialStatus: "coming_soon" } }),
  prod({ key: "service-domain", family: "service", prices: [], catalog: { commercialStatus: "on_request" } }),
];

export const synthSite = (products: unknown[] = synthProducts(), over: Partial<SynthSite> = {}): SynthSite =>
  ({ version: "v-synth-1", generatedAt: 1, preview: false, catalog: { products: products as never, promotions: [], capabilities: [] }, ...over });
