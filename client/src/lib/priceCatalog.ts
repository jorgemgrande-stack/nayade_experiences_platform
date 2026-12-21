import { useQueries, useQuery } from "@tanstack/react-query";
import type { PriceProjection, PriceRef, PriceRefRead, PriceTariff, ProjectionStatus } from "@shared/priceRef";

/**
 * Fuente de precios publicados (proyección de Web, D2 #1435). Hoy NO hay ruta real conectada: la fuente por defecto no tiene
 * planes y todo plan enlazado queda «no disponible» (nunca el precio manual). Con `VITE_PRICE_SIM=1` en la compilación de QA se
 * usa una fuente simulada; en una compilación normal ese código no existe.
 */
export interface CatalogPlanOption { key: string; label: string; tariffs: PriceTariff[] }
export interface PriceCatalogSource {
  listPlans(locale: string): Promise<CatalogPlanOption[]>;
  resolve(ref: PriceRef, locale: string): Promise<PriceProjection>;
}

const NO_SOURCE: PriceCatalogSource = {
  listPlans: async () => [],
  resolve: async () => ({ state: "unavailable" }),
};

// --- Fuente simulada (solo QA) -------------------------------------------------------------------------------------
const SIM_PLANS: Array<CatalogPlanOption & { sim: Partial<Record<PriceTariff, PriceProjection>> }> = [
  { key: "plan-pro", label: "Plan Pro", tariffs: ["monthly", "yearly"], sim: { monthly: { state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false }, yearly: { state: "available", amountMinor: 29000, currency: "EUR", taxIncluded: false } } },
  { key: "plan-decimales", label: "Plan con céntimos", tariffs: ["monthly"], sim: { monthly: { state: "available", amountMinor: 2950, currency: "EUR", taxIncluded: false } } },
  { key: "plan-equipo", label: "Plan Equipo", tariffs: ["monthly"], sim: { monthly: { state: "on_request" } } },
  { key: "plan-academia", label: "Plan Academia", tariffs: ["monthly", "yearly"], sim: { monthly: { state: "coming_soon" }, yearly: { state: "coming_soon" } } },
  { key: "plan-preparacion", label: "Plan en preparación", tariffs: ["yearly"], sim: { yearly: { state: "in_preparation" } } },
  { key: "plan-antiguo", label: "Plan antiguo", tariffs: ["monthly"], sim: { monthly: { state: "retired" } } },
  { key: "plan-roto", label: "Plan con fallo técnico", tariffs: ["monthly"], sim: {} },
];
const simState: { retired: Set<string> } = { retired: new Set() };
const SIM_SOURCE: PriceCatalogSource = {
  listPlans: async () => SIM_PLANS.map(({ key, label, tariffs }) => ({ key, label, tariffs })),
  resolve: async (ref) => {
    const plan = SIM_PLANS.find((p) => p.key === ref.plan);
    if (!plan) return { state: "retired" };
    if (plan.key === "plan-roto") throw new Error("simulado: fallo técnico");
    if (simState.retired.has(ref.plan)) return { state: "retired" };
    return plan.sim[ref.tariff] ?? { state: "retired" };
  },
};
if (import.meta.env.VITE_PRICE_SIM === "1" && typeof window !== "undefined") {
  // Solo QA: permite retirar un plan «en caliente» para probar la reacción del bloque
  (window as unknown as { __priceSim?: typeof simState }).__priceSim = simState;
}

export const priceCatalogSource: PriceCatalogSource = import.meta.env.VITE_PRICE_SIM === "1" ? SIM_SOURCE : NO_SOURCE;
export const priceCatalogConnected = import.meta.env.VITE_PRICE_SIM === "1";

/** Planes que se pueden elegir en el inspector (de la fuente; nunca escritos a mano). */
export function usePlanOptions(locale: string) {
  return useQuery({ queryKey: ["priceCatalog", "plans", locale], queryFn: () => priceCatalogSource.listPlans(locale), staleTime: 60_000, retry: false });
}

/**
 * Estado actual de los planes enlazados de la página, para la revisión previa a publicar. Comparte clave de caché con el inspector
 * (mismo idioma «es»), pero siempre vuelve a preguntar al abrirse la revisión: así se ve la recuperación de la fuente. Sin referencias
 * o con la revisión cerrada no consulta nada.
 */
export function usePublishPriceReview(refs: PriceRef[], enabled: boolean): { status: Record<string, ProjectionStatus>; connected: boolean } {
  const results = useQueries({
    queries: refs.map((r) => ({
      queryKey: ["priceCatalog", "ref", r.plan, r.tariff, "es"],
      queryFn: () => priceCatalogSource.resolve(r, "es"),
      enabled,
      staleTime: 0,
      refetchOnMount: "always" as const,
      retry: false,
    })),
  });
  const status: Record<string, ProjectionStatus> = {};
  refs.forEach((r, i) => {
    const q = results[i];
    status[`${r.plan}|${r.tariff}`] = q.isError ? "error" : q.isPending || q.isFetching ? "loading" : q.data;
  });
  return { status, connected: priceCatalogConnected };
}

/** Estado publicado de una referencia: «loading», «error» o la proyección. Sin referencia válida no consulta. */
export function usePriceProjection(read: PriceRefRead, locale: string): ProjectionStatus {
  const ref = read.kind === "ref" ? read.ref : null;
  const q = useQuery({
    queryKey: ["priceCatalog", "ref", ref?.plan, ref?.tariff, locale],
    queryFn: () => priceCatalogSource.resolve(ref!, locale),
    enabled: !!ref,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  if (!ref) return undefined;
  if (q.isError) return "error";
  if (q.isPending) return "loading";
  return q.data;
}
